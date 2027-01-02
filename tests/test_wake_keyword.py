"""Runs production wake keyword policy on Java, plus exact pinned model assets when CI bundles them."""
import pathlib,os,subprocess,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
JAVA=ROOT/"native/src/com/cortana/mobile"
W=(ROOT/".github/workflows/build-apk.yml").read_text(encoding="utf-8")
class WakeKeyword(unittest.TestCase):
 def test_policy(self):
  src=r"""import com.cortana.mobile.WakeKeywordPolicy;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
public class WakeCheck {
 static int n;
 static void check(boolean ok,String what){if(!ok)throw new AssertionError(what);n++;}
 static InputStream stream(String s){return new ByteArrayInputStream(s.getBytes(StandardCharsets.UTF_8));}
 static void reject(String tokens,String keywords)throws Exception{
   try{WakeKeywordPolicy.validateAssets(stream(tokens),stream(keywords));throw new AssertionError("bad assets accepted");}
   catch(IOException expected){n++;}
 }
 public static void main(String[] a)throws Exception{
   String tokens="▁C 0\nOR 1\nT 2\nAN 3\nA 4\n▁HE 5\nY 6\nAS 7\n";
   String primary="▁C OR T AN A @CORTANA\n";
   String legacy="▁HE Y ▁C OR T AN A @HEY_CORTANA\n";
   WakeKeywordPolicy.validateAssets(stream(tokens),stream(primary+legacy));n++;
   WakeKeywordPolicy.validateAssets(stream(tokens),stream(legacy+primary));n++;
   reject(tokens,primary);reject(tokens,legacy);reject(tokens,primary+primary);reject(tokens,primary+legacy+primary);
   reject(tokens,primary.replace("▁C","C")+legacy);reject(tokens,primary.replace(" A "," AS ")+legacy);
   reject(tokens,primary.replace("@CORTANA","@UNCORTANA")+legacy);reject(tokens.replace("OR 1\n",""),primary+legacy);
   for(String word:new String[]{"CORTANA","cortana","HEY_CORTANA","hey cortana","  Cortana  "})
     check(WakeKeywordPolicy.accepts(word),word);
   for(String word:new String[]{"","CORTANAS","UNCORTANA","CORTANAL","CORTANA PLEASE","HEY_CORTANA_X","PRE_CORTANA","CORTANA.CORTANA","HEY"})
     check(!WakeKeywordPolicy.accepts(word),word);
   check(!WakeKeywordPolicy.accepts(null),"null");
   if(a.length==2){WakeKeywordPolicy.validateAssets(Files.newInputStream(Path.of(a[0])),Files.newInputStream(Path.of(a[1])));System.out.println("PINNED MODEL ASSET VALIDATION PASS");}
   System.out.println("WAKE KEYWORD POLICY PASS "+n+"/25");
 }
}"""
  with tempfile.TemporaryDirectory() as d:
   f=pathlib.Path(d)/"WakeCheck.java";f.write_text(src,encoding="utf-8")
   subprocess.run(["javac","-d",d,str(JAVA/"WakeKeywordPolicy.java"),str(f)],check=True)
   args=[]
   if os.environ.get("CORTANA_KWS_ASSETS"):
    a=pathlib.Path(os.environ["CORTANA_KWS_ASSETS"]);args=[str(a/"tokens.txt"),str(a/"keywords.txt")]
   subprocess.run(["java","-cp",d,"WakeCheck",*args],check=True)
 def test_guard_and_restore(self):
  native=(JAVA/"WakeWordDetector.java").read_text(encoding="utf-8")
  for x in ["WakeKeywordPolicy.accepts(hit) && running.get() && !muted.get() && !paused.get()","System.currentTimeMillis() >= suppressUntilMs","setKeywordsThreshold(0.20f)","setKeywordsScore(1.5f)","setNumTrailingBlanks(2)","recorder.release();","spotter.reset(stream)","ECHO_COOLDOWN_MS = 700L","Manifest.permission.RECORD_AUDIO"]:
   self.assertIn(x,native)
  self.assertIn('("CORTANA", "@CORTANA", ["▁C", "OR", "T", "AN", "A"])',W)
  self.assertIn('("HEY CORTANA", "@HEY_CORTANA", ["▁HE", "Y", "▁C", "OR", "T", "AN", "A"])',W)
  self.assertIn("pieces != expected",W)
  self.assertIn("f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a",W)
  restore=W.split("private void restoreWakeOnForeground() {",1)[1].split("@Override",1)[0]
  for x in ["CortanaVoiceService.hasLiveInstance()","!p.getBoolean(WidgetBridge.KEY_WAKE_WORD,false)","Manifest.permission.RECORD_AUDIO","wakeRestoreAttempted=true","startForegroundService(i)"]:
   self.assertIn(x,restore)
  self.assertIn("super.onResume();\n                      restoreWakeOnForeground();",W)
  self.assertIn("instanceAlive=false",W)
  self.assertIn("if(keyguard==null||keyguard.isKeyguardLocked())return;",W)
  self.assertIn("webWakePaused=intent.getBooleanExtra",W)
  self.assertIn("wakeWord.setPausedForTurn(webWakePaused || busy.get() || recording.get())",W)
  self.assertIn('VoiceFeedback.state("idle")',W)
if __name__=="__main__":unittest.main(verbosity=2)
