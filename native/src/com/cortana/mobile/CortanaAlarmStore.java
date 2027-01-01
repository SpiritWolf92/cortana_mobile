package com.cortana.mobile;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** One native scheduler; persisted alarms retain their ids, recurrence and settings. */
public class CortanaAlarmStore {
    public static final String PREFS="cortana_native_alarms";
    public static final String KEY_TIME_FORMAT_24H="time_format_24h";
    private static final String KEY_ALARMS="alarms_json";
    private static final String KEY_RINGING_ID="ringing_alarm_id";
    private static final String KEY_RINGING_LABEL="ringing_alarm_label";
    public static final String EXTRA_ALARM_ID="cortana_alarm_id";
    public static final String EXTRA_ALARM_LABEL="cortana_alarm_label";
    public static final String EXTRA_TRIGGER="cortana_alarm_trigger";

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS,Context.MODE_PRIVATE); }
    public static boolean is24HourDisplay(Context c) {
        return c.getSharedPreferences(WidgetBridge.PREFS_NAME, Context.MODE_PRIVATE).getBoolean(KEY_TIME_FORMAT_24H, true);
    }
    public static void set24HourDisplay(Context c, boolean is24h) {
        c.getSharedPreferences(WidgetBridge.PREFS_NAME, Context.MODE_PRIVATE).edit().putBoolean(KEY_TIME_FORMAT_24H, is24h).apply();
    }
    public static String formatDisplayTime(Context c, int hour, int minute) {
        return OfflineCommandParser.formatClock(hour, minute, is24HourDisplay(c));
    }
    private static AlarmManager manager(Context c) { return (AlarmManager)c.getSystemService(Context.ALARM_SERVICE); }
    public static boolean canScheduleExact(Context c) {
        AlarmManager m=manager(c);
        return m!=null && (Build.VERSION.SDK_INT<Build.VERSION_CODES.S || m.canScheduleExactAlarms());
    }
    public static boolean canScheduleTimer(Context c) {
        return canScheduleExact(c) && (Build.VERSION.SDK_INT < 33 ||
            androidx.core.content.ContextCompat.checkSelfPermission(c, android.Manifest.permission.POST_NOTIFICATIONS)==android.content.pm.PackageManager.PERMISSION_GRANTED);
    }
    private static JSONArray load(Context c) {
        try { return new JSONArray(prefs(c).getString(KEY_ALARMS,"[]")); } catch(Exception e){ return new JSONArray(); }
    }
    private static boolean save(Context c,JSONArray a){ return prefs(c).edit().putString(KEY_ALARMS,a.toString()).commit(); }
    private static int index(JSONArray a,String id){ for(int i=0;i<a.length();i++){ JSONObject o=a.optJSONObject(i); if(o!=null && id.equals(o.optString("id")))return i;}return -1; }
    private static JSONObject find(Context c,String id){ JSONArray a=load(c);int i=index(a,id);return i<0?null:a.optJSONObject(i); }
    public static synchronized JSONObject settings(Context c,String id){ JSONObject o=find(c,id);return o==null?new JSONObject():o; }
    private static String newId(){return UUID.randomUUID().toString().replace("-","").substring(0,16);}
    private static long next(JSONObject o,long after){
        int[] times=new int[7]; JSONArray a=o.optJSONArray("dayMinutes");
        for(int i=0;i<7;i++)times[i]=a==null?-1:a.optInt(i,-1);
        return AlarmSchedule.next(after,TimeZone.getDefault(),o.optInt("hour",-1),o.optInt("minute",-1),
            o.optInt("repeatMask",0),times,o.optLong("skipAtMs",0));
    }
    private static long nextWithDayOffset(int hour, int minute, int dayOffset) {
        Calendar cal = Calendar.getInstance(TimeZone.getDefault());
        cal.add(Calendar.DAY_OF_YEAR, Math.max(0, dayOffset));
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        long t = cal.getTimeInMillis();
        if (t <= System.currentTimeMillis() + 1000L && dayOffset <= 0) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
            t = cal.getTimeInMillis();
        }
        return t;
    }
    private static void cancelPending(Context c,String id){
        AlarmManager m=manager(c);if(m==null)return;
        PendingIntent p=pending(c,id,"",0,PendingIntent.FLAG_NO_CREATE);
        if(p!=null){m.cancel(p);p.cancel();}
    }
    private static boolean schedule(Context c,JSONObject o){
        if(!canScheduleExact(c))return false;
        try {
            String id=o.getString("id");long t=o.getLong("triggerAtMs");
            if(t<=System.currentTimeMillis())return false;
            PendingIntent fire=pending(c,id,o.optString("label","Cortana Alarm"),t,PendingIntent.FLAG_UPDATE_CURRENT);
            Intent show=new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent ui=PendingIntent.getActivity(c,id.hashCode()&0x7fffffff,show,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            manager(c).setAlarmClock(new AlarmManager.AlarmClockInfo(t,ui),fire);
            return pending(c,id,"",0,PendingIntent.FLAG_NO_CREATE)!=null;
        }catch(Exception e){return false;}
    }
    private static PendingIntent pending(Context c,String id,String label,long time,int flags){
        Intent i=new Intent(c,AlarmReceiver.class).setAction("com.cortana.mobile.ACTION_ALARM_FIRE");
        // Keep the v0.3.2 PendingIntent identity for existing alarms.
        i.putExtra(EXTRA_ALARM_ID,id);i.putExtra(EXTRA_ALARM_LABEL,label);i.putExtra(EXTRA_TRIGGER,time);
        return PendingIntent.getBroadcast(c,id.hashCode()&0x7fffffff,i,flags|PendingIntent.FLAG_IMMUTABLE);
    }
    private static String replace(Context c,JSONArray a,int idx,JSONObject o){
        JSONObject old=idx<0?null:a.optJSONObject(idx);String id=o.optString("id");
        try {
            boolean on=o.optBoolean("enabled");
            if(on && !(o.optString("kind").equals("timer")?canScheduleTimer(c):canScheduleExact(c)))return "denied";
            if(on && !schedule(c,o)){if(old!=null&&old.optBoolean("enabled"))schedule(c,old);return "failed";}
            if(!on)cancelPending(c,id);
            if(idx<0)a.put(o);else a.put(idx,o);
            if(save(c,a))return "succeeded";
            cancelPending(c,id);
            if(old!=null && old.optBoolean("enabled"))schedule(c,old);
        }catch(Exception ex){}
        return "failed";
    }
    public static synchronized String scheduleTimer(Context c,String existingId,int seconds,String label){
        if(seconds<1||seconds>86400)return "failed";
        if(!canScheduleTimer(c))return "denied";
        try{
            JSONArray alarms=load(c);String id=existingId==null?"":existingId.trim();
            int idx=id.isEmpty()?-1:index(alarms,id);
            if(idx>=0 && !"timer".equals(alarms.getJSONObject(idx).optString("kind")))return "failed";
            if(!id.isEmpty()&&idx<0&&!ReminderReceiver.isLegacyTimer(c,id))return "failed";
            if(id.isEmpty())id=newId();
            String clean=label==null?"":label.trim();
            if(clean.isEmpty())clean="Timer";
            if(clean.length()>80)clean=clean.substring(0,80);
            long trigger=System.currentTimeMillis()+seconds*1000L;
            Calendar cal=Calendar.getInstance();cal.setTimeInMillis(trigger);
            JSONObject o=new JSONObject().put("id",id).put("kind","timer").put("durationSec",seconds)
                .put("label",clean).put("enabled",true).put("triggerAtMs",trigger).put("hour",cal.get(Calendar.HOUR_OF_DAY))
                .put("minute",cal.get(Calendar.MINUTE)).put("repeatMask",0).put("skipAtMs",0)
                .put("volume",100).put("vibrate",true).put("snoozeMinutes",5);
            String status=replace(c,alarms,idx,o);
            if("succeeded".equals(status)&&idx<0&&existingId!=null&&!existingId.trim().isEmpty())ReminderReceiver.cancel(c,id);
            return status;
        }catch(Exception e){return "failed";}
    }
    public static synchronized boolean cancelTimer(Context c,String id){
        JSONObject o=find(c,id);
        if(o==null||!"timer".equals(o.optString("kind")))return false;
        cancelAlarm(c,id);return true;
    }
    public static synchronized String duplicateAlarm(Context c,String id){
        try{
            JSONArray alarms=load(c);int idx=index(alarms,id);
            if(idx<0)return "failed";
            JSONObject original=alarms.getJSONObject(idx);
            if("timer".equals(original.optString("kind"))||original.optBoolean("isSnooze"))return "failed";
            JSONObject copy=new JSONObject(original.toString());
            copy.put("id",newId());copy.put("enabled",false);copy.put("skipAtMs",0);copy.remove("scheduleError");
            copy.put("triggerAtMs",next(copy,System.currentTimeMillis()+1000));
            return replace(c,alarms,-1,copy);
        }catch(Exception e){return "failed";}
    }
    // Explicit voice skip never toggles a skipped occurrence back on.
    public static synchronized String skipByVoice(Context c,String target){
        JSONArray a=load(c);String wanted=target==null?"":target.trim().toLowerCase(Locale.US);
        java.util.ArrayList<JSONObject> matches=new java.util.ArrayList<>();
        for(int i=0;i<a.length();i++){
            JSONObject o=a.optJSONObject(i);
            if(o==null||!o.optBoolean("enabled")||o.optInt("repeatMask")==0||o.optBoolean("isSnooze"))continue;
            String label=o.optString("label").trim().toLowerCase(Locale.US);
            String clock=String.format(Locale.US,"%02d:%02d",o.optInt("hour"),o.optInt("minute"));
            String shortClock=clock.startsWith("0")?clock.substring(1):clock;
            String clock12=OfflineCommandParser.formatClock(o.optInt("hour"),o.optInt("minute"),false).toLowerCase(Locale.US);
            if(wanted.isEmpty()||wanted.equals(label)||wanted.equals(clock)||wanted.equals(shortClock)||wanted.equals(clock12))matches.add(o);
        }
        if(matches.size()!=1)return matches.isEmpty()?"not_found":"clarify";
        JSONObject o=matches.get(0);
        if(o.optLong("skipAtMs",0)>System.currentTimeMillis())return "already_skipped";
        return skipNext(c,o.optString("id"));
    }
    public static synchronized String scheduleDailyOrNext(Context c,int h,int m,String label){
        return scheduleDailyOrNext(c, h, m, label, 0);
    }
    public static synchronized String scheduleDailyOrNext(Context c,int h,int m,String label,int dayOffset){
        try {
            JSONObject o=new JSONObject();
            o.put("hour",h);
            o.put("minute",m);
            o.put("label",label);
            o.put("enabled",true);
            if(dayOffset>0) o.put("dayOffset",dayOffset);
            return upsert(c,o.toString());
        } catch(Exception e){return "failed";}
    }
    public static synchronized String upsert(Context c,String json){
        try {
            JSONObject in=new JSONObject(json);
            String id=in.optString("id","");
            JSONArray a=load(c);int idx=id.isEmpty()?-1:index(a,id);
            if(!id.isEmpty() && idx<0)return "failed";
            if(id.isEmpty())id=newId();
            int h=in.optInt("hour",-1),m=in.optInt("minute",-1),mask=in.optInt("repeatMask",0);
            if(h<0||h>23||m<0||m>59||mask<0||mask>127)return "failed";
            int vol=in.optInt("volume",100),snooze=in.optInt("snoozeMinutes",5);
            if(vol<1||vol>100||snooze<1||snooze>60)return "failed";
            int dayOffset=in.optInt("dayOffset",0);
            String label=in.optString("label","").trim();
            if(label.length()>80)return "failed";
            if(label.isEmpty())label="Cortana Alarm " + formatDisplayTime(c, h, m);
            String tone=in.optString("toneUri","");
            String oldTone=idx<0?"":a.getJSONObject(idx).optString("toneUri","");
            String pickedTone="";
            try {JSONObject pick=new JSONObject(prefs(c).getString("tone_picker_result","{}"));if(pick.optBoolean("selected"))pickedTone=pick.optString("uri");}catch(Exception ignored){}
            if(tone.length()>1024||(!tone.isEmpty()&&(!tone.startsWith("content://")||(!tone.equals(oldTone)&&!tone.equals(pickedTone)))))return "failed";
            String title=in.optString("toneTitle","System alarm");if(title.length()>120)title=title.substring(0,120);
            JSONArray supplied=in.optJSONArray("dayMinutes"),times=new JSONArray();
            for(int d=0;d<7;d++){int t=supplied==null?-1:supplied.optInt(d,-1);if(t< -1||t>=1440)return "failed";times.put(t);}
            boolean openSpotify=in.optBoolean("openSpotify",false);
            String spotify=SpotifyLink.normalize(in.optString("spotifyUri",""));
            if(openSpotify&&!spotify.matches("spotify:(playlist|track):[A-Za-z0-9]{22}"))return "failed";
            boolean openYoutube=in.optBoolean("openYoutube",false);
            String youtube=YouTubeLink.normalize(in.optString("youtubeUri",""));
            if(openYoutube&&(youtube.isEmpty()||openSpotify))return "failed";
            JSONObject o=new JSONObject();
            o.put("openYoutube",openYoutube);o.put("youtubeUri",openYoutube?youtube:"");
            o.put("openSpotify",openSpotify);o.put("spotifyUri",openSpotify?spotify:"");
            o.put("id",id);o.put("hour",h);o.put("minute",m);o.put("repeatMask",mask);o.put("dayMinutes",times);
            o.put("label",label);o.put("enabled",in.optBoolean("enabled",true));o.put("toneUri",tone);o.put("toneTitle",title);
            o.put("volume",vol);o.put("snoozeMinutes",snooze);o.put("vibrate",in.optBoolean("vibrate",true));
            long triggerAt = (mask == 0 && dayOffset > 0)
                ? nextWithDayOffset(h, m, dayOffset)
                : next(o, System.currentTimeMillis()+1000);
            o.put("skipAtMs",0);o.put("triggerAtMs",triggerAt);
            if(o.optLong("triggerAtMs")<0)return "failed";
            return replace(c,a,idx,o);
        }catch(Exception e){return "failed";}
    }
    public static synchronized String setEnabled(Context c,String id,boolean on){
        JSONArray a=load(c);int idx=index(a,id);if(idx<0)return "failed";
        try{
            JSONObject o=new JSONObject(a.getJSONObject(idx).toString());
            if(on){
                o.put("skipAtMs",0);
                if(o.optBoolean("isSnooze"))return "failed";
                o.put("triggerAtMs",next(o,System.currentTimeMillis()+1000));
            }
            o.put("enabled",on);return replace(c,a,idx,o);
        }catch(Exception e){return "failed";}
    }
    public static synchronized String skipNext(Context c,String id){
        JSONArray a=load(c);int idx=index(a,id);if(idx<0)return "failed";
        try{
            JSONObject o=new JSONObject(a.getJSONObject(idx).toString());
            if(!o.optBoolean("enabled")||o.optInt("repeatMask",0)==0)return "failed";
            long now=System.currentTimeMillis();
            if(o.optLong("skipAtMs",0)>now) {o.put("skipAtMs",0);o.put("triggerAtMs",next(o,now+1000));}
            else {long skipped=o.optLong("triggerAtMs");if(skipped<=now)return "failed";o.put("skipAtMs",skipped);o.put("triggerAtMs",next(o,skipped));}
            return replace(c,a,idx,o);
        }catch(Exception e){return "failed";}
    }
    public static synchronized boolean snooze(Context c,String oldId,String label,int minutes){
        if(!canScheduleExact(c))return false;
        try{
            JSONObject src=settings(c,oldId),o=new JSONObject(src.toString());if("timer".equals(src.optString("kind")))return false;String id="snz_"+newId();
            long t=System.currentTimeMillis()+Math.max(1,Math.min(60,minutes))*60000L;
            Calendar cal=Calendar.getInstance();cal.setTimeInMillis(t);
            o.put("id",id);o.put("isSnooze",true);o.put("repeatMask",0);o.put("skipAtMs",0);o.put("enabled",true);
            o.put("triggerAtMs",t);o.put("hour",cal.get(Calendar.HOUR_OF_DAY));o.put("minute",cal.get(Calendar.MINUTE));
            o.put("label",label==null?"Cortana Snooze":label);
            return "succeeded".equals(replace(c,load(c),-1,o));
        }catch(Exception e){return false;}
    }
    public static synchronized void cancelAlarm(Context c,String id){
        if(id==null||id.isEmpty())return;
        JSONArray a=load(c);int idx=index(a,id);if(idx<0)return;
        cancelPending(c,id);a.remove(idx);save(c,a);
    }
    // Claim exactly the currently scheduled firing, then advance a recurrence before ringing.
    public static synchronized boolean markAlarmFired(Context c,String id,long expected){
        JSONArray a=load(c);int idx=index(a,id);if(idx<0)return false;
        try{
            JSONObject o=a.getJSONObject(idx);long t=o.optLong("triggerAtMs",0);
            if(!o.optBoolean("enabled")||t<=0||(expected!=0&&expected!=t)||System.currentTimeMillis()+1200<t)return false;
            if(o.optInt("repeatMask",0)>0){
                o.put("skipAtMs",0);o.put("triggerAtMs",next(o,Math.max(System.currentTimeMillis(),t)+1000));
                if(!schedule(c,o)){o.put("enabled",false);o.put("scheduleError","Unable to schedule next occurrence");}
            }else o.put("enabled",false);
            return save(c,a);
        }catch(Exception e){return false;}
    }
    public static synchronized void restoreAll(Context c){
        if(!canScheduleExact(c))return;
        JSONArray a=load(c);long now=System.currentTimeMillis();
        for(int i=0;i<a.length();i++){
            JSONObject o=a.optJSONObject(i);if(o==null||!o.optBoolean("enabled"))continue;
            try{
                if(o.optInt("repeatMask",0)>0)o.put("triggerAtMs",next(o,now+1000));
                else if(o.optLong("triggerAtMs",0)<=now+1000){
                    if("timer".equals(o.optString("kind")))o.put("triggerAtMs",now+1500);
                    else{o.put("enabled",false);continue;}
                }
                if(!schedule(c,o)){o.put("enabled",false);o.put("scheduleError","Failed to restore alarm");}
            }catch(Exception ignored){}
        }
        save(c,a);
    }
    public static void setRingingState(Context c,String id,String label){prefs(c).edit().putString(KEY_RINGING_ID,id==null?"":id).putString(KEY_RINGING_LABEL,label==null?"":label).apply();}
    public static String getRingingAlarmId(Context c){return prefs(c).getString(KEY_RINGING_ID,"");}
    public static String getRingingAlarmLabel(Context c){return prefs(c).getString(KEY_RINGING_LABEL,"");}
    public static synchronized String listAlarmsJson(Context c){
        JSONObject r=new JSONObject();
        try{
            r.put("alarms",load(c));
            r.put("reminders",ReminderReceiver.loadActiveArray(c));
            r.put("ringingId",getRingingAlarmId(c));
            r.put("ringingLabel",getRingingAlarmLabel(c));
            r.put("exactAllowed",canScheduleExact(c));
            r.put("timeFormat24h",is24HourDisplay(c));
        }catch(Exception ignored){}
        return r.toString();
    }
}
