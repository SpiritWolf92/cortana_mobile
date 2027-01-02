package com.cortana.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Durable, pairing-scoped reporting only. This queue never executes or replays actions. */
public final class DeviceCommandLog {
    private static final String PREFS="cortana_command_log_v1";
    private static final Object LOCK=new Object();
    private static final ExecutorService IO=Executors.newSingleThreadExecutor();
    private static final AtomicBoolean RUNNING=new AtomicBoolean();
    private static SharedPreferences store(Context c){ return c.getSharedPreferences(PREFS,Context.MODE_PRIVATE); }
    private static String limit(String s,int n){return s==null?"":s.substring(0,Math.min(s.length(),n));}
    private static String scope(String u,String t)throws Exception{
        byte[] hash=MessageDigest.getInstance("SHA-256").digest((u+"\n"+t).getBytes(StandardCharsets.UTF_8));
        StringBuilder b=new StringBuilder();for(byte v:hash)b.append(String.format(Locale.US,"%02x",v&255));return b.toString();
    }
    private static String[] connection(Context c){
        SharedPreferences p=c.getSharedPreferences(WidgetBridge.PREFS_NAME,Context.MODE_PRIVATE);
        return new String[]{DeviceProtocolClient.normalizeBase(p.getString(WidgetBridge.KEY_URL,"")),p.getString(WidgetBridge.KEY_TOKEN,"")};
    }
    public static void record(Context c,String text,String action,String status,String result){
        try{
            if(!action.matches("[A-Za-z0-9_.-]{1,64}")||!status.matches("succeeded|failed|denied|unsupported|timeout|cancelled|clarify|already_skipped"))return;
            String[] conn=connection(c); if(conn[0].isEmpty()||conn[1].isEmpty())return;
            String key=scope(conn[0],conn[1]);
            synchronized(LOCK){
                SharedPreferences p=store(c);JSONArray q=new JSONArray(p.getString(key,"[]"));
                if(q.length()>=1000){p.edit().putString(key+"_warning","Command log full; sync required").commit();return;}
                String id=p.getString("device_id","");
                if(id.isEmpty()){id=UUID.randomUUID().toString();p.edit().putString("device_id",id).commit();}
                SimpleDateFormat d=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",Locale.US);d.setTimeZone(TimeZone.getTimeZone("UTC"));
                JSONObject e=new JSONObject().put("id",UUID.randomUUID().toString()).put("deviceId",id)
                    .put("deviceName",limit(c.getPackageName().endsWith(".show")?"Cortana Show":Build.MODEL,80))
                    .put("occurredAt",d.format(new Date())).put("text",limit(text,500)).put("action",action)
                    .put("status",status).put("result",limit(result,500));
                q.put(e);if(!p.edit().putString(key,q.toString()).commit())p.edit().putString(key+"_warning","Could not persist command log").apply();
            }
            flushAsync(c);
        }catch(Exception ignored){}
    }
    public static String pending(Context c){
        try{String[] conn=connection(c);String key=scope(conn[0],conn[1]);synchronized(LOCK){
            SharedPreferences p=store(c);return new JSONArray(p.getString(key,"[]")).length()+" pending "+p.getString(key+"_warning","");
        }}catch(Exception e){return "Command log unavailable";}
    }
    public static void flushAsync(Context context){
        if(!RUNNING.compareAndSet(false,true))return;
        Context c=context.getApplicationContext();
        IO.execute(()->{try{flush(c);}catch(Exception ignored){}finally{RUNNING.set(false);}});
    }
    private static void flush(Context c)throws Exception{
        String[] conn=connection(c);if(conn[0].isEmpty()||conn[1].isEmpty())return;
        String key=scope(conn[0],conn[1]);
        for(int page=0;page<10;page++){
            JSONArray batch=new JSONArray();
            synchronized(LOCK){JSONArray q=new JSONArray(store(c).getString(key,"[]"));for(int i=0;i<Math.min(20,q.length());i++)batch.put(q.getJSONObject(i));}
            if(batch.length()==0)return;
            String[] latest=connection(c);if(!conn[0].equals(latest[0])||!conn[1].equals(latest[1]))return;
            HttpURLConnection http=(HttpURLConnection)new URL(conn[0]+"/api/device-commands").openConnection();
            try{
                http.setInstanceFollowRedirects(false);http.setConnectTimeout(10000);http.setReadTimeout(10000);
                http.setRequestMethod("POST");http.setDoOutput(true);http.setRequestProperty("Authorization","Bearer "+conn[1]);http.setRequestProperty("Content-Type","application/json");
                byte[] bytes=new JSONObject().put("v",1).put("events",batch).toString().getBytes(StandardCharsets.UTF_8);
                http.setFixedLengthStreamingMode(bytes.length);try(java.io.OutputStream out=http.getOutputStream()){out.write(bytes);}
                if(http.getResponseCode()!=200)return;
                java.io.ByteArrayOutputStream data=new java.io.ByteArrayOutputStream();
                try(java.io.InputStream in=http.getInputStream()){byte[] b=new byte[512];int n;while((n=in.read(b))!=-1){if(data.size()+n>4096)return;data.write(b,0,n);}}
                JSONObject receipt=new JSONObject(data.toString("UTF-8"));if(receipt.optInt("accepted",-1)!=batch.length())return;
                synchronized(LOCK){
                    SharedPreferences p=store(c);JSONArray q=new JSONArray(p.getString(key,"[]")),remaining=new JSONArray();
                    java.util.HashSet<String> acknowledged=new java.util.HashSet<>();
                    for(int i=0;i<batch.length();i++)acknowledged.add(batch.getJSONObject(i).getString("id"));
                    for(int i=0;i<q.length();i++)if(!acknowledged.contains(q.getJSONObject(i).getString("id")))remaining.put(q.getJSONObject(i));
                    if(!p.edit().putString(key,remaining.toString()).remove(key+"_warning").commit())return;
                }
            }finally{http.disconnect();}
        }
    }
}
