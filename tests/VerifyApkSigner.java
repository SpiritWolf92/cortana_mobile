import com.android.apksig.ApkVerifier;
import java.io.File;
import java.security.MessageDigest;
import java.util.HexFormat;

/** Verify the cryptographic signer directly, independent of CLI output format. */
class VerifyApkSigner {
    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("APK and expected SHA-256 required");
        ApkVerifier.Result result = new ApkVerifier.Builder(new File(args[0])).build().verify();
        if (!result.isVerified()) throw new SecurityException("APK signature verification failed");
        if (!result.isVerifiedUsingV2Scheme() && !result.isVerifiedUsingV3Scheme()) throw new SecurityException("APK missing modern signature scheme");
        var certs = result.getSignerCertificates();
        if (certs.size() != 1) throw new SecurityException("Expected exactly one APK signer");
        String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(certs.get(0).getEncoded()));
        System.out.println("Verified signer SHA-256: " + digest);
        if (!MessageDigest.isEqual(digest.getBytes(java.nio.charset.StandardCharsets.US_ASCII),args[1].toLowerCase(java.util.Locale.ROOT).getBytes(java.nio.charset.StandardCharsets.US_ASCII)))
            throw new SecurityException("Existing mobile update signing certificate mismatch");
    }
}
