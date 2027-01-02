"""Execute the real Java speech classifier and guard the mobile protocol changes."""
import pathlib, subprocess, tempfile, unittest
ROOT = pathlib.Path(__file__).resolve().parents[1]
JAVA = ROOT / "native/src/com/cortana/mobile"
class NativeReliability(unittest.TestCase):
    def test_noise_markers(self):
        with tempfile.TemporaryDirectory() as d:
            src=pathlib.Path(d)/"VoiceCheck.java"
            src.write_text("""import com.cortana.mobile.VoiceTranscript;
public class VoiceCheck {
 public static void main(String[] args){
  String[] noise={"(clicking) (buzzing)","[MUSIC]", " [silence]. ","[inaudible]", "(background noise)"};
  String[] speech={"", "hello", "turn on the flashlight", "play music", "(clicking) set an alarm", "my music", "[music] hello"};
  for(String s:noise)if(!VoiceTranscript.isNoiseOnly(s))throw new AssertionError("Noise missed: "+s);
  for(String s:speech)if(VoiceTranscript.isNoiseOnly(s))throw new AssertionError("Speech lost: "+s);
 }
}""",encoding="utf-8")
            subprocess.run(["javac","-d",d,str(JAVA/"VoiceTranscript.java"),str(src)],check=True)
            subprocess.run(["java","-cp",d,"VoiceCheck"],check=True)
    def test_release_version(self):
        import json
        v=json.loads((ROOT/"package.json").read_text(encoding="utf-8"))["version"]
        self.assertRegex(v,r"^0\.3\.([89]|\d{2,})$")
        self.assertIn('const APP_VERSION = "'+v+'";', (ROOT/"www/js/updater.js").read_text(encoding="utf-8"))
        self.assertIn(">v"+v+"-show<", (ROOT/"www/index.html").read_text(encoding="utf-8"))
    def test_auth_no_replay_and_consent(self):
        wf=(ROOT/".github/workflows/build-apk.yml").read_text(encoding="utf-8")
        proto=(JAVA/"DeviceProtocolClient.java").read_text(encoding="utf-8")
        loc=(JAVA/"MobileLocationContext.java").read_text(encoding="utf-8")
        self.assertIn("refreshAfterUnauthorized(baseUrl, token, turnDeviceId",wf)
        self.assertIn("Device link refreshed; tap to retry",wf)
        self.assertIn("turnSessionId.equals(liveSid)",wf)
        self.assertIn("uniquePerms.contains(a)",proto)
        self.assertIn("isRegistrationValidFor",proto)
        self.assertIn("proto.sendLocationContext(base,token,sid,true,city,region,observed)",loc)
        self.assertIn("proto.sendLocationContext(base,token,old,false,null,null,null)",loc)
        self.assertIn("LOCATION_MAX_AGE_MS",loc)
        self.assertNotIn("ACCESS_BACKGROUND_LOCATION",wf)
if __name__=="__main__":unittest.main()
