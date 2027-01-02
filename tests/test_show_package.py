from pathlib import Path
import re, ast, unittest, yaml
R=Path(__file__).resolve().parents[1]
W=(R/".github/workflows/build-apk.yml").read_text(encoding="utf-8")
class ShowPackage(unittest.TestCase):
 def test_release_isolation(self):
  self.assertIn('branches: ["cortana-show", "show-ota-candidate", "show-v0.3.12-candidate", "show-local-utility-candidate", "show-ota-v0.3.13-approved"]',W)
  self.assertIn("github.ref == 'refs/heads/cortana-show'",W)
  self.assertIn('tags: ["show-v*"]',W)
  self.assertIn("publish-show-prerelease:",W)
  self.assertEqual(yaml.safe_load(W)["jobs"]["publish-show-prerelease"]["if"], "startsWith(github.ref, 'refs/tags/show-v')")
  self.assertEqual(yaml.safe_load(W)["jobs"]["publish-approved-show-ota"]["if"], "github.ref == 'refs/heads/show-ota-v0.3.13-approved'")
  self.assertIn("--prerelease --latest=false",W)
  self.assertIn('test "$GITHUB_REF" = "refs/tags/$TAG"',W)
  self.assertIn("contents: write",W)
  self.assertNotIn("softprops/action-gh-release",W)
  self.assertIn("assembleRelease",W)
  self.assertIn("Cortana-Show-release-signed.apk",W)
  self.assertIn("ae5ba4751438c0ea08cde4196b0a79d38a8faf38d64eb055cf178fbfbc2fc3f5",W)
  self.assertIn("application-debuggable",W)
 def test_launcher_native_safety(self):
  for s in ["android.intent.category.HOME","android.intent.category.DEFAULT","singleTask","FLAG_KEEP_SCREEN_ON","SYSTEM_UI_FLAG_IMMERSIVE_STICKY","Settings.ACTION_SETTINGS","Settings.ACTION_WIFI_SETTINGS","MainActivity act = activity.get();","BRIGHTNESS_OVERRIDE_NONE","request.getOrigin()"]:
   self.assertIn(s,W)
  self.assertNotIn("if (context instanceof android.app.Activity)",W)
 def test_workflow_embedded_python_and_abi(self):
  doc=yaml.safe_load(W)
  steps=doc["jobs"]["build-android-apk"]["steps"]
  compiled=0
  for step in steps:
   for script in re.findall(r"<<\s*['\"]?(PY(?:EOF)?)['\"]?\n(.*?)\n\1(?:\n|$)",step.get("run",""),re.S):
    ast.parse(script[1]);compiled+=1
  self.assertGreaterEqual(compiled,5)
  for lib in ["libonnxruntime.so","libsherpa-onnx-c-api.so","libsherpa-onnx-cxx-api.so","libsherpa-onnx-jni.so","lib/armeabi-v7a/"]:
   self.assertIn(lib,W)
if __name__=="__main__":unittest.main()