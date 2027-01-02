package com.cortana.mobile;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.*;
import java.net.*;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Pattern;

/** Show-only verified OTA. Downloads into app-private cache; the platform confirms install. */
public final class ShowUpdater {
    private static final String PACKAGE = "com.cortana.show";
    private static final String CERT = "ae5ba4751438c0ea08cde4196b0a79d38a8faf38d64eb055cf178fbfbc2fc3f5";
    private static final String BASE = "https://github.com/SpiritWolf92/cortana_mobile/releases/download/";
    private static final long MAX = 512L * 1024 * 1024;
    private static final Pattern VERSION = Pattern.compile("(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,2})");
    private static volatile String status = "Ready";
    private static boolean busy;

    private ShowUpdater() {}
    public static String status() { return status; }
    static int code(String version) {
        if (version == null || !VERSION.matcher(version).matches()) throw new IllegalArgumentException("Invalid Show version");
        String[] v = version.split("\\.");
        return Integer.parseInt(v[0])*1000000 + Integer.parseInt(v[1])*1000 + Integer.parseInt(v[2]);
    }
    private static long versionCode(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }
    private static int certFlags() {
        // Android 9 getPackageArchiveInfo collects certificates only when GET_SIGNATURES is set.
        // Request both flags so modern SigningInfo is populated; still verify current signer only.
        return Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNATURES | PackageManager.GET_SIGNING_CERTIFICATES
            : PackageManager.GET_SIGNATURES;
    }
    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x & 255));
        return s.toString();
    }
    private static boolean pinned(PackageInfo info) throws Exception {
        if (info == null) return false;
        Signature[] signatures = Build.VERSION.SDK_INT >= 28
            ? (info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners())
            : info.signatures;
        return signatures != null && signatures.length == 1
            && CERT.equals(hex(MessageDigest.getInstance("SHA-256").digest(signatures[0].toByteArray())));
    }
    private static boolean safeUrl(URL u, boolean original) {
        String host = u.getHost().toLowerCase(Locale.ROOT);
        return "https".equals(u.getProtocol()) && (u.getPort() == -1 || u.getPort() == 443)
            && u.getUserInfo() == null && (original ? "github.com".equals(host)
            : ("release-assets.githubusercontent.com".equals(host) || "objects.githubusercontent.com".equals(host)
            || "github-releases.githubusercontent.com".equals(host)));
    }
    public static synchronized void start(Context app, String version, String digest, long expectedSize) {
        if (busy) return;
        try {
            PackageInfo current = app.getPackageManager().getPackageInfo(PACKAGE, certFlags());
            if (!PACKAGE.equals(app.getPackageName()) || !pinned(current)) throw new SecurityException("Installed Show certificate mismatch");
            if (code(version) <= versionCode(current)) throw new SecurityException("Update is not newer");
            if (digest == null || !digest.matches("[a-f0-9]{64}") || expectedSize <= 0 || expectedSize > MAX) throw new SecurityException("Invalid release asset metadata");
            if (Build.VERSION.SDK_INT >= 26 && !app.getPackageManager().canRequestPackageInstalls()) {
                app.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + PACKAGE))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                status = "Allow Cortana Show to install updates in Android Settings, then tap Install again.";
                return;
            }
        } catch (Exception e) { status = "Update rejected: " + e.getMessage(); return; }
        busy = true;
        status = "Downloading verified Show update...";
        new Thread(() -> {
            File target = null;
            try {
                File directory = new File(app.getCacheDir(), "show-ota");
                if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Cannot prepare private update directory");
                // Remove only previous installer APKs in our private cache.
                File[] old = directory.listFiles();
                if (old != null) for (File f : old) if (f.isFile() && f.getName().startsWith("show-") && f.getName().endsWith(".apk")) f.delete();
                target = File.createTempFile("show-", ".apk", directory);
                String url = BASE + "show-v" + version + "/Cortana-Show.apk";
                URL next = new URL(url);
                HttpURLConnection conn = null;
                for (int i=0; i<5; i++) {
                    if (!safeUrl(next, i==0)) throw new SecurityException("Untrusted download destination");
                    conn = (HttpURLConnection) next.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("Accept", "application/octet-stream");
                    int rc = conn.getResponseCode();
                    if (rc == 200) break;
                    String location = conn.getHeaderField("Location");
                    conn.disconnect(); conn = null;
                    if (rc < 300 || rc >= 400 || location == null) throw new IOException("Download HTTP " + rc);
                    next = new URL(next, location);
                }
                if (conn == null) throw new IOException("Too many download redirects");
                MessageDigest sha = MessageDigest.getInstance("SHA-256");
                long length = 0;
                try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(target)) {
                    byte[] buffer = new byte[65536]; int n;
                    while ((n = in.read(buffer)) != -1) {
                        length += n;
                        if (length > expectedSize || length > MAX) throw new IOException("APK exceeds advertised size");
                        sha.update(buffer, 0, n); out.write(buffer, 0, n);
                    }
                } finally { conn.disconnect(); }
                if (length != expectedSize || !digest.equals(hex(sha.digest()))) throw new SecurityException("APK SHA-256 or size mismatch");
                status = "Verifying package, signer and version...";
                PackageInfo candidate = app.getPackageManager().getPackageArchiveInfo(target.getAbsolutePath(), certFlags());
                PackageInfo current = app.getPackageManager().getPackageInfo(PACKAGE, certFlags());
                if (candidate == null) throw new SecurityException("Android could not parse Show APK");
                if (!PACKAGE.equals(candidate.packageName)) throw new SecurityException("Show APK package mismatch");
                if (!pinned(candidate)) throw new SecurityException("Show APK signer missing or does not match pinned certificate");
                if (versionCode(candidate) != code(version) || !(version+"-show").equals(candidate.versionName))
                    throw new SecurityException("Show APK version mismatch");
                if (!pinned(current) || versionCode(candidate) <= versionCode(current))
                    throw new SecurityException("Installed Show identity changed or update is not newer");
                Uri uri = FileProvider.getUriForFile(app, PACKAGE + ".ota", target);
                Intent installer = new Intent(Intent.ACTION_INSTALL_PACKAGE)
                    .setData(uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                app.startActivity(installer);
                status = "Verified update. Confirm installation in Android's package installer.";
                target = null; // keep file until installer has read it
            } catch (Exception e) { status = "Update failed: " + e.getMessage(); }
            finally {
                if (target != null) target.delete();
                synchronized (ShowUpdater.class) { busy = false; }
            }
        }, "Show-OTA").start();
    }
}

