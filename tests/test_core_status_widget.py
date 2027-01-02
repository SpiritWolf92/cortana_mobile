import pathlib,re,subprocess,tempfile,unittest,xml.etree.ElementTree as ET
R=pathlib.Path(__file__).resolve().parents[1]
W=(R/'.github/workflows/build-apk.yml').read_text()
J=(R/'native/src/com/cortana/mobile/CoreStatusWidget.java').read_text()
APP=(R/'www/js/app.js').read_text()
HTML=(R/'www/index.html').read_text()
NS='{http://schemas.android.com/apk/res/android}'
class WidgetTests(unittest.TestCase):
    def test_terminal_policy(self):
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(['javac','-d',d,str(R/'native/src/com/cortana/mobile/TerminalWidgetPolicy.java'),str(R/'tests/TerminalWidgetPolicyTest.java')],check=True)
            subprocess.run(['java','-cp',d,'TerminalWidgetPolicyTest'],check=True)
    def test_policy(self):
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(['javac','-d',d,str(R/'native/src/com/cortana/mobile/CoreStatusWidgetPolicy.java'),str(R/'tests/CoreStatusWidgetPolicyTest.java')],check=True)
            subprocess.run(['java','-cp',d,'CoreStatusWidgetPolicyTest'],check=True)
    def resource(self,n):
        return ET.fromstring(re.search(r'write_res\("'+re.escape(n)+r'", """(.*?)"""\)',W,re.S).group(1).strip())
    def test_layout(self):
        l=self.resource('layout/cortana_core_status_widget.xml')
        self.assertEqual(l.get(NS+'background'),'@android:color/transparent')
        self.assertEqual([e.tag for e in l],['TextClock','TextClock','TextView','TextView','TextView'])
        self.assertEqual(l[0].get(NS+'format12Hour'),'HHmm')
        self.assertEqual(l[0].get(NS+'format24Hour'),'HHmm')
        self.assertEqual(l[1].get(NS+'format12Hour'),'EEE dd MMM yyyy')
        self.assertEqual(l[1].get(NS+'format24Hour'),'EEE dd MMM yyyy')
        self.assertEqual(l[1].get(NS+'textAllCaps'),'true')
        self.assertEqual(l.get(NS+'visibility'),'invisible')
        self.assertNotRegex(ET.tostring(l).decode(),'ImageView|Button|drawable')
    def test_host(self):
        x=self.resource('xml/cortana_core_status_widget_info.xml')
        self.assertEqual(x.get(NS+'widgetCategory'),'home_screen|keyguard')
        self.assertGreaterEqual(int(x.get(NS+'updatePeriodMillis')),1800000)
        self.assertIn('horizontal|vertical',x.get(NS+'resizeMode'))
        self.assertIn('onAppWidgetOptionsChanged',J)
        self.assertIn('setTextViewTextSize(R.id.terminal_widget_clock',J)
        self.assertIn('".CoreStatusWidget", f"{ns}exported": "false"',W)
    def test_privacy_and_bounds(self):
        self.assertNotRegex(J,'WakeWord|Microphone|startService|startActivity|KEEP_SCREEN_ON|KeyguardManager|setShowWhenLocked|AlarmManager')
        self.assertIn('getBoolean(KEY_ENABLED,false)',J)
        self.assertIn('OfflineSttEngine.peekWarmStatus()',J)
        self.assertNotIn('OfflineSttEngine.shared(',J)
        self.assertIn('core_status_widget_enabled',J)
        self.assertIn('getBoolean(KEY_PAUSED,false)',J)
        self.assertIn('ids(app).length==0',J)
        self.assertIn('setInstanceFollowRedirects(false)',J)
        self.assertIn('setRequestProperty("Authorization","Bearer "+token)',J)
        self.assertIn('out.size()+n>8192',J)
        self.assertIn('revision==startedRevision',J)
        self.assertIn('url.equals(p.getString(WidgetBridge.KEY_URL',J)
        self.assertIn('result.finish()',J)
        self.assertIn('CORE CHECK · ',J)
        self.assertIn('LOCAL: READY',J)
        self.assertIn('AS OF ',J)
        self.assertIn('render(c); refresh(c);',J)
    def test_opt_in_and_normal_refresh(self):
        self.assertRegex(HTML,r'id="toggle-core-status-widget" type="checkbox"\s*/>')
        self.assertIn('setCoreStatusWidgetEnabled',APP)
        self.assertIn('setCoreStatusWidgetPaused?.(true)',APP)
        self.assertIn('status.ready===true?"READY"',APP)
        self.assertIn('current.url===pairing.url && current.token===pairing.token',APP)
        self.assertIn('if (changed) CoreStatusWidget.pairingChanged(context)',W)
if __name__=='__main__': unittest.main()
