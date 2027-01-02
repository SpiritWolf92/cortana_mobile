"""Run the actual ShowUpdater flag and signer-check methods in an API-28 archive model.
Android 9's getPackageArchiveInfo collects certificates only when GET_SIGNATURES is set.
Source: https://android.googlesource.com/platform/frameworks/base/+/refs/tags/android-9.0.0_r47/core/java/android/content/pm/PackageManager.java
This is a deterministic compatibility regression, not a Fire OS instrumentation test.
"""
from pathlib import Path
import tempfile, subprocess, hashlib
src=(Path(__file__).resolve().parents[1]/"native/src/com/cortana/mobile/ShowUpdater.java").read_text(encoding="utf8")
def method(name):
    begin=src.index(name)
    start=src.index("{",begin); n=0
    for i in range(start,len(src)):
        if src[i]=="{":n+=1
        elif src[i]=="}":
            n-=1
            if n==0:return src[begin:i+1]
    raise AssertionError(name)
methods="\n".join(method(n) for n in ["private static int certFlags()", "private static String hex(", "private static boolean pinned("])
cert=hashlib.sha256(b"test-signer").hexdigest()
program='''
import java.security.MessageDigest;
import java.util.Locale;
public class ShowApi28 {
 static class Build {static class VERSION {static int SDK_INT;}}
 static class PackageManager {static final int GET_SIGNATURES=64, GET_SIGNING_CERTIFICATES=0x08000000;}
 record Signature(byte[] bytes){byte[] toByteArray(){return bytes;}}
 record SigningInfo(Signature[] signers){Signature[] getApkContentsSigners(){return signers;}}
 static class PackageInfo {Signature[] signatures; SigningInfo signingInfo;}
 static final String CERT="'''+cert+'''";
'''+methods+'''
 static PackageInfo archive(int flags,Signature[] signers) {
   PackageInfo p=new PackageInfo();
   // Android Pie only collects archive certificates with the legacy flag.
   if((flags & PackageManager.GET_SIGNATURES)!=0){
     p.signatures=signers;
     if((flags & PackageManager.GET_SIGNING_CERTIFICATES)!=0)p.signingInfo=new SigningInfo(signers);
   }
   return p;
 }
 static void need(boolean b,String story){if(!b)throw new AssertionError(story);}
 public static void main(String[] args)throws Exception{
   Signature sig=new Signature("test-signer".getBytes(java.nio.charset.StandardCharsets.UTF_8));
   Signature bad=new Signature("wrong".getBytes(java.nio.charset.StandardCharsets.UTF_8));
   Build.VERSION.SDK_INT=28;
   need(!pinned(archive(PackageManager.GET_SIGNING_CERTIFICATES,new Signature[]{sig})),"old flag reproduces reject");
   need(pinned(archive(certFlags(),new Signature[]{sig})),"both flags collect pinned signer");
   need(!pinned(archive(certFlags(),new Signature[]{bad})),"wrong signer rejected");
   need(!pinned(archive(certFlags(),new Signature[]{sig,bad})),"multiple signers rejected");
   need(!pinned(archive(PackageManager.GET_SIGNATURES,new Signature[]{sig})),"missing modern signer fails closed");
   Build.VERSION.SDK_INT=27;need(pinned(archive(certFlags(),new Signature[]{sig})),"legacy platform pin");
   System.out.println("Show API28 archive flag and signer checks PASS 6/6");
 }
}'''
with tempfile.TemporaryDirectory() as d:
    p=Path(d)/"ShowApi28.java";p.write_text(program,encoding="utf8")
    subprocess.run(["java",str(p)],check=True)
