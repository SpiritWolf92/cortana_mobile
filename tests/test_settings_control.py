"""Settings retains existing control ids without adding a rejected lock-screen widget."""
import pathlib,re,unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
class Settings(unittest.TestCase):
 def test_settings_control_integrity(self):
  h=(ROOT/'www/index.html').read_text();part=h.split('id="prefs-backdrop"',1)[1].split('<!-- ALARMS',1)[0]
  ids=re.findall(r'id="([^"]+)"',part);self.assertEqual(len(ids),len(set(ids)))
  required=['terminal-callsign','toggle-phone-actions','toggle-location-opt-in','meta-location-status','location-mode-select','manual-city','manual-region','btn-save-location-mode','toggle-local-fast-path','toggle-local-chime','toggle-local-speech','toggle-time-24h','toggle-wake-word','meta-wake-status','meta-wake-input','toggle-mute','meta-device-status','meta-native-voice-route','meta-latency-status','meta-exit-reason','btn-perm-alarm','btn-perm-dnd','btn-perm-fullscreen','btn-perm-battery','btn-spotify-setup','btn-open-settings','btn-return-terminal','btn-retry-register','btn-close-prefs','btn-prefs-updates','prefs-core-readiness']
  for id in required:self.assertIn(id,ids)
  self.assertIn('<details id="prefs-advanced" class="prefs-group prefs-advanced">',part)
  self.assertNotRegex(part,r'<details[^>]*\bopen(?:[ =]|>)')
  self.assertNotIn("toggle-lock-clock",ids)
  self.assertFalse((ROOT/'native/src/com/cortana/mobile/CortanaLockClockWidget.java').exists())
  self.assertNotIn("CortanaLockClockWidget",(ROOT/'.github/workflows/build-apk.yml').read_text())
if __name__=='__main__':unittest.main(verbosity=2)
