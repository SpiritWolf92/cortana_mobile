"""Real native scheduler/parser/link logic exercised with a minimal in-memory Android double.
Actual OS delivery and audio still require CI/device."""
import pathlib, subprocess, tempfile, unittest,re
ROOT=pathlib.Path(__file__).resolve().parents[1]
J=ROOT/'native/src/com/cortana/mobile'
W=(ROOT/'.github/workflows/build-apk.yml').read_text(encoding='utf-8')
class ScheduleTests(unittest.TestCase):
 def test_real_parser_and_links(self):
  parts=[]
  for name in ('OfflineCommandParser','SpotifyLink','YouTubeLink','AlarmSchedule'):
   s=(J/(name+'.java')).read_text(encoding='utf-8')
   s=s.replace('package com.cortana.mobile;','').replace('import org.json.JSONObject;','').replace('public class ','class ').replace('public final class ','final class ')
   parts.append(s)
  imports='\n'.join(dict.fromkeys(re.findall(r'^import .*?;', '\n'.join(parts),re.M)))
  parts=[re.sub(r'^import .*?;','',s,flags=re.M) for s in parts]
  stub='''class JSONObject { final java.util.Map<String,Object> m=new java.util.HashMap<>(); JSONObject put(String k,Object v){m.put(k,v);return this;} }'''
  check=r'''public class Check{
   static void check(boolean b,String label){if(!b)throw new AssertionError(label);System.out.println("PASS "+label);}
   public static void main(String[] args){
    var timer=OfflineCommandParser.parse("set a timer for five seconds");check(timer!=null&&timer.action.equals("timer.set")&&timer.arguments.m.get("seconds").equals(5),"unlabeled voice timer parsed");
    var labeled=OfflineCommandParser.parse("remind me in thirty minutes to check dinner");check(labeled!=null&&labeled.action.equals("timer.set")&&labeled.arguments.m.get("seconds").equals(1800),"relative reminder uses labeled timer");
    var skip=OfflineCommandParser.parse("skip my next alarm");check(skip!=null&&skip.action.equals("alarm.skip_next")&&skip.arguments.m.get("target").equals(""),"generic skip explicit");
    var named=OfflineCommandParser.parse("skip my work alarm");check(named!=null&&named.arguments.m.get("target").equals("work"),"named alarm skip");
    var time=OfflineCommandParser.parse("skip my 07:30 alarm");check(time!=null&&time.arguments.m.get("target").equals("07:30"),"specific clock skip");
    check(OfflineCommandParser.parse("skip my alarm and then turn on flashlight")==null,"multi-step not executed");
    check(OfflineCommandParser.localResultMessage(skip,"clarify").contains("Which repeating alarm"),"ambiguous skip asks clarification");
    check(OfflineCommandParser.localResultMessage(skip,"already_skipped").contains("already skipped"),"repeat skip truthful");
    check(OfflineCommandParser.localResultMessage(timer,"denied").contains("exact alarms and notifications"),"timer permission feedback");
    var z=TimeZone.getTimeZone("UTC");var c=Calendar.getInstance(z);c.set(2027,0,1,6,0,0);c.set(Calendar.MILLISECOND,0);
    long first=AlarmSchedule.next(c.getTimeInMillis(),z,7,30,127,null,0);long second=AlarmSchedule.next(c.getTimeInMillis(),z,7,30,127,null,first);
    check(second-first==86400000L,"skip only next daily occurrence");
    check(YouTubeLink.normalize("https://youtu.be/dQw4w9WgXcQ?si=test").equals("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),"YouTube video normalized");
    check(YouTubeLink.normalize("https://www.youtube.com/playlist?list=PLabcdefghijklm").contains("playlist"),"YouTube playlist accepted");
    check(YouTubeLink.normalize("https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ").isEmpty(),"YouTube spoof host rejected");
    check(SpotifyLink.normalize("https://open.spotify.com/playlist/45Fva9AXhutCJad4l9ZweB?si=test").equals("spotify:playlist:45Fva9AXhutCJad4l9ZweB"),"Spotify shared playlist normalized");
   }
  }'''
  with tempfile.TemporaryDirectory() as d:
   f=pathlib.Path(d)/'Check.java';f.write_text(imports+'\n'+check+'\n'+stub+'\n'+'\n'.join(parts),encoding='utf-8')
   subprocess.run(['java',str(f)],check=True)
 def test_native_entrypoints(self):
  router=(J/'ActionRouter.java').read_text(encoding='utf-8');store=(J/'CortanaAlarmStore.java').read_text(encoding='utf-8')
  ring=(J/'AlarmRingingService.java').read_text(encoding='utf-8'); protocol=(J/'DeviceProtocolClient.java').read_text(encoding='utf-8')
  self.assertIn('return CortanaAlarmStore.scheduleTimer(context, "", seconds, label);',router)
  self.assertNotIn('AlarmClock.ACTION_SET_TIMER',router)
  self.assertIn('return CortanaAlarmStore.scheduleTimer(context, id, seconds, label);',W)
  self.assertIn('CortanaAlarmStore.scheduleTimer(this,"",cmd.arguments.getInt("seconds")',W)
  self.assertIn('if (!protocol.claimActionId(id)) return "failed";',router)
  self.assertIn('activeSessionId.trim().isEmpty() || sessionId.isEmpty()',router)
  self.assertIn('synchronized (CLAIM_LOCK)',protocol);self.assertIn('.putString(KEY_SEEN_ACTION_IDS, arr.toString()).commit()',protocol)
  self.assertIn('if(isTimer())CortanaAlarmStore.cancelTimer(this,currentId)',ring)
  self.assertIn('startSpotifyIfConfigured()',ring);self.assertIn('if(verified)',ring)
  self.assertIn('ACTION_OPEN_DOCUMENT',W);self.assertIn('takePersistableUriPermission',W)
  self.assertIn('copy.put("enabled",false)',store);self.assertIn('matches.size()!=1',store)
if __name__=='__main__': unittest.main()

