"""Regression gates for the v0.3.3 source; actual Java wall-clock recurrence and static entrypoint checks."""
import ast, pathlib, re, subprocess, tempfile, textwrap, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
J=ROOT/'native/src/com/cortana/mobile'
W=(ROOT/'.github/workflows/build-apk.yml').read_text()
A=(ROOT/'www/js/app.js').read_text()
H=(ROOT/'www/index.html').read_text()
S=(J/'CortanaAlarmStore.java').read_text()
class TestV033(unittest.TestCase):
 def test_kws_tokens_and_native_pin(self):
  self.assertIn('@CORTANA',W)
  self.assertIn('@HEY_CORTANA',W)
  self.assertNotIn('@HEY CORTANA',W)
  self.assertIn('piece not in known',W)
  self.assertIn('sherpa-onnx-2.0.4.aar',W)
 def test_initial_capture_auto_stops(self):
  capture=W.split('private byte[] captureWav(long myTurn) {')[1].split('private boolean isServerReachableBeforeSend')[0]
  for expected in ('3500','1300','floor * 3.0','recording.get()', 'recording.set(false)', 'rec.release()'):
   self.assertIn(expected,capture)
 def test_alarm_scheduler_entrypoints(self):
  for j in ('saveAlarmJson','setAlarmEnabled','skipNextAlarm','chooseAlarmTone','getAlarmToneSelection'):
   self.assertIn(j,W);self.assertIn(j,A)
  for j in ('repeatMask','dayMinutes','skipAtMs','toneUri','volume','snoozeMinutes','vibrate'):
   self.assertIn(j,S);self.assertIn(j,A)
  self.assertIn('markAlarmFired(context, id', (J/'AlarmReceiver.java').read_text())
  self.assertIn('playTone(fallback', (J/'AlarmRingingService.java').read_text())
  self.assertIn('setAlarmClock',S)
 def test_layout(self):
  nav=H.split('<nav class="hud-tabs"')[1].split('</nav>')[0]
  self.assertEqual(nav.count('<button'),5)
  for tab in ('Chat ▾','Operations','Voice: ON','Update','Settings'):self.assertIn(tab,nav)
  self.assertNotIn('Refresh',nav)
  self.assertIn('telemetry-refresh',H)
  self.assertIn('screen-landing',H)
  self.assertIn('btn-offline-console',H)
  self.assertIn('renderUnifiedStatus',A)
 def test_parser(self):
  p=(J/'OfflineCommandParser.java').read_text()
  self.assertIn('.replaceAll("[,;]", " ")',p)
  self.assertIn('"spotify"',p)
  route=(J/'ActionRouter.java').read_text()
  self.assertIn('getLaunchIntentForPackage("com.spotify.music")',route)
  # Spotify never adds a server-side alias to the five-app Protocol v1 handler.
  self.assertNotIn('case "spotify":',route)
 def test_actual_recurrence_java(self):
  # Source-file mode uses the same implementation and requires Java 17+, no Android SDK.
  src=(J/'AlarmSchedule.java').read_text().replace('package com.cortana.mobile;','').replace('public final class AlarmSchedule','final class AlarmSchedule')
  pos=src.index('final class AlarmSchedule')
  harness='''public class AlarmScheduleCheck {
    static final java.time.ZoneId Z=java.time.ZoneId.of("America/New_York");
    static long ms(String t){return java.time.LocalDateTime.parse(t).atZone(Z).toInstant().toEpochMilli();}
    static void eq(long a,long b){if(a!=b)throw new AssertionError(a+" != "+b);}
    public static void main(String[] args){
      java.util.TimeZone tz=java.util.TimeZone.getTimeZone(Z);
      int[] d={-1,-1,-1,-1,-1,-1,-1};
      long th=ms("2026-12-31T05:00:00"), six=ms("2026-12-31T06:00:00");
      eq(AlarmSchedule.next(th,tz,6,0,0,d,0),six);
      eq(AlarmSchedule.next(six,tz,6,0,0,d,0),ms("2027-01-01T06:00:00"));
      eq(AlarmSchedule.next(ms("2027-01-01T08:00:00"),tz,6,0,62,d,0),ms("2027-01-04T06:00:00"));
      eq(AlarmSchedule.next(th,tz,6,0,127,d,six),ms("2027-01-01T06:00:00"));
      d[5]=390; eq(AlarmSchedule.next(six,tz,6,0,62,d,0),ms("2027-01-01T06:30:00"));
      eq(AlarmSchedule.next(th,tz,25,0,0,d,0),-1);
      eq(AlarmSchedule.next(ms("2027-03-13T09:00:00"),tz,6,0,127,d,0),ms("2027-03-14T06:00:00"));
      System.out.println("Seven actual AlarmSchedule cases passed");
    }
  }
  '''
  with tempfile.TemporaryDirectory() as temp:
   f=pathlib.Path(temp)/'AlarmScheduleCheck.java';f.write_text(src[:pos]+harness+src[pos:])
   res=subprocess.run(['java',str(f)],capture_output=True,text=True)
   self.assertEqual(res.returncode,0,res.stderr)
   self.assertIn('Seven actual',res.stdout)
if __name__=='__main__':unittest.main(verbosity=2)
