package com.cortana.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * Receives AlarmManager.setAlarmClock broadcasts and starts AlarmRingingService.
 */
public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String id = intent.getStringExtra(CortanaAlarmStore.EXTRA_ALARM_ID);
        String label = intent.getStringExtra(CortanaAlarmStore.EXTRA_ALARM_LABEL);
        if (id == null || id.isEmpty() || !CortanaAlarmStore.markAlarmFired(context, id,
                intent.getLongExtra(CortanaAlarmStore.EXTRA_TRIGGER, 0L))) return;
        Intent svc = new Intent(context, AlarmRingingService.class);
        svc.setAction(AlarmRingingService.ACTION_START);
        svc.putExtra(CortanaAlarmStore.EXTRA_ALARM_ID, id == null ? "" : id);
        svc.putExtra(CortanaAlarmStore.EXTRA_ALARM_LABEL, label == null ? "Cortana Alarm" : label);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(svc);
            } else {
                context.startService(svc);
            }
        } catch (Exception ignored) {}
    }
}
