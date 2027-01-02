"""Runs production parser and local executor in a JVM with an injected clock/media adapter; no network."""
import pathlib, re, tempfile, subprocess, unittest
R=pathlib.Path(__file__).resolve().parents[1]
J=R/'native/src/com/cortana/mobile'
class Utility(unittest.TestCase):
 def test_real_execution(self):
  sources=[]
  for name in ['OfflineCommandParser','LocalDeviceUtility']:
   src=(J/(name+'.java')).read_text().replace('package com.cortana.mobile;','').replace('import org.json.JSONObject;','').replace('public class OfflineCommandParser','class OfflineCommandParser').replace('public final class LocalDeviceUtility','final class LocalDeviceUtility')
   sources.append(src)
  imports='\n'.join(dict.fromkeys(re.findall(r'^import .*?;','\n'.join(sources),re.M)))
  body='\n'.join(re.sub(r'^import .*?;','',s,flags=re.M) for s in sources)
  stub="""class JSONObject {
   final java.util.Map<String,Object> m=new java.util.HashMap<>();
   JSONObject put(String k,Object v){m.put(k,v);return this;}
   String optString(String k,String d){return m.containsKey(k)?m.get(k).toString():d;}
   int optInt(String k,int d){return m.get(k) instanceof Number?((Number)m.get(k)).intValue():d;}
   boolean optBoolean(String k,boolean d){return m.get(k) instanceof Boolean?(Boolean)m.get(k):d;}
  }"""
  tests="""public class Check {
   static int score=0;
   static class Port implements LocalDeviceUtility.Port {
    int n=5; boolean muted=false,fixed=false,fail=false,denied=false; String when="2027-01-02T18:05:00Z";
    public long nowMs(){return java.time.Instant.parse(when).toEpochMilli();}
    public java.util.TimeZone localZone(){return java.util.TimeZone.getTimeZone("America/New_York");}
    public int max(){return 15;} public int current(){return muted?0:n;}
    public boolean muted(){return muted;} public boolean fixed(){return fixed;}
    public void set(int step){if(denied)throw new SecurityException(); if(!fail)n=step;}
    public void adjust(int d){if(!fail)n=Math.max(0,Math.min(15,n+d));}
    public void mute(boolean m){if(!fail)muted=m;}
   }
   static void check(boolean b,String x){if(!b)throw new AssertionError(x);score++;System.out.println("PASS "+x);}
   static String run(String s,boolean mode,Port p,String expect){
    var c=OfflineCommandParser.parse(s,mode);if(c==null)throw new AssertionError("unmatched "+s);
    String st=LocalDeviceUtility.execute(c,p); if(!expect.equals(st))throw new AssertionError(s+" "+st+" "+c.executionReply);
    return OfflineCommandParser.localResultMessage(c,st);
   }
   public static void main(String[] a){
    Port p=new Port();
    check(run("What time is it?",false,p,"succeeded").equals("It's 1:05 PM."),"natural 12-hour local");
    check(run("Can you tell me the time please",true,p,"succeeded").equals("It's 13:05."),"natural 24-hour local");
    check(run("What's the military time?",false,p,"succeeded").contains("1305 hours"),"military HHmm, local");
    check(run("What time is it in UTC?",true,p,"succeeded").contains("18:05 UTC"),"UTC explicit, not local");
    var mil=OfflineCommandParser.parse("military time",false);LocalDeviceUtility.execute(mil,p);
    check(OfflineCommandParser.localSpeechMessage(mil,"succeeded").equals("It's thirteen zero five hours, local time."),"military speech has distinct hour/minute");
    p.when="2027-01-02T07:19:00Z"; var c=OfflineCommandParser.parse("what time is it",true);LocalDeviceUtility.execute(c,p);
    check(OfflineCommandParser.localSpeechMessage(c,"succeeded").equals("It's zero two nineteen."),"ordinary 24h speech zero two nineteen");
    p.when="2027-01-02T05:00:00Z"; c=OfflineCommandParser.parse("military time",false);LocalDeviceUtility.execute(c,p);
    check(OfflineCommandParser.localSpeechMessage(c,"succeeded").equals("It's zero zero hundred hours, local time."),"military midnight words");
    p.when="2027-01-02T14:05:00Z"; c=OfflineCommandParser.parse("military time",false);LocalDeviceUtility.execute(c,p);
    check(OfflineCommandParser.localSpeechMessage(c,"succeeded").equals("It's zero nine zero five hours, local time."),"military leading zero words");
    p.when="2027-01-02T20:00:00Z"; c=OfflineCommandParser.parse("military time",false);LocalDeviceUtility.execute(c,p);
    check(OfflineCommandParser.localSpeechMessage(c,"succeeded").equals("It's fifteen hundred hours, local time."),"military fifteen hundred");
    p.when="2027-01-02T02:19:00Z"; c=OfflineCommandParser.parse("what time is it in UTC",true);LocalDeviceUtility.execute(c,p);
    check(OfflineCommandParser.localSpeechMessage(c,"succeeded").equals("It's zero two nineteen U T C."),"UTC explicit spoken acronym");
    p.when="2027-01-02T07:19:00Z";c=OfflineCommandParser.parse("what time is it",false);LocalDeviceUtility.execute(c,p);
    check(OfflineCommandParser.localSpeechMessage(c,"succeeded").equals("It's two nineteen A M."),"ordinary 12h spoken words");
    check(OfflineCommandParser.parse("what time is it in Tokyo")==null,"foreign timezone not intercepted");
    check(run("turn the volume up",true,p,"succeeded").contains("40 percent"),"one hardware media step up");
    check(run("volume down",true,p,"succeeded").contains("33 percent"),"one hardware media step down");
    check(run("set media volume to fifty percent",true,p,"succeeded").contains("53 percent"),"actual quantized readback not requested percent");
    check(run("mute media volume",true,p,"succeeded").contains("muted"),"mute actual media");
    check(run("unmute",true,p,"succeeded").contains("53 percent"),"unmute restores media");
    check(run("set my volume to 100%",true,p,"succeeded").contains("100 percent"),"full volume");
    check(run("volume up",true,p,"succeeded").contains("100 percent"),"max boundary");
    check(run("set volume to 105%",true,p,"failed").contains("0 to 100"),"invalid bound locally handled");
    p.fail=true;check(run("set volume to 25 percent",true,p,"failed").contains("100 percent"),"failed readback reports actual");
    p.fail=false;p.denied=true;check(run("set volume 30",true,p,"denied").contains("denied"),"permission denial no success");
    p.fixed=true;check(run("volume down",true,p,"denied").contains("fixed"),"fixed media");
    check(run("what's the media volume",true,p,"succeeded").contains("100 percent"),"volume query");
    check(OfflineCommandParser.parse("mute microphone")==null,"does not change microphone");
    check(OfflineCommandParser.parse("turn volume up and then set an alarm")==null,"multiple actions not hijacked");
    check(OfflineCommandParser.parse("set alarm for 13:10").action.equals("alarm.set"),"unmodified alarm path");
    System.out.println("UTILITY PASS "+score+"/27");
   }
  }"""
  with tempfile.TemporaryDirectory() as d:
   f=pathlib.Path(d)/'Check.java';f.write_text(imports+'\n'+tests+'\n'+stub+'\n'+body)
   subprocess.run(['java',str(f)],check=True)
 def test_all_local_entry_points(self):
  w=(R/'.github/workflows/build-apk.yml').read_text()
  self.assertIn('String status = router.executeLocalUtility(cmd)',w)
  self.assertIn('String utilityStatus=actionRouter.executeLocalUtility(cmd)',w)
  self.assertIn('String status = executeOfflineViaRouter(fastCmd)',w)
  self.assertIn('executeLocalParsedCommand(cmd, startMs)',w)
  self.assertIn('confirmLocal(OfflineCommandParser.localSpeechMessage(fastCmd,status)',w)
  route=(J/'ActionRouter.java').read_text()
  self.assertIn('AudioManager.STREAM_MUSIC',route)
  self.assertNotIn('out.add("time.local")',route)
  self.assertNotIn('case "time.local"',route)
if __name__=='__main__':unittest.main(verbosity=2)
