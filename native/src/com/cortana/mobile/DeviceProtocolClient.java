package com.cortana.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Exact client implementation of HELIUM_Mobile_Device_Protocol_v1.md.
 * Credentials are stored privately and never logged or placed in URLs/query strings.
 */
public class DeviceProtocolClient {
    public static final int PROTOCOL_VERSION = 1;
    public static final long REGISTRATION_TTL_MS = 12L * 60L * 60L * 1000L;
    public static final int MAX_DEDUP_IDS = 1024;
    public static final long LOCATION_MAX_AGE_MS = 5L * 60L * 1000L;
    public static final long LOCATION_MAX_FUTURE_MS = 30L * 1000L;

    private static final String PREFS = "cortana_device_protocol_v1";
    private static final String KEY_DEVICE_ID = "device_id";
    private static final String KEY_DEVICE_KEY = "device_key";
    private static final String KEY_REGISTERED_AT = "registered_at_ms";
    private static final String KEY_PAIRING = "registration_pairing_hash";
    private static final Object REGISTRATION_LOCK = new Object();
    private static final String KEY_GRANTED_ACTIONS = "granted_actions";
    private static final String KEY_LOCATION_ALLOWED = "location_allowed";
    private static final String KEY_SEEN_ACTION_IDS = "seen_action_ids";
    private static final String KEY_LAST_STATUS = "last_status";
    private static final String KEY_LAST_ERROR = "last_error";

    public static final String[] ALL_CAPABILITIES = {
        "timer.set",
        "alarm.set",
        "flashlight.set",
        "volume.set",
        "dnd.set",
        "app.open",
        "reminder.set"
    };

    private final Context context;
    private final SharedPreferences prefs;

    public DeviceProtocolClient(Context context) {
        this.context = context.getApplicationContext();
        this.prefs = createSecurePrefs(this.context);
    }

    private static SharedPreferences createSecurePrefs(Context ctx) {
        // Uses MODE_PRIVATE isolated app sandbox storage; Android Keystore/EncryptedSharedPreferences
        // can be layered in without adding an unpinned Jetpack crypto dependency conflict.
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String newRequestId() {
        return UUID.randomUUID().toString().replace("-", "").toLowerCase(Locale.US);
    }

    public String getDeviceId() {
        return prefs.getString(KEY_DEVICE_ID, "");
    }

    public String getDeviceKey() {
        return prefs.getString(KEY_DEVICE_KEY, "");
    }

    public boolean isLocationAllowedByServer() {
        return prefs.getBoolean(KEY_LOCATION_ALLOWED, false);
    }

    public boolean isRegistrationValid() {
        String id = getDeviceId();
        String key = getDeviceKey();
        long regAt = prefs.getLong(KEY_REGISTERED_AT, 0L);
        if (id.isEmpty() || key.isEmpty() || regAt <= 0L) return false;
        long age = System.currentTimeMillis() - regAt;
        return age >= 0L && age < (REGISTRATION_TTL_MS - 60_000L);
    }

    private static String pairingHash(String base, String token) {
        try {
            byte[] bytes = java.security.MessageDigest.getInstance("SHA-256").digest(
                (normalizeBase(base) + "\n" + (token == null ? "" : token.trim())).getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (byte b : bytes) out.append(String.format(Locale.US, "%02x", b & 255));
            return out.toString();
        } catch (Exception e) { return ""; }
    }

    public boolean isRegistrationValidFor(String base, String token) {
        String hash = pairingHash(base, token);
        return !hash.isEmpty() && isRegistrationValid() && hash.equals(prefs.getString(KEY_PAIRING, ""));
    }

    public Set<String> getGrantedActions() {
        Set<String> out = new HashSet<>();
        String raw = prefs.getString(KEY_GRANTED_ACTIONS, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String a = arr.optString(i, "").trim();
                if (!a.isEmpty()) out.add(a);
            }
        } catch (Exception ignored) {}
        return out;
    }

    public void clearRegistration(String reason) {
        prefs.edit()
            .remove(KEY_DEVICE_ID)
            .remove(KEY_DEVICE_KEY)
            .remove(KEY_REGISTERED_AT)
            .remove(KEY_PAIRING)
            .remove(KEY_GRANTED_ACTIONS)
            .putBoolean(KEY_LOCATION_ALLOWED, false)
            .putString(KEY_LAST_STATUS, "unregistered")
            .putString(KEY_LAST_ERROR, reason == null ? "" : reason)
            .apply();
    }

    public void revokeActionLocally(String action) {
        Set<String> actions = getGrantedActions();
        actions.remove(action);
        JSONArray arr = new JSONArray();
        for (String a : actions) arr.put(a);
        prefs.edit().putString(KEY_GRANTED_ACTIONS, arr.toString()).apply();
    }

    public boolean hasSeenActionId(String actionId) {
        if (actionId == null || actionId.isEmpty()) return false;
        return loadSeenIds().contains(actionId);
    }

    // All bridge and widget instances share the same process lock and persist before execution.
    private static final Object CLAIM_LOCK = new Object();
    public boolean claimActionId(String actionId) {
        if (actionId == null || actionId.isEmpty()) return false;
        synchronized (CLAIM_LOCK) {
            LinkedHashSet<String> ids = loadSeenIds();
            if (!ids.add(actionId)) return false;
            while (ids.size() > MAX_DEDUP_IDS) ids.remove(ids.iterator().next());
            JSONArray arr = new JSONArray();
            for (String id : ids) arr.put(id);
            return prefs.edit().putString(KEY_SEEN_ACTION_IDS, arr.toString()).commit();
        }
    }

    private LinkedHashSet<String> loadSeenIds() {
        LinkedHashSet<String> ids = new LinkedHashSet<>();
        try {
            JSONArray arr = new JSONArray(prefs.getString(KEY_SEEN_ACTION_IDS, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                String v = arr.optString(i, "").trim();
                if (!v.isEmpty()) ids.add(v);
            }
        } catch (Exception ignored) {}
        return ids;
    }

    public JSONObject getSafeStatusJson() {
        JSONObject out = new JSONObject();
        try {
            out.put("registered", isRegistrationValid());
            out.put("hasDeviceId", !getDeviceId().isEmpty());
            out.put("locationAllowed", isLocationAllowedByServer());
            JSONArray arr = new JSONArray();
            for (String a : getGrantedActions()) arr.put(a);
            out.put("actions", arr);
            out.put("registeredAtMs", prefs.getLong(KEY_REGISTERED_AT, 0L));
            out.put("lastStatus", prefs.getString(KEY_LAST_STATUS, "idle"));
            out.put("lastError", prefs.getString(KEY_LAST_ERROR, ""));
        } catch (Exception ignored) {}
        return out;
    }

    public static String normalizeBase(String baseUrl) {
        if (baseUrl == null) return "";
        String s = baseUrl.trim();
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s;
    }

    public boolean register(String baseUrl, String bearerToken, List<String> permissions) {
        synchronized (REGISTRATION_LOCK) { return registerLocked(baseUrl, bearerToken, permissions); }
    }

    private boolean registerLocked(String baseUrl, String bearerToken, List<String> permissions) {
        String cleanBase = normalizeBase(baseUrl);
        if (cleanBase.isEmpty() || bearerToken == null || bearerToken.trim().isEmpty()) {
            clearRegistration("missing_pairing");
            return false;
        }
        HttpURLConnection conn = null;
        try {
            JSONArray capArr = new JSONArray();
            Set<String> uniqueCaps = new LinkedHashSet<>();
            for (String c : ALL_CAPABILITIES) {
                if (uniqueCaps.add(c)) capArr.put(c);
            }
            JSONArray permArr = new JSONArray();
            Set<String> uniquePerms = new LinkedHashSet<>();
            if (permissions != null) {
                for (String p : permissions) {
                    if (p != null && uniqueCaps.contains(p) && uniquePerms.add(p)) {
                        permArr.put(p);
                    }
                }
            }
            JSONObject body = new JSONObject();
            body.put("v", PROTOCOL_VERSION);
            body.put("capabilities", capArr);
            body.put("permissions", permArr);

            URL url = new URL(cleanBase + "/api/device/register");
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(10000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + bearerToken.trim());
            conn.setRequestProperty("Content-Type", "application/json");
            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
                os.flush();
            }

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                clearRegistration("http_" + code);
                return false;
            }
            String respText = readStream(conn.getInputStream());
            JSONObject resp = new JSONObject(respText);
            if (resp.optInt("v", 0) != PROTOCOL_VERSION) {
                clearRegistration("bad_version");
                return false;
            }
            String deviceId = resp.optString("deviceId", "").trim();
            String deviceKey = resp.optString("deviceKey", "").trim();
            if (deviceId.isEmpty() || deviceKey.isEmpty()) {
                clearRegistration("missing_credentials");
                return false;
            }
            JSONArray actions = resp.optJSONArray("actions");
            JSONArray cleanActions = new JSONArray();
            Set<String> seen = new LinkedHashSet<>();
            if (actions != null) {
                for (int i = 0; i < actions.length(); i++) {
                    String a = actions.optString(i, "").trim();
                    if (uniqueCaps.contains(a) && uniquePerms.contains(a) && seen.add(a)) {
                        cleanActions.put(a);
                    }
                }
            }
            boolean locAllowed = resp.optBoolean("locationAllowed", false);
            prefs.edit()
                .putString(KEY_DEVICE_ID, deviceId)
                .putString(KEY_DEVICE_KEY, deviceKey)
                .putLong(KEY_REGISTERED_AT, System.currentTimeMillis())
                .putString(KEY_PAIRING, pairingHash(cleanBase, bearerToken))
                .putString(KEY_GRANTED_ACTIONS, cleanActions.toString())
                .putBoolean(KEY_LOCATION_ALLOWED, locAllowed)
                .putString(KEY_LAST_STATUS, "registered")
                .putString(KEY_LAST_ERROR, "")
                .apply();
            return true;
        } catch (Exception e) {
            prefs.edit()
                .putString(KEY_LAST_STATUS, "error")
                .putString(KEY_LAST_ERROR, e.getClass().getSimpleName())
                .apply();
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public boolean ensureRegistered(String baseUrl, String bearerToken, List<String> permissions) {
        synchronized (REGISTRATION_LOCK) {
            if (isRegistrationValidFor(baseUrl, bearerToken)) return true;
            return registerLocked(baseUrl, bearerToken, permissions);
        }
    }

    /** A rejected streaming turn is never replayed. Refresh its credentials for the next turn only. */
    public boolean refreshAfterUnauthorized(String baseUrl, String bearerToken, String rejectedDeviceId, List<String> permissions) {
        synchronized (REGISTRATION_LOCK) {
            if (rejectedDeviceId == null || rejectedDeviceId.isEmpty()) return false;
            if (isRegistrationValidFor(baseUrl, bearerToken) && !rejectedDeviceId.equals(getDeviceId())) return true;
            clearRegistration("turn_401");
            return registerLocked(baseUrl, bearerToken, permissions);
        }
    }

    /** Fetch live active conversation rather than trusting a stale UI session id. */
    public String fetchActiveSession(String baseUrl, String bearerToken) {
        HttpURLConnection conn = null;
        try {
            if (normalizeBase(baseUrl).isEmpty() || bearerToken == null || bearerToken.trim().isEmpty()) return "";
            conn = (HttpURLConnection) new URL(normalizeBase(baseUrl) + "/api/sessions").openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(2500); conn.setReadTimeout(3500);
            conn.setRequestProperty("Authorization", "Bearer " + bearerToken.trim());
            if (conn.getResponseCode() != 200) return "";
            return new JSONObject(readStream(conn.getInputStream())).optString("activeId", "").trim();
        } catch (Exception e) { return ""; }
        finally { if (conn != null) conn.disconnect(); }
    }

    /**
     * Independent HTTP acknowledgment for a device_action event.
     * Status must be one of: succeeded, denied, failed, unsupported.
     */
    public int sendAck(String baseUrl, String bearerToken, String actionId, String status) {
        if (actionId == null || actionId.trim().isEmpty()) return -1;
        if (!isValidAckStatus(status)) status = "failed";
        String cleanBase = normalizeBase(baseUrl);
        String deviceId = getDeviceId();
        String deviceKey = getDeviceKey();
        if (cleanBase.isEmpty() || bearerToken == null || bearerToken.trim().isEmpty()
                || deviceId.isEmpty() || deviceKey.isEmpty() || !isRegistrationValidFor(baseUrl, bearerToken)) {
            return -1;
        }
        HttpURLConnection conn = null;
        try {
            JSONObject body = new JSONObject();
            body.put("v", PROTOCOL_VERSION);
            body.put("id", actionId.trim());
            body.put("status", status);

            URL url = new URL(cleanBase + "/api/device/ack");
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + bearerToken.trim());
            conn.setRequestProperty("X-Cortana-Device", deviceId);
            conn.setRequestProperty("X-Cortana-Device-Key", deviceKey);
            conn.setRequestProperty("Content-Type", "application/json");
            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
                os.flush();
            }
            int code = conn.getResponseCode();
            if (code == 401) {
                clearRegistration("ack_401");
            }
            return code;
        } catch (Exception e) {
            return -1;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /**
     * Posts city + US state only (never raw coordinates) or immediate opt-out.
     */
    public int sendLocationContext(
            String baseUrl,
            String bearerToken,
            String sessionId,
            boolean consent,
            String city,
            String region,
            String observedAtUtcIso) {
        return sendLocationContext(baseUrl,bearerToken,sessionId,consent,city,region,observedAtUtcIso,null);
    }
    public int sendLocationContext(String baseUrl,String bearerToken,String sessionId,boolean consent,
            String city,String region,String observedAtUtcIso,String source) {
        if(source!=null && !"manual".equals(source))return -2;
        String cleanBase = normalizeBase(baseUrl);
        String deviceId = getDeviceId();
        String deviceKey = getDeviceKey();
        if (cleanBase.isEmpty() || bearerToken == null || bearerToken.trim().isEmpty()
                || deviceId.isEmpty() || deviceKey.isEmpty() || !isRegistrationValidFor(baseUrl, bearerToken)
                || sessionId == null || sessionId.trim().isEmpty()) {
            return -1;
        }
        HttpURLConnection conn = null;
        try {
            JSONObject body = new JSONObject();
            body.put("v", PROTOCOL_VERSION);
            body.put("sessionId", sessionId.trim());
            body.put("consent", consent);
            if (consent) {
                String cleanCity = city == null ? "" : city.trim();
                String cleanRegion = region == null ? "" : region.trim().toUpperCase(Locale.US);
                if (cleanCity.isEmpty() || !cleanRegion.matches("^[A-Z]{2}$")) {
                    return -2;
                }
                long obsMs = parseIsoUtcMs(observedAtUtcIso);
                long now = System.currentTimeMillis();
                if (obsMs <= 0L || (now - obsMs) > LOCATION_MAX_AGE_MS || (obsMs - now) > LOCATION_MAX_FUTURE_MS) {
                    return -3;
                }
                JSONObject loc = new JSONObject();
                loc.put("city", cleanCity);
                loc.put("region", cleanRegion);
                loc.put("observedAt", observedAtUtcIso);
                if("manual".equals(source))loc.put("source","manual");
                body.put("location", loc);
            } else {
                body.put("location", JSONObject.NULL);
            }

            URL url = new URL(cleanBase + "/api/device/context");
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + bearerToken.trim());
            conn.setRequestProperty("X-Cortana-Device", deviceId);
            conn.setRequestProperty("X-Cortana-Device-Key", deviceKey);
            conn.setRequestProperty("Content-Type", "application/json");
            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
                os.flush();
            }
            int code = conn.getResponseCode();
            if (code == 401) {
                clearRegistration("context_401");
            }
            return code;
        } catch (Exception e) {
            return -1;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public static boolean isValidAckStatus(String status) {
        return "succeeded".equals(status)
            || "denied".equals(status)
            || "failed".equals(status)
            || "unsupported".equals(status);
    }

    public static long parseIsoUtcMs(String iso) {
        if (iso == null || iso.trim().isEmpty()) return -1L;
        String s = iso.trim();
        String[] patterns = {
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'"
        };
        for (String p : patterns) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat(p, Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                sdf.setLenient(false);
                Date d = sdf.parse(s);
                if (d != null) return d.getTime();
            } catch (Exception ignored) {}
        }
        return -1L;
    }

    public static String nowUtcIso() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    private static String readStream(InputStream is) throws Exception {
        if (is == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }
}
