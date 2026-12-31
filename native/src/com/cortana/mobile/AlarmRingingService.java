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
    public static final String ACTION_SPOTIFY_STATE="com.cortana.mobile.ACTION_SPOTIFY_STATE";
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
        if(ACTION_SPOTIFY_STATE.equals(action)){
            if(validAction(intent)){if(intent.getBooleanExtra("verified",false)){if(player!=null){try{player.release();}catch(Exception ignored){}player=null;}}else if(player==null)startRinging();}
            return START_NOT_STICKY;
        }
        if (ACTION_DISMISS.equals(action)) {
            if (!validAction(intent)) return START_NOT_STICKY;
            stopAlarmAndSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_SNOOZE.equals(action)) {
            if (!validAction(intent)) return START_NOT_STICKY;
            int minutes = CortanaAlarmStore.settings(this, currentId).optInt("snoozeMinutes", 5);
            if (CortanaAlarmStore.snooze(this, currentId, currentLabel, minutes)) stopAlarmAndSelf();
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
        // The independent system tone remains the authority; deep-linking does not prove playback.
        // Spotify needs an authorized App Remote session to start actual playback.
        // A deep link only opens content, and background launches may be blocked.
        // Keep local alarm independent; the alarm activity offers an explicit Open Spotify action.
        return START_NOT_STICKY;
    }

    private boolean validAction(Intent i) {
        String id=i.getStringExtra(CortanaAlarmStore.EXTRA_ALARM_ID);
        return !currentId.isEmpty() && (id==null || currentId.equals(id));
    }

    private Intent spotifyIntent() {
        org.json.JSONObject cfg = CortanaAlarmStore.settings(this,currentId);
        String uri=SpotifyLink.normalize(cfg.optString("spotifyUri",""));
        if (!cfg.optBoolean("openSpotify",false) || !uri.matches("spotify:(playlist|track):[A-Za-z0-9]{22}")) return null;
        return new Intent(Intent.ACTION_VIEW,Uri.parse(uri)).setPackage("com.spotify.music").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private boolean networkValidated() {
        try {
            android.net.ConnectivityManager cm=(android.net.ConnectivityManager)getSystemService(Context.CONNECTIVITY_SERVICE);
            if(cm==null)return false;
            android.net.NetworkCapabilities caps=cm.getNetworkCapabilities(cm.getActiveNetwork());
            return caps!=null&&caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        }catch(Exception e){return false;}
    }

    private void startRinging() {
        stopMedia();
        org.json.JSONObject config = CortanaAlarmStore.settings(this, currentId);
        Uri fallback = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (fallback == null) fallback = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        String tone = config.optString("toneUri", "");
        Uri chosen = tone.isEmpty() ? fallback : Uri.parse(tone);
        float volume = Math.max(0.01f, Math.min(1f, config.optInt("volume", 100) / 100f));
        if (!playTone(chosen, volume) && !tone.isEmpty()) playTone(fallback, volume);

        try {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (config.optBoolean("vibrate", true) && vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = {0, 600, 400};
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                } else {
                    vibrator.vibrate(pattern, 0);
                }
            }
        } catch (Exception ignored) {}
    }

    private boolean playTone(Uri uri, float volume) {
        if (uri == null) return false;
        try {
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            player.setDataSource(this, uri); player.setLooping(true); player.setVolume(volume, volume);
            player.prepare(); player.start(); return true;
        } catch (Exception e) {
            if (player != null) { try { player.release(); } catch (Exception ignored) {} player=null; }
            return false;
        }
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

        Intent openIntent = new Intent(this, AlarmActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 1, openIntent, flags);

        Intent dismissIntent = new Intent(this, AlarmRingingService.class);
        dismissIntent.setAction(ACTION_DISMISS);dismissIntent.putExtra(CortanaAlarmStore.EXTRA_ALARM_ID,currentId);
        PendingIntent dismissPi = PendingIntent.getService(this, 2, dismissIntent, flags);

        Intent snoozeIntent = new Intent(this, AlarmRingingService.class);
        snoozeIntent.setAction(ACTION_SNOOZE);snoozeIntent.putExtra(CortanaAlarmStore.EXTRA_ALARM_ID,currentId);
        PendingIntent snoozePi = PendingIntent.getService(this, 3, snoozeIntent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Cortana Alarm")
            .setContentText(label)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(true)
            .setContentIntent(openPi)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", dismissPi)
            .addAction(android.R.drawable.ic_popup_reminder, "Snooze " + CortanaAlarmStore.settings(this,currentId).optInt("snoozeMinutes",5) + "m", snoozePi);
        NotificationManager nm=getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT < 34 || (nm!=null && nm.canUseFullScreenIntent())) builder.setFullScreenIntent(openPi,true);
        Intent spotify=spotifyIntent();
        if(spotify!=null) builder.addAction(android.R.drawable.ic_media_play,"Open Spotify",PendingIntent.getActivity(this,4,spotify,flags));
        return builder.build();
    }
}
