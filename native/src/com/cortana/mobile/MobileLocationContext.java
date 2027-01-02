package com.cortana.mobile;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** City/state only. Never persist or transmit raw coordinates to Core. No background location permission. */
public final class MobileLocationContext {
    private MobileLocationContext() {}
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();
    private static final Object CONSENT_LOCK = new Object();
    private static final String KEY_SCOPES = "location_published_sessions";
    private static final String KEY_STATUS = "location_delivery_status";
    private static final String KEY_MODE = "location_mode", KEY_CITY="location_manual_city", KEY_REGION="location_manual_region";
    private static final String KEY_RESET_SCOPES="location_reset_scopes";
    public static boolean manual(Context c) {
        return "manual".equals(config(c).getString(KEY_MODE, "com.cortana.show".equals(c.getPackageName())?"manual":"auto"));
    }
    public static String mode(Context c){return manual(c)?"manual":"auto";}
    public static String city(Context c){return config(c).getString(KEY_CITY,"");}
    public static String region(Context c){return config(c).getString(KEY_REGION,"");}
    public static boolean setMode(Context c,String mode,String city,String region){
        if(!"manual".equals(mode)&&!"auto".equals(mode))return false;
        String town=city==null?"":city.trim();
        String state=region==null?"":region.trim().toUpperCase(Locale.US);
        if("manual".equals(mode)&&(town.isEmpty()||town.length()>100||town.chars().anyMatch(Character::isISOControl)||!state.matches("AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY")))return false;
        SharedPreferences p=config(c);
        synchronized(CONSENT_LOCK){
            p.edit().putString(KEY_MODE,mode).putString(KEY_CITY,town).putString(KEY_REGION,state).putBoolean(KEY_RESET_SCOPES,true).apply();
        }
        refresh(c,true); return true;
    }
    private static String isoNow(){
        java.text.SimpleDateFormat f=new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'",Locale.US);
        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));return f.format(new java.util.Date());
    }
    private static long lastStarted = -60000L;
    private static boolean running;
    public static boolean permitted(Context c) {
        return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }
    private static SharedPreferences config(Context c) { return c.getSharedPreferences(WidgetBridge.PREFS_NAME, Context.MODE_PRIVATE); }
    private static void status(SharedPreferences p, String s) { p.edit().putString(KEY_STATUS,s).apply(); }
    public static String getStatus(Context c) { return config(c).getString(KEY_STATUS,"Off"); }
    public static void setConsent(Context c, boolean on) {
        SharedPreferences p = config(c);
        // Disable immediately, including while geocoding. Serialize the final send against consent change.
        synchronized(CONSENT_LOCK) { p.edit().putBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,on).apply(); }
        status(p, on ? "Waiting for location permission / fix" : "Off · clearing shared context");
        refresh(c,true);
    }
    public static synchronized void refresh(Context context, boolean force) {
        Context c = context.getApplicationContext(); SharedPreferences p = config(c);
        if (!p.getBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,false) && p.getStringSet(KEY_SCOPES,Collections.emptySet()).isEmpty()) return;
        long now=android.os.SystemClock.elapsedRealtime();
        if (!force && (running || now-lastStarted<60000L)) return;
        lastStarted=now;
        running=true;
        WORKER.execute(() -> { try { publish(c); } finally { synchronized(MobileLocationContext.class){running=false;} } });
    }
    private static boolean samePair(SharedPreferences p,String base,String token) {
        return base.equals(p.getString(WidgetBridge.KEY_URL,"")) && token.equals(p.getString(WidgetBridge.KEY_TOKEN,""));
    }
    private static void publish(Context c) {
        SharedPreferences p=config(c); String base=p.getString(WidgetBridge.KEY_URL,""), token=p.getString(WidgetBridge.KEY_TOKEN,"");
        if(base.isEmpty()||token.isEmpty()){status(p,"Not paired");return;}
        DeviceProtocolClient proto=new DeviceProtocolClient(c);
        boolean isManual=manual(c);
        boolean on=p.getBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,false) && (isManual||permitted(c));
        Set<String> scopes=new HashSet<>(p.getStringSet(KEY_SCOPES,Collections.emptySet()));
        if (!on && scopes.isEmpty()){status(p,p.getBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,false)?"Permission denied":"Off");return;}
        // Location-only registration has zero granted control capabilities unless explicitly enabled.
        List<String> permissions=p.getBoolean(WidgetBridge.KEY_PHONE_ACTIONS,false)?new ActionRouter(c,proto).getCurrentlyPermittedCapabilities():new ArrayList<>();
        if(!proto.ensureRegistered(base,token,permissions)){status(p,"Core registration unavailable");return;}
        String sid=proto.fetchActiveSession(base,token);
        if(!samePair(p,base,token))return;
        boolean resetting=p.getBoolean(KEY_RESET_SCOPES,false);
        if(!on||resetting){
            if(!sid.isEmpty())scopes.add(sid);
            for(String old:new HashSet<>(scopes)){
                if(!samePair(p,base,token))return;
                int code=proto.sendLocationContext(base,token,old,false,null,null,null);
                if(code==204||code==200||code==404)scopes.remove(old);
            }
            p.edit().putStringSet(KEY_SCOPES,scopes).apply();
            if(!scopes.isEmpty()||!on){status(p,scopes.isEmpty()?"Off":"Off - clear pending");return;}
            p.edit().putBoolean(KEY_RESET_SCOPES,false).apply();
        }
        if(sid.isEmpty()){status(p,"No active conversation");return;}
        if(!proto.isLocationAllowedByServer()){status(p,"Core denied location context");return;}
        if(isManual){
            String town=city(c), state=region(c);
            if(town.isEmpty()||!state.matches("[A-Z]{2}")){status(p,"Set manual city/state");return;}
            if(!p.getBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,false)||!manual(c)||!samePair(p,base,token))return;
            scopes.add(sid);p.edit().putStringSet(KEY_SCOPES,scopes).apply();
            int code=proto.sendLocationContext(base,token,sid,true,town,state,isoNow(),"manual");
            if(p.getBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,false)&&manual(c))status(p,(code==200||code==204)?"Manual city/state shared":"Manual context not accepted ("+code+")");
            return;
        }
        Location loc=freshLocation(c);
        String city=null, region=null, observed=null;
        if(loc!=null && Geocoder.isPresent()){
            try {
                List<Address> found=new Geocoder(c,Locale.US).getFromLocation(loc.getLatitude(),loc.getLongitude(),1);
                if(found!=null&&!found.isEmpty()){
                    Address a=found.get(0);
                    if("US".equalsIgnoreCase(a.getCountryCode())){
                        city=a.getLocality(); region=usState(a.getAdminArea());
                        java.text.SimpleDateFormat f=new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'",Locale.US);
                        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC")); observed=f.format(new java.util.Date(loc.getTime()));
                    }
                }
            }catch(Exception ignored){}
        }
        if(!samePair(p,base,token))return;
        // No stale location refresh and no opt-in following user revocation.
        if(!p.getBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,false)||manual(c)||!permitted(c)||!samePair(p,base,token))return;
        if(city==null||city.trim().isEmpty()||region==null||!fresh(loc)){status(p,"No fresh city/state fix");return;}
        // Record the scope before sending. If opt-out races the request, the serialized clear follows it.
        scopes.add(sid);p.edit().putStringSet(KEY_SCOPES,scopes).apply();
        if(!p.getBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,false))return;
        int code=proto.sendLocationContext(base,token,sid,true,city,region,observed);
        if(!p.getBoolean(WidgetBridge.KEY_LOCATION_OPT_IN,false))return;
        if(code==200||code==204)status(p,"City/state shared with active chat");
        else status(p,"Context not accepted ("+code+")");
    }
    private static boolean fresh(Location l){
        if(l==null)return false;long age=System.currentTimeMillis()-l.getTime();
        return age>=-DeviceProtocolClient.LOCATION_MAX_FUTURE_MS&&age<=DeviceProtocolClient.LOCATION_MAX_AGE_MS;
    }
    private static Location freshLocation(Context c){
        if(!permitted(c))return null;
        LocationManager lm=(LocationManager)c.getSystemService(Context.LOCATION_SERVICE); if(lm==null)return null;
        Location best=null;
        try{
            for(String provider:lm.getProviders(true)){
                Location l=lm.getLastKnownLocation(provider);if(fresh(l)&&(best==null||l.getTime()>best.getTime()))best=l;
            }
            if(best==null&&Build.VERSION.SDK_INT>=30&&lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)){
                AtomicReference<Location> result=new AtomicReference<>();CountDownLatch latch=new CountDownLatch(1);CancellationSignal cancel=new CancellationSignal();
                lm.getCurrentLocation(LocationManager.NETWORK_PROVIDER,cancel,Runnable::run,l->{result.set(l);latch.countDown();});
                try{latch.await(4,TimeUnit.SECONDS);}finally{cancel.cancel();}
                best=result.get();
            }
        }catch(Exception ignored){}
        return fresh(best)?best:null;
    }
    static String usState(String value){
        if(value==null)return null;
        String[] names={"Alabama","Alaska","Arizona","Arkansas","California","Colorado","Connecticut","Delaware","District of Columbia","Florida","Georgia","Hawaii","Idaho","Illinois","Indiana","Iowa","Kansas","Kentucky","Louisiana","Maine","Maryland","Massachusetts","Michigan","Minnesota","Mississippi","Missouri","Montana","Nebraska","Nevada","New Hampshire","New Jersey","New Mexico","New York","North Carolina","North Dakota","Ohio","Oklahoma","Oregon","Pennsylvania","Rhode Island","South Carolina","South Dakota","Tennessee","Texas","Utah","Vermont","Virginia","Washington","West Virginia","Wisconsin","Wyoming"};
        String[] codes="AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");
        for(int i=0;i<codes.length;i++)if(value.trim().equalsIgnoreCase(codes[i])||value.trim().equalsIgnoreCase(names[i]))return codes[i];
        return null;
    }
}
