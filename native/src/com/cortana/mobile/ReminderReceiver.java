package com.cortana.mobile;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Local exact-time reminder and labeled timer scheduler and notification receiver.
 * Persists reminders/timers across app restarts and device reboots.
 */
public class ReminderReceiver extends BroadcastReceiver {
    public static final String ACTION_FIRE = "com.cortana.mobile.ACTION_REMINDER_FIRE";
    private static final String PREFS = "cortana_reminders";
    private static final String KEY_REMINDERS = "reminders_json";
    private static final String CHANNEL_ID = "cortana_reminders";
    private static final String EXTRA_ID = "reminder_id";
    private static final String EXTRA_TEXT = "reminder_text";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_FIRE.equals(intent.getAction())) return;
        String id = intent.getStringExtra(EXTRA_ID);
        String text = intent.getStringExtra(EXTRA_TEXT);
        if (text == null || text.trim().isEmpty()) text = "Timer / Reminder from Cortana";

        JSONObject old=lookup(context,id);
        if(old!=null&&"timer".equals(old.optString("kind"))&&"succeeded".equals(CortanaAlarmStore.scheduleTimer(context,id,1,text)))return;
        ensureChannel(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            Intent open = new Intent(context, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(context, (id != null ? id.hashCode() : 1) & 0x7FFFFFFF, open, flags);

            NotificationCompat.Builder b = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_popup_reminder)
                .setContentTitle("Cortana Schedule")
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi);
            nm.notify((id != null ? id.hashCode() : (int) System.currentTimeMillis()) & 0x7FFFFFFF, b.build());
        }
        removeReminder(context, id);
    }

    public static String schedule(Context context, int seconds, String text) {
        if (seconds < 60 || seconds > 604800) return "failed";
        if (text == null || text.trim().isEmpty() || text.trim().length() > 160) return "failed";
        return scheduleInternal(context, null, seconds, text.trim(), "reminder");
    }

    public static String scheduleLabeledTimer(Context context, int seconds, String label) {
        return scheduleLabeledTimer(context, null, seconds, label);
    }

    public static String scheduleLabeledTimer(Context context, String existingId, int seconds, String label) {
        return CortanaAlarmStore.scheduleTimer(context,existingId==null?"":existingId,seconds,label);
    }
    private static JSONObject lookup(Context c,String id){
        JSONArray a=loadAll(c);
        for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&o.optString("id").equals(id))return o;}
        return null;
    }
    public static boolean isLegacyTimer(Context c,String id){JSONObject old=lookup(c,id);return old!=null&&"timer".equals(old.optString("kind"));}

    private static synchronized String scheduleInternal(Context context, String existingId, int seconds, String cleanText, String kind) {
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return "denied";
        }
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return "failed";

        String id = (existingId != null && !existingId.trim().isEmpty())
            ? existingId.trim()
            : UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        long triggerAtMs = System.currentTimeMillis() + (seconds * 1000L);

        try {
            // Cancel any previous PendingIntent for this ID to prevent duplicates on edit
            if (existingId != null && !existingId.trim().isEmpty()) {
                cancelPending(context, id);
            }
            PendingIntent pi = buildPendingIntent(context, id, cleanText, PendingIntent.FLAG_UPDATE_CURRENT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            }

            JSONArray arr = loadAll(context);
            JSONArray out = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject prev = arr.optJSONObject(i);
                if (prev != null && !id.equals(prev.optString("id", ""))) {
                    out.put(prev);
                }
            }
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("text", cleanText);
            obj.put("label", cleanText);
            obj.put("kind", kind);
            obj.put("durationSec", seconds);
            obj.put("triggerAtMs", triggerAtMs);
            out.put(obj);
            saveAll(context, out);

            PendingIntent check = buildPendingIntent(context, id, cleanText, PendingIntent.FLAG_NO_CREATE);
            return check != null ? "succeeded" : "failed";
        } catch (SecurityException se) {
            return "denied";
        } catch (Exception e) {
            return "failed";
        }
    }

    public static synchronized boolean cancel(Context context, String id) {
        if (id == null || id.trim().isEmpty()) return false;
        cancelPending(context, id.trim());
        removeReminder(context, id.trim());
        return true;
    }

    private static void cancelPending(Context context, String id) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = buildPendingIntent(context, id, "", PendingIntent.FLAG_NO_CREATE);
        if (pi != null) {
            am.cancel(pi);
            pi.cancel();
        }
    }

    public static synchronized JSONArray loadActiveArray(Context context) {
        long now = System.currentTimeMillis();
        JSONArray arr = loadAll(context);
        JSONArray kept = new JSONArray();
        boolean changed = false;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) continue;
            if (o.optLong("triggerAtMs", 0L) <= now) {
                if(!"timer".equals(o.optString("kind")))changed = true;
                else kept.put(o);
                continue;
            }
            kept.put(o);
        }
        if (changed) saveAll(context, kept);
        return kept;
    }

    public static synchronized String listRemindersJson(Context context) {
        return loadActiveArray(context).toString();
    }

    public static void restoreAll(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long now = System.currentTimeMillis();
        JSONArray arr = loadAll(context);
        JSONArray kept = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) continue;
            long t = o.optLong("triggerAtMs", 0L);
            if (t <= now + 1000L) continue;
            String id = o.optString("id", "");
            String text = o.optString("text", o.optString("label", "Reminder"));
            try {
                PendingIntent pi = buildPendingIntent(context, id, text, PendingIntent.FLAG_UPDATE_CURRENT);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi);
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi);
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, t, pi);
                }
                kept.put(o);
            } catch (Exception ignored) {}
        }
        saveAll(context, kept);
    }

    private static PendingIntent buildPendingIntent(Context context, String id, String text, int baseFlags) {
        Intent i = new Intent(context, ReminderReceiver.class);
        i.setAction(ACTION_FIRE);
        i.putExtra(EXTRA_ID, id);
        i.putExtra(EXTRA_TEXT, text);
        int flags = baseFlags;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(context, id.hashCode() & 0x7FFFFFFF, i, flags);
    }

    private static void removeReminder(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        JSONArray arr = loadAll(context);
        JSONArray kept = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) continue;
            if (!id.equals(o.optString("id", ""))) kept.put(o);
        }
        saveAll(context, kept);
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Cortana Reminders & Timers", NotificationManager.IMPORTANCE_HIGH);
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private static JSONArray loadAll(Context context) {
        try {
            return new JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_REMINDERS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private static void saveAll(Context context, JSONArray arr) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_REMINDERS, arr.toString()).apply();
    }
}
