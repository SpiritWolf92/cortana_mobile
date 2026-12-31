package com.cortana.mobile;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import java.util.Calendar;
import java.util.Locale;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Cortana alarm store & scheduler backed by AlarmManager.setAlarmClock().
 * Persists across app restarts and device reboots (restored by BootRestoreReceiver).
 */
public class CortanaAlarmStore {
    public static final String PREFS = "cortana_native_alarms";
    private static final String KEY_ALARMS = "alarms_json";
    private static final String KEY_RINGING_ID = "ringing_alarm_id";
    private static final String KEY_RINGING_LABEL = "ringing_alarm_label";

    public static final String EXTRA_ALARM_ID = "cortana_alarm_id";
    public static final String EXTRA_ALARM_LABEL = "cortana_alarm_label";

    public static boolean canScheduleExact(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return am.canScheduleExactAlarms();
        }
        return true;
    }

    /**
     * Schedules a native alarm for hour (0-23) and minute (0-59) local device time.
     * Returns status string: "succeeded", "denied", or "failed".
     */
    public static String scheduleDailyOrNext(Context context, int hour, int minute, String label) {
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "failed";
        if (!canScheduleExact(context)) return "denied";

        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return "failed";

        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        if (cal.getTimeInMillis() <= System.currentTimeMillis() + 1000L) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }
        long triggerAtMs = cal.getTimeInMillis();
        String id = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String cleanLabel = (label == null || label.trim().isEmpty())
            ? String.format(Locale.US, "Cortana Alarm %02d:%02d", hour, minute)
            : label.trim();

        boolean scheduled = applyAlarmClock(context, am, id, cleanLabel, triggerAtMs);
        if (!scheduled) return "failed";

        try {
            JSONArray alarms = loadAlarms(context);
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("hour", hour);
            obj.put("minute", minute);
            obj.put("triggerAtMs", triggerAtMs);
            obj.put("label", cleanLabel);
            obj.put("enabled", true);
            alarms.put(obj);
            saveAlarms(context, alarms);

            // Verify the PendingIntent actually exists and AlarmManager reports a scheduled clock.
            PendingIntent check = buildAlarmPendingIntent(context, id, cleanLabel, PendingIntent.FLAG_NO_CREATE);
            if (check == null) return "failed";
            if (am.getNextAlarmClock() == null) return "failed";
            return "succeeded";
        } catch (Exception e) {
            return "failed";
        }
    }

    public static boolean snooze(Context context, String oldId, String label, int minutes) {
        if (!canScheduleExact(context)) return false;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;
        long triggerAtMs = System.currentTimeMillis() + Math.max(1, minutes) * 60_000L;
        String id = "snz_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String cleanLabel = (label == null || label.trim().isEmpty()) ? "Cortana Snooze" : label.trim();
        if (!applyAlarmClock(context, am, id, cleanLabel, triggerAtMs)) return false;
        try {
            JSONArray alarms = loadAlarms(context);
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("hour", -1);
            obj.put("minute", -1);
            obj.put("triggerAtMs", triggerAtMs);
            obj.put("label", cleanLabel + " (Snooze)");
            obj.put("enabled", true);
            alarms.put(obj);
            saveAlarms(context, alarms);
        } catch (Exception ignored) {}
        return true;
    }

    public static void cancelAlarm(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            PendingIntent pi = buildAlarmPendingIntent(context, id, "", PendingIntent.FLAG_NO_CREATE);
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        }
        JSONArray src = loadAlarms(context);
        JSONArray kept = new JSONArray();
        for (int i = 0; i < src.length(); i++) {
            JSONObject o = src.optJSONObject(i);
            if (o == null) continue;
            if (!id.equals(o.optString("id", ""))) kept.put(o);
        }
        saveAlarms(context, kept);
    }

    public static void markAlarmFired(Context context, String id) {
        JSONArray src = loadAlarms(context);
        JSONArray updated = new JSONArray();
        for (int i = 0; i < src.length(); i++) {
            JSONObject o = src.optJSONObject(i);
            if (o == null) continue;
            if (id.equals(o.optString("id", ""))) {
                try { o.put("enabled", false); } catch (Exception ignored) {}
            }
            updated.put(o);
        }
        saveAlarms(context, updated);
    }

    public static void setRingingState(Context context, String id, String label) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_RINGING_ID, id == null ? "" : id)
            .putString(KEY_RINGING_LABEL, label == null ? "" : label)
            .apply();
    }

    public static String getRingingAlarmId(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_RINGING_ID, "");
    }

    public static String getRingingAlarmLabel(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_RINGING_LABEL, "");
    }

    public static void restoreAll(Context context) {
        if (!canScheduleExact(context)) return;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long now = System.currentTimeMillis();
        JSONArray alarms = loadAlarms(context);
        JSONArray kept = new JSONArray();
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject o = alarms.optJSONObject(i);
            if (o == null) continue;
            if (o.optBoolean("enabled", false) && o.optLong("triggerAtMs", 0L) > now + 1000L) {
                applyAlarmClock(
                    context,
                    am,
                    o.optString("id", ""),
                    o.optString("label", "Cortana Alarm"),
                    o.optLong("triggerAtMs", 0L)
                );
                kept.put(o);
            }
        }
        saveAlarms(context, kept);
    }

    public static String listAlarmsJson(Context context) {
        JSONObject root = new JSONObject();
        try {
            root.put("alarms", loadAlarms(context));
            root.put("ringingId", getRingingAlarmId(context));
            root.put("ringingLabel", getRingingAlarmLabel(context));
            root.put("exactAllowed", canScheduleExact(context));
        } catch (Exception ignored) {}
        return root.toString();
    }

    private static boolean applyAlarmClock(
            Context context, AlarmManager am, String id, String label, long triggerAtMs) {
        try {
            PendingIntent firePi = buildAlarmPendingIntent(context, id, label, PendingIntent.FLAG_UPDATE_CURRENT);
            Intent showIntent = new Intent(context, MainActivity.class);
            showIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent showPi = PendingIntent.getActivity(context, id.hashCode() & 0x7FFFFFFF, showIntent, flags);
            AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(triggerAtMs, showPi);
            am.setAlarmClock(info, firePi);
            return true;
        } catch (SecurityException se) {
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    private static PendingIntent buildAlarmPendingIntent(Context context, String id, String label, int baseFlags) {
        Intent intent = new Intent(context, AlarmReceiver.class);
        intent.setAction("com.cortana.mobile.ACTION_ALARM_FIRE");
        intent.putExtra(EXTRA_ALARM_ID, id);
        intent.putExtra(EXTRA_ALARM_LABEL, label);
        int flags = baseFlags;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(context, id.hashCode() & 0x7FFFFFFF, intent, flags);
    }

    private static JSONArray loadAlarms(Context context) {
        SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            return new JSONArray(p.getString(KEY_ALARMS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private static void saveAlarms(Context context, JSONArray alarms) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ALARMS, alarms.toString())
            .apply();
    }
}
