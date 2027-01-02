import pathlib,subprocess,tempfile,unittest
R=pathlib.Path(__file__).resolve().parents[1]
W=(R/'.github/workflows/build-apk.yml').read_text()
J=(R/'native/src/com/cortana/mobile/AlarmRingingService.java').read_text()
APP=(R/'www/js/app.js').read_text()
HTML=(R/'www/index.html').read_text()
class FullscreenTests(unittest.TestCase):
    def test_policy(self):
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(['javac','-d',d,str(R/'native/src/com/cortana/mobile/FullScreenAlarmPolicy.java'),str(R/'tests/FullScreenAlarmPolicyTest.java')],check=True)
            subprocess.run(['java','-cp',d,'FullScreenAlarmPolicyTest'],check=True)
    def test_os_permission_authority_and_persistence(self):
        self.assertIn('p.getBoolean(FullScreenAlarmPolicy.KEY_EVER_ALLOWED,false)',W)
        self.assertIn('if(fullObserved!=fullHistory)p.edit().putBoolean',W)
        self.assertIn('full.canUseFullScreenIntent()',W)
        self.assertIn('nm.canUseFullScreenIntent()',J)
        self.assertIn('ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT',W)
        self.assertNotIn('grantRuntimePermission',W)
        self.assertIn('fullBadge.textContent=st.fullScreenAlarmStatus',APP)
        self.assertIn('id="fullscreen-permission-hint"',HTML)
        self.assertIn('Android controls access',APP)
    def test_preserve_in_place_updater(self):
        U=(R/'www/js/updater.js').read_text()
        self.assertNotIn('uninstall',U.lower())
        self.assertNotIn('localStorage.clear()',U)
        self.assertIn('APP_VERSION = "0.3.12"',U)
        self.assertIn('id="btn-open-alarms" class="hud-tab" type="button">Operations',HTML)
if __name__=='__main__': unittest.main()
