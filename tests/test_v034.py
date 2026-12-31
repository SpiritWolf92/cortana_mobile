"""v0.3.4 regression. Real parser/link classes run in Java source mode; Android integration requires CI/device."""
import pathlib, tempfile, subprocess, unittest, re, yaml
R=pathlib.Path(__file__).resolve().parents[1];J=R/'native/src/com/cortana/mobile'
W=(R/'.github/workflows/build-apk.yml').read_text();A=(R/'www/js/app.js').read_text();H=(R/'www/index.html').read_text()
class V034(unittest.TestCase):
 def test_real_parser_and_spotify_links(self):
  parser=(J/'OfflineCommandParser.java').read_text().replace('package com.cortana.mobile;','').replace('import org.json.JSONObject;','').replace('public class OfflineCommandParser','class OfflineCommandParser')
  link=(J/'SpotifyLink.java').read_text().replace('package com.cortana.mobile;','').replace('public final class SpotifyLink','final class SpotifyLink')
  imports='\n'.join(dict.fromkeys(re.findall(r'^import .*?;',parser+'\n'+link,re.M)))
  parser=re.sub(r'^import .*?;','',parser,flags=re.M);link=re.sub(r'^import .*?;','',link,flags=re.M)
  stub='''class JSONObject { final java.util.Map<String,Object> m=new java.util.HashMap<>(); JSONObject put(String k,Object v){m.put(k,v);return this;} }'''
  check='''public class Check {
    static void check(boolean b){if(!b)throw new AssertionError();}
    static void alarm(String s,int h,int m){var c=OfflineCommandParser.parse(s);check(c!=null && c.action.equals("alarm.set")&&c.arguments.m.get("hour").equals(h)&&c.arguments.m.get("minute").equals(m));}
    public static void main(String[] a){
      alarm("Set alarm for 11 a.m.",11,0);alarm("Set alarm for 11 p.m.",23,0);alarm("Set an alarm for 12:15 a.m.!",0,15);
      alarm("Set alarm for 12 pm",12,0);alarm("Set alarm for 7 a. m.",7,0);
      check(OfflineCommandParser.parse("set alarm for 13 a.m.")==null);
      check(OfflineCommandParser.parse("set alarm for 11 a.m. and then turn on flashlight")==null);
      check(OfflineCommandParser.parse("Turn on, do not disturb.").action.equals("dnd.set"));
      String id="45Fva9AXhutCJad4l9ZweB";String expected="spotify:playlist:"+id;
      check(SpotifyLink.normalize("https://open.spotify.com/playlist/"+id+"?si=7fwH24eWSDmnMdop_ygPyw&utm_source=copy-link&sci=spotify%3Acard-config%3A36p2LEoJZpxiGIG8RlHV4a").equals(expected));
      check(SpotifyLink.normalize(expected).equals(expected));
      check(SpotifyLink.normalize("https://open.spotify.com.evil.com/playlist/"+id).isEmpty());
      check(SpotifyLink.normalize("https://evil.com/playlist/"+id).isEmpty());
      check(SpotifyLink.normalize("spotify:playlist:invalid").isEmpty());
    }
  }'''
  with tempfile.TemporaryDirectory() as d:
   f=pathlib.Path(d)/'Check.java';f.write_text(imports+'\n'+check+'\n'+stub+'\n'+parser+'\n'+link)
   subprocess.run(['java',str(f)],check=True)
 def test_routing(self):
  self.assertIn('if (!serverReachable) dismissedThisTurn = true',W)
  self.assertIn('useTranscript ? "/api/chat" : "/api/voice/in',W)
  self.assertIn('if (useTranscript) out.write(new JSONObject()',W)
  self.assertIn('else out.write(wav)',W)
  self.assertIn('await api.sendChat(pairing.url, pairing.token, offlineTranscript',A)
  self.assertIn('else if ("device_action".equals(type))',W)
  self.assertIn('pauseWake(true)',A)
 def test_wake_input(self):
  s=(J/'WakeWordDetector.java').read_text()
  for x in ['isClientSilenced()', 'getRecordingState()', 'wake_input_time', 'wake_last_hit','recorder.release();','setKeywordsThreshold(0.20f)']:self.assertIn(x,s)
  self.assertIn('ACTION_WAKE_PAUSE',W)
  self.assertIn('meta-wake-input',H)
 def test_alarm_activity(self):
  s=(J/'AlarmRingingService.java').read_text();a=(J/'AlarmActivity.java').read_text();sp=(J/'SpotifyAlarmSession.java').read_text()
  for x in ['USE_FULL_SCREEN_INTENT','ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT','".AlarmActivity"','spotify-app-remote.aar','cortana_launcher_foreground.xml']:self.assertIn(x,W)
  self.assertIn('canUseFullScreenIntent()',s);self.assertIn('setShowWhenLocked(true)',a);self.assertIn('setTurnScreenOn(true)',a)
  self.assertIn('showAuthView(false)',sp);self.assertIn('state.isPaused',sp);self.assertIn('playerContext.uri',sp);self.assertIn('if(player==null)startRinging()',s)
  self.assertNotIn('startActivity(spotify)',s)
  self.assertEqual(len(list((R/'native/launcher').glob('icon-*.png'))),5)
  self.assertIn('UNSC HUB',H)
  yaml.safe_load(W)
if __name__=='__main__':unittest.main(verbosity=2)
