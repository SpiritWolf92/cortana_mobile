package com.cortana.mobile;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.os.Build;
import android.provider.AlarmClock;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;

/**
 * Allowlisted, strictly typed Android handler for HELIUM_Mobile_Device_Protocol_v1.md.
 * Never executes arbitrary intents, URLs, shell commands, packages, or calendar mutations.
 */
public class ActionRouter {
    private final Context context;
    private final DeviceProtocolClient protocol;

    public ActionRouter(Context context, DeviceProtocolClient protocol) {
        this.context = context.getApplicationContext();
        this.protocol = protocol;
    }

    /**
     * Returns list of capabilities whose Android OS permissions are currently granted.
     */
    public List<String> getCurrentlyPermittedCapabilities() {
        List<String> out = new ArrayList<>();
        if (CortanaAlarmStore.canScheduleTimer(context)) out.add("timer.set");
        if (CortanaAlarmStore.canScheduleExact(context)) {
            out.add("alarm.set");
        }
        if (hasTorch()) {
            out.add("flashlight.set");
        }
        out.add("volume.set");
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || (nm != null && nm.isNotificationPolicyAccessGranted())) {
            out.add("dnd.set");
        }
        out.add("app.open");
        if (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) {
            out.add("reminder.set");
        }
        return out;
    }

    /**
     * Validates and executes a device_action event envelope and returns a truthful ack status.
     */
    public String handleActionEnvelope(JSONObject data, String activeSessionId) {
        if (data == null) return "failed";
        if (data.optInt("v", 0) != DeviceProtocolClient.PROTOCOL_VERSION) return "unsupported";

        String id = data.optString("id", "").trim();
        String action = data.optString("action", "").trim();
        String sessionId = data.optString("sessionId", "").trim();
        String expiresAt = data.optString("expiresAt", "").trim();
        JSONObject args = data.optJSONObject("arguments");

        if (id.isEmpty() || action.isEmpty() || args == null) return "failed";

        // Expiry check
        long expMs = DeviceProtocolClient.parseIsoUtcMs(expiresAt);
        if (expMs <= 0L || System.currentTimeMillis() > expMs) {
            return "failed";
        }

        // Session scope isolation
        if (activeSessionId == null || activeSessionId.trim().isEmpty() || sessionId.isEmpty() || !activeSessionId.equals(sessionId)) {
            return "denied";
        }

        // Replay dedup across reconnects
        if (protocol.hasSeenActionId(id)) {
            return "failed";
        }

        // Must be granted by desktop AND currently allowed by Android permissions
        Set<String> granted = protocol.getGrantedActions();
        if (!granted.contains(action)) {
            return "denied";
        }
        if (!getCurrentlyPermittedCapabilities().contains(action)) {
            protocol.revokeActionLocally(action);
            return "denied";
        }

        // Mark seen right before execution so a crash/reconnect never executes twice.
        if (!protocol.claimActionId(id)) return "failed";

        switch (action) {
            case "timer.set":
                return handleTimerSet(args);
            case "alarm.set":
                return handleAlarmSet(args);
            case "flashlight.set":
                return handleFlashlightSet(args);
            case "volume.set":
                return handleVolumeSet(args);
            case "dnd.set":
                return handleDndSet(args);
            case "app.open":
                return handleAppOpen(args);
            case "reminder.set":
                return handleReminderSet(args);
            default:
                return "unsupported";
        }
    }

    /**
     * Offline-only execution path reusing the exact same 7 typed allowlisted handlers
     * and Android OS permission checks when the desktop server is confirmed unreachable pre-send.
     */
    public String handleOfflineAllowed(JSONObject data) {
        if (data == null || data.optInt("v", 0) != DeviceProtocolClient.PROTOCOL_VERSION) return "unsupported";
        String action = data.optString("action", "").trim();
        JSONObject args = data.optJSONObject("arguments");
        if (action.isEmpty() || args == null) return "failed";
        if ("alarm.skip_next".equals(action)) return CortanaAlarmStore.skipByVoice(context,args.optString("target",""));
        if (!getCurrentlyPermittedCapabilities().contains(action)) return "denied";
        switch (action) {
            case "timer.set": return handleTimerSet(args);
            case "alarm.set": return handleAlarmSet(args);
            case "flashlight.set": return handleFlashlightSet(args);
            case "volume.set": return handleVolumeSet(args);
            case "dnd.set": return handleDndSet(args);
            case "app.open": return "spotify".equals(args.optString("app")) ? openSpotifyLocal() : handleAppOpen(args);
            case "reminder.set": return handleReminderSet(args);
            default: return "unsupported";
        }
    }

    // Deliberately not added to the remote Core capability allowlist.
    public String executeLocalUtility(OfflineCommandParser.ParsedCommand cmd) {
        if(!LocalDeviceUtility.handles(cmd.action))return null;
        final AudioManager am=(AudioManager)context.getSystemService(Context.AUDIO_SERVICE);
        return LocalDeviceUtility.execute(cmd,new LocalDeviceUtility.Port(){
            public long nowMs(){return System.currentTimeMillis();}
            public java.util.TimeZone localZone(){return java.util.TimeZone.getDefault();}
            public int max(){return am==null?0:am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);}
            public int current(){return am.getStreamVolume(AudioManager.STREAM_MUSIC);}
            public boolean muted(){return am.isStreamMute(AudioManager.STREAM_MUSIC);}
            public boolean fixed(){return am.isVolumeFixed();}
            public void set(int step){am.setStreamVolume(AudioManager.STREAM_MUSIC,step,0);}
            public void adjust(int direction){am.adjustStreamVolume(AudioManager.STREAM_MUSIC,direction>0?AudioManager.ADJUST_RAISE:AudioManager.ADJUST_LOWER,0);}
            public void mute(boolean muted){am.adjustStreamVolume(AudioManager.STREAM_MUSIC,muted?AudioManager.ADJUST_MUTE:AudioManager.ADJUST_UNMUTE,0);}
        });
    }

    private String handleTimerSet(JSONObject args) {
        if (!args.has("seconds") || !(args.opt("seconds") instanceof Number)) return "failed";
        int seconds = args.optInt("seconds", -1);
        if (seconds < 1 || seconds > 86400) return "failed";
        String label = args.optString("label", "").trim();
        return CortanaAlarmStore.scheduleTimer(context, "", seconds, label);
    }

    private String handleAlarmSet(JSONObject args) {
        if (!args.has("hour") || !args.has("minute")) return "failed";
        if (!(args.opt("hour") instanceof Number) || !(args.opt("minute") instanceof Number)) return "failed";
        int hour = args.optInt("hour", -1);
        int minute = args.optInt("minute", -1);
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "failed";
        String label = args.optString("label", "");
        int dayOffset = args.optInt("dayOffset", 0);
        // Native Cortana alarm system (no Better Alarm integration).
        return CortanaAlarmStore.scheduleDailyOrNext(context, hour, minute, label, dayOffset);
    }

    private String handleFlashlightSet(JSONObject args) {
        if (!args.has("enabled") || !(args.opt("enabled") instanceof Boolean)) return "failed";
        boolean enabled = args.optBoolean("enabled", false);
        try {
            CameraManager cm = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return "unsupported";
            for (String camId : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(camId);
                Boolean flash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer lens = cc.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(flash) && (lens == null || lens == CameraCharacteristics.LENS_FACING_BACK)) {
                    cm.setTorchMode(camId, enabled);
                    return "succeeded";
                }
            }
            return "unsupported";
        } catch (SecurityException se) {
            return "denied";
        } catch (Exception e) {
            return "failed";
        }
    }

    private String handleVolumeSet(JSONObject args) {
        if (!args.has("percent") || !(args.opt("percent") instanceof Number)) return "failed";
        int percent = args.optInt("percent", -1);
        if (percent < 0 || percent > 100) return "failed";
        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return "failed";
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int target = Math.round((percent / 100f) * max);
            am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
            int actual = am.getStreamVolume(AudioManager.STREAM_MUSIC);
            return actual == target ? "succeeded" : "failed";
        } catch (SecurityException se) {
            return "denied";
        } catch (Exception e) {
            return "failed";
        }
    }

    private String handleDndSet(JSONObject args) {
        if (!args.has("enabled") || !(args.opt("enabled") instanceof Boolean)) return "failed";
        boolean enabled = args.optBoolean("enabled", false);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return "failed";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !nm.isNotificationPolicyAccessGranted()) {
            return "denied";
        }
        try {
            int desired = enabled
                ? NotificationManager.INTERRUPTION_FILTER_PRIORITY
                : NotificationManager.INTERRUPTION_FILTER_ALL;
            nm.setInterruptionFilter(desired);
            return nm.getCurrentInterruptionFilter() == desired ? "succeeded" : "failed";
        } catch (SecurityException se) {
            return "denied";
        } catch (Exception e) {
            return "failed";
        }
    }

    private String openSpotifyLocal() {
        try {
            Intent i = context.getPackageManager().getLaunchIntentForPackage("com.spotify.music");
            if (i == null) return "unsupported";
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(i);
            return "succeeded";
        } catch (android.content.ActivityNotFoundException e) {
            return "unsupported";
        } catch (SecurityException e) {
            return "denied";
        } catch (Exception e) {
            return "failed";
        }
    }

    private String handleAppOpen(JSONObject args) {
        String alias = args.optString("app", "").trim().toLowerCase();
        Intent i;
        switch (alias) {
            case "clock":
                i = new Intent(AlarmClock.ACTION_SHOW_ALARMS);
                break;
            case "calendar":
                i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_CALENDAR);
                break;
            case "calculator":
                i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_CALCULATOR);
                break;
            case "settings":
                i = new Intent(Settings.ACTION_SETTINGS);
                break;
            case "music":
                i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_MUSIC);
                break;
            default:
                return "unsupported";
        }
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (i.resolveActivity(context.getPackageManager()) == null) return "unsupported";
            context.startActivity(i);
            return "succeeded";
        } catch (SecurityException se) {
            return "denied";
        } catch (Exception e) {
            return "failed";
        }
    }

    private String handleReminderSet(JSONObject args) {
        if (!args.has("seconds") || !(args.opt("seconds") instanceof Number)) return "failed";
        int seconds = args.optInt("seconds", -1);
        String text = args.optString("text", "").trim();
        return ReminderReceiver.schedule(context, seconds, text);
    }

    private boolean hasTorch() {
        try {
            CameraManager cm = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return false;
            for (String camId : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(camId);
                if (Boolean.TRUE.equals(cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE))) return true;
            }
        } catch (Exception ignored) {}
        return false;
    }
}
