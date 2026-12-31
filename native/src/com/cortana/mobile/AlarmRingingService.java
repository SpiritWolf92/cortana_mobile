package com.cortana.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.core.app.NotificationCompat;

/**
 * Foreground service that rings native Cortana alarms with notification and in-app
 * Dismiss/Stop and Snooze controls.
 */
public class AlarmRingingService extends Service {
    public static final String ACTION_START = "com.cortana.mobile.ACTION_ALARM_START";
    public static final String ACTION_DISMISS = "com.cortana.mobile.ACTION_ALARM_DISMISS";
    public static final String ACTION_SNOOZE = "com.cortana.mobile.ACTION_ALARM_SNOOZE";
    private static final String CHANNEL_ID = "cortana_alarm_ring";
    private static final int NOTIF_ID = 2099;

    private MediaPlayer player;
    private Vibrator vibrator;
    private String currentId = "";
    private String currentLabel = "Cortana Alarm";

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : "";
        if (ACTION_DISMISS.equals(action)) {
            stopAlarmAndSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_SNOOZE.equals(action)) {
            CortanaAlarmStore.snooze(this, currentId, currentLabel, 5);
            stopAlarmAndSelf();
            return START_NOT_STICKY;
        }
        currentId = intent != null && intent.getStringExtra(CortanaAlarmStore.EXTRA_ALARM_ID) != null
            ? intent.getStringExtra(CortanaAlarmStore.EXTRA_ALARM_ID) : "";
        currentLabel = intent != null && intent.getStringExtra(CortanaAlarmStore.EXTRA_ALARM_LABEL) != null
            ? intent.getStringExtra(CortanaAlarmStore.EXTRA_ALARM_LABEL) : "Cortana Alarm";

        CortanaAlarmStore.setRingingState(this, currentId, currentLabel);
        ensureChannel();
        Notification notif = buildNotification(currentLabel);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIF_ID, notif);
            }
        } catch (Exception e) {
            try { startForeground(NOTIF_ID, notif); } catch (Exception ignored) {}
        }
        startRinging();
        return START_NOT_STICKY;
    }

    private void startRinging() {
        stopMedia();
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            player = new MediaPlayer();
            player.setDataSource(this, uri);
            player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            player.setLooping(true);
            player.prepare();
            player.start();
        } catch (Exception ignored) {}

        try {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = {0, 600, 400};
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                } else {
                    vibrator.vibrate(pattern, 0);
                }
            }
        } catch (Exception ignored) {}
    }

    private void stopMedia() {
        if (player != null) {
            try { player.stop(); } catch (Exception ignored) {}
            try { player.release(); } catch (Exception ignored) {}
            player = null;
        }
        if (vibrator != null) {
            try { vibrator.cancel(); } catch (Exception ignored) {}
            vibrator = null;
        }
    }

    private void stopAlarmAndSelf() {
        stopMedia();
        CortanaAlarmStore.setRingingState(this, "", "");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        stopMedia();
        CortanaAlarmStore.setRingingState(this, "", "");
        super.onDestroy();
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Cortana Alarms", NotificationManager.IMPORTANCE_HIGH);
            ch.setSound(null, null);
            ch.enableVibration(true);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification(String label) {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 1, openIntent, flags);

        Intent dismissIntent = new Intent(this, AlarmRingingService.class);
        dismissIntent.setAction(ACTION_DISMISS);
        PendingIntent dismissPi = PendingIntent.getService(this, 2, dismissIntent, flags);

        Intent snoozeIntent = new Intent(this, AlarmRingingService.class);
        snoozeIntent.setAction(ACTION_SNOOZE);
        PendingIntent snoozePi = PendingIntent.getService(this, 3, snoozeIntent, flags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Cortana Alarm")
            .setContentText(label)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(true)
            .setFullScreenIntent(openPi, true)
            .setContentIntent(openPi)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", dismissPi)
            .addAction(android.R.drawable.ic_popup_reminder, "Snooze 5m", snoozePi)
            .build();
    }
}
