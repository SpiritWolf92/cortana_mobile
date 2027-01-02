package com.cortana.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.util.TypedValue;
import android.os.SystemClock;
import android.widget.RemoteViews;
import android.view.View;
import java.net.HttpURLConnection;
import java.net.URL;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONObject;

/** Opt-in, read-only, text-only status. No service, microphone, keyguard or screen controls. */
public final class CoreStatusWidget extends AppWidgetProvider {
    static final String KEY_ENABLED="core_status_widget_enabled";
    static final String KEY_PAUSED="core_status_widget_paused";
    private static final String KEY_STATE="core_status_widget_state";
    private static final String KEY_CHECKED="core_status_widget_checked";
    private static final String REFRESH="com.cortana.mobile.CORE_STATUS_WIDGET_REFRESH";
    private static long revision;
    private static boolean checking;
    private static long lastAttempt;
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(WidgetBridge.PREFS_NAME,Context.MODE_PRIVATE); }
    private static int[] ids(Context c) {return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c,CoreStatusWidget.class));}
    static synchronized void enabled(Context c,boolean on) {
        revision++;
        prefs(c).edit().putBoolean(KEY_ENABLED,on).remove(KEY_STATE).remove(KEY_CHECKED).apply();
        render(c);
    }
    static synchronized void pause(Context c, boolean paused) {
        if(prefs(c).getBoolean(KEY_PAUSED,false)==paused)return;
        revision++;
        prefs(c).edit().putBoolean(KEY_PAUSED,paused).remove(KEY_STATE).remove(KEY_CHECKED).apply();
        render(c);
    }
    static synchronized void pairingChanged(Context c) {
        revision++;
        prefs(c).edit().remove(KEY_STATE).remove(KEY_CHECKED).apply();
        render(c);
    }
    static synchronized void snapshot(Context c,String state) {
        SharedPreferences p=prefs(c);
        if(!p.getBoolean(KEY_ENABLED,false)||p.getBoolean(KEY_PAUSED,false)||!CoreStatusWidgetPolicy.allowed(state))return;
        revision++;
        p.edit().putString(KEY_STATE,state).putLong(KEY_CHECKED,System.currentTimeMillis()).apply();
        render(c);
    }
    private static synchronized void render(Context c) {
        int[] widgetIds=ids(c);
        if(widgetIds.length==0)return;
        SharedPreferences p=prefs(c);
        boolean enabled=p.getBoolean(KEY_ENABLED,false);
        String state=p.getString(KEY_STATE,"UNKNOWN");
        long checked=p.getLong(KEY_CHECKED,0);
        String title=TerminalWidgetPolicy.coreLabel(state);
        String local=TerminalWidgetPolicy.localLabel(p.getBoolean(WidgetBridge.KEY_LOCAL_FAST_PATH,true),OfflineSttEngine.peekWarmStatus(),c.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED,p.getBoolean(WidgetBridge.KEY_MUTED,false));
        String detail=checked>0?("INITIALIZING".equals(state)?"WARMING · ":"NOT READY".equals(state)?"NOT READY · ":"CORE CHECK · ")+new SimpleDateFormat("yyyy-MM-dd HH:mm",Locale.US).format(new Date(checked)):"TAP TO CHECK CORE";
        if(!enabled){title="";detail="";}
        else if(p.getBoolean(KEY_PAUSED,false)){title="CORE: OFFLINE";detail="OFFLINE MODE";}
        else if(p.getString(WidgetBridge.KEY_URL,"").isEmpty()||p.getString(WidgetBridge.KEY_TOKEN,"").isEmpty()){title="CORE: NOT LINKED";detail="";}
        RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.cortana_core_status_widget);
        v.setTextViewText(R.id.terminal_widget_local,"LOCAL: READY".equals(local)?local+" · AS OF "+new SimpleDateFormat("HHmm",Locale.US).format(new Date()):local);
        v.setTextColor(R.id.terminal_widget_local,"LOCAL: READY".equals(local)?0xff69f0d5:0xff9ac0d0);
        v.setTextViewText(R.id.core_status_label,title);
        v.setTextColor(R.id.core_status_label,CoreStatusWidgetPolicy.color(title.equals(TerminalWidgetPolicy.coreLabel(state))?state:"UNKNOWN"));
        v.setTextViewText(R.id.core_status_checked,detail);
        v.setViewVisibility(R.id.core_status_checked,detail.isEmpty()?View.GONE:View.VISIBLE);
        v.setViewVisibility(R.id.core_status_root,enabled?View.VISIBLE:View.INVISIBLE);
        Intent i=new Intent(c,CoreStatusWidget.class).setAction(REFRESH);
        v.setOnClickPendingIntent(R.id.core_status_root,PendingIntent.getBroadcast(c,0,i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT));
        AppWidgetManager m=AppWidgetManager.getInstance(c);
        for(int id:widgetIds){
            Bundle options=m.getAppWidgetOptions(id);
            float scale=TerminalWidgetPolicy.scale(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT),c.getResources().getConfiguration().fontScale);
            v.setTextViewTextSize(R.id.terminal_widget_clock,TypedValue.COMPLEX_UNIT_SP,48*scale);
            v.setTextViewTextSize(R.id.terminal_widget_date,TypedValue.COMPLEX_UNIT_SP,12*scale);
            v.setTextViewTextSize(R.id.terminal_widget_local,TypedValue.COMPLEX_UNIT_SP,11*scale);
            v.setTextViewTextSize(R.id.core_status_label,TypedValue.COMPLEX_UNIT_SP,11*scale);
            v.setTextViewTextSize(R.id.core_status_checked,TypedValue.COMPLEX_UNIT_SP,8*scale);
            m.updateAppWidget(id,v);
        }
    }
    static void refreshLocalState(Context c) { if(prefs(c).getBoolean(KEY_ENABLED,false))render(c); }
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle options){render(c);}
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] widgetIds){render(c);}
    @Override public void onReceive(Context c,Intent i) {
        super.onReceive(c,i);
        if(REFRESH.equals(i.getAction())) { render(c); refresh(c); }
        else if(AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(i.getAction()))refresh(c);
    }
    private void refresh(Context c) {
        final Context app=c.getApplicationContext();
        final String url,token;
        final long startedRevision;
        synchronized(CoreStatusWidget.class) {
            SharedPreferences p=prefs(app);
            url=p.getString(WidgetBridge.KEY_URL,"");token=p.getString(WidgetBridge.KEY_TOKEN,"");
            long now=SystemClock.elapsedRealtime();
            if(!p.getBoolean(KEY_ENABLED,false)||p.getBoolean(KEY_PAUSED,false)||url.isEmpty()||token.isEmpty()||ids(app).length==0||checking||(lastAttempt>0&&now-lastAttempt<10000))return;
            checking=true;lastAttempt=now;startedRevision=revision;
        }
        final PendingResult result=goAsync();
        new Thread(()->{
            String status=probe(url,token);
            try{
                synchronized(CoreStatusWidget.class){
                    SharedPreferences p=prefs(app);
                    if(revision==startedRevision&&p.getBoolean(KEY_ENABLED,false)&&!p.getBoolean(KEY_PAUSED,false)&&url.equals(p.getString(WidgetBridge.KEY_URL,""))&&token.equals(p.getString(WidgetBridge.KEY_TOKEN,"")))snapshot(app,status);
                }
            }finally{synchronized(CoreStatusWidget.class){checking=false;}result.finish();}
        },"CortanaStatusCheck").start();
    }
    private static String probe(String base,String token) {
        HttpURLConnection conn=null;
        try {
            URL u=new URL(DeviceProtocolClient.normalizeBase(base)+"/api/status");
            if(!"http".equals(u.getProtocol())&&!"https".equals(u.getProtocol()))return "UNKNOWN";
            conn=(HttpURLConnection)u.openConnection();
            conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(2000);conn.setReadTimeout(1500);
            conn.setRequestProperty("Authorization","Bearer "+token);
            int code=conn.getResponseCode();
            if(code!=200)return CoreStatusWidgetPolicy.classify(code,null);
            long deadline=SystemClock.elapsedRealtime()+2000;
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            try(InputStream in=conn.getInputStream()){
                byte[] b=new byte[512];int n;
                while((n=in.read(b))!=-1){
                    if(out.size()+n>8192||SystemClock.elapsedRealtime()>deadline)return "UNKNOWN";
                    out.write(b,0,n);
                }
            }
            JSONObject data=new JSONObject(out.toString("UTF-8"));
            return CoreStatusWidgetPolicy.classify(code,data.opt("ready"),data.opt("state"));
        }catch(IOException ex){return "OFFLINE";}catch(Exception ex){return "UNKNOWN";}
        finally{if(conn!=null)conn.disconnect();}
    }
}
