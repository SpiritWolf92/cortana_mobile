package com.cortana.mobile;

import android.app.Activity;
import android.content.Intent;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.*;
import android.widget.*;
import android.animation.ValueAnimator;
import android.net.Uri;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Only the native ringing alarm may open this lock-screen activity. No PC link needed. */
public final class AlarmActivity extends Activity {
    private static final int CYAN=0xff19cfff, TEXT=0xffcef5ff, BLUE=0xff061722;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private TextView time, date, label;
    private String visibleId="";
    private ValueAnimator pulse;
    private SpotifyAlarmSession spotifySession;
    private final Runnable tick=new Runnable(){ public void run(){
        String id=CortanaAlarmStore.getRingingAlarmId(AlarmActivity.this);
        if(id.isEmpty()||!visibleId.equals(id)){finish();return;}
        Date now=new Date();
        String timeFmt = CortanaAlarmStore.is24HourDisplay(AlarmActivity.this) ? "HH:mm" : "hh:mm a";
        time.setText(new SimpleDateFormat(timeFmt,Locale.US).format(now));
        date.setText(new SimpleDateFormat("EEEE, MMMM d",Locale.US).format(now).toUpperCase(Locale.US));
        handler.postDelayed(this,1000);
    }};
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=27){setShowWhenLocked(true);setTurnScreenOn(true);}
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED|WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON|WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(BLUE);getWindow().setNavigationBarColor(BLUE);
        visibleId=CortanaAlarmStore.getRingingAlarmId(this);
        if(visibleId.isEmpty()){finish();return;}
        ScrollView sv=new ScrollView(this);sv.setFillViewport(true);
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setPadding(dp(25),dp(18),dp(25),dp(18));
        root.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,new int[]{0xff03121d,0xff082839,0xff03121d}));
        sv.addView(root);setContentView(sv);
        TextView title=text("U N S C   H U B",22,TEXT);title.setBackground(glass(false));title.setPadding(dp(12),dp(15),dp(12),dp(15));root.addView(title,new LinearLayout.LayoutParams(-1,-2));
        TextView sub=text("ALARM // ACTIVE",17,CYAN);sub.setPadding(0,dp(18),0,dp(8));root.addView(sub);
        Orb orb=new Orb();root.addView(orb,new LinearLayout.LayoutParams(-1,dp(220)));
        pulse=ValueAnimator.ofFloat(.6f,1f);pulse.setDuration(950);pulse.setRepeatCount(ValueAnimator.INFINITE);pulse.setRepeatMode(ValueAnimator.REVERSE);pulse.addUpdateListener(v->{orb.glow=(Float)v.getAnimatedValue();orb.invalidate();});pulse.start();
        time=text("",58,TEXT);time.setTypeface(Typeface.create("sans-serif-light",Typeface.NORMAL));time.setSingleLine(true);root.addView(time,new LinearLayout.LayoutParams(-1,-2));
        label=text(CortanaAlarmStore.getRingingAlarmLabel(this),23,TEXT);root.addView(label);
        date=text("",13,0xff92b8cb);date.setPadding(0,dp(9),0,dp(15));root.addView(date);
        int snooze=CortanaAlarmStore.settings(this,visibleId).optInt("snoozeMinutes",5);
        Button snoozeBtn=button("SNOOZE\n"+snooze+" MIN",true);root.addView(snoozeBtn,row());snoozeBtn.setOnClickListener(v->action(AlarmRingingService.ACTION_SNOOZE));
        Button dismiss=button("DISMISS",false);root.addView(dismiss,row());dismiss.setOnClickListener(v->action(AlarmRingingService.ACTION_DISMISS));
        org.json.JSONObject cfg=CortanaAlarmStore.settings(this,visibleId);
        String spotify=SpotifyLink.normalize(cfg.optString("spotifyUri"));
        if(cfg.optBoolean("openSpotify")&&!spotify.isEmpty()){
            Button open=button("OPEN SPOTIFY",false);root.addView(open,row());open.setOnClickListener(v->{
                try {startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(spotify)).setPackage("com.spotify.music"));}
                catch(Exception ex){Toast.makeText(this,"Spotify could not open. Alarm stays active.",Toast.LENGTH_LONG).show();}
            });
            TextView spotifyStatus=text("Connecting Spotify · system tone",12,0xff92b8cb);root.addView(spotifyStatus);
            spotifySession=new SpotifyAlarmSession(this,spotify,(verified,status)->runOnUiThread(()->{
                spotifyStatus.setText(status);
                if(visibleId.equals(CortanaAlarmStore.getRingingAlarmId(this))){
                    Intent i=new Intent(this,AlarmRingingService.class).setAction(AlarmRingingService.ACTION_SPOTIFY_STATE).putExtra(CortanaAlarmStore.EXTRA_ALARM_ID,visibleId).putExtra("verified",verified);startService(i);
                }
            }));
            spotifySession.start();
        }
        TextView foot=text("LOCAL CORE • OFFLINE READY",12,CYAN);foot.setPadding(0,dp(14),0,0);root.addView(foot);
        tick.run();
    }
    private void action(String action){
        if(!visibleId.equals(CortanaAlarmStore.getRingingAlarmId(this))) {finish();return;}
        if(spotifySession!=null){spotifySession.close(true);spotifySession=null;startService(new Intent(this,AlarmRingingService.class).setAction(AlarmRingingService.ACTION_SPOTIFY_STATE).putExtra(CortanaAlarmStore.EXTRA_ALARM_ID,visibleId).putExtra("verified",false));}
        Intent i=new Intent(this,AlarmRingingService.class).setAction(action);i.putExtra(CortanaAlarmStore.EXTRA_ALARM_ID,visibleId);startService(i);
        // Poll ring state; failed snooze keeps alarm ringing and screen usable.
    }
    private int dp(int v){return (int)(v*getResources().getDisplayMetrics().density+.5f);}
    private TextView text(String s,int size,int color){TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);t.setGravity(Gravity.CENTER);t.setTypeface(Typeface.create("sans-serif",Typeface.NORMAL));return t;}
    private GradientDrawable glass(boolean bright){GradientDrawable g=new GradientDrawable(GradientDrawable.Orientation.TL_BR,new int[]{bright?0xff113e56:0xff0e2a38,0xff071b29});g.setCornerRadius(dp(10));g.setStroke(dp(1),bright?CYAN:0xff59899e);return g;}
    private Button button(String s,boolean bright){Button b=new Button(this);b.setText(s);b.setTextColor(TEXT);b.setTextSize(23);b.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));b.setBackground(glass(bright));b.setMinHeight(dp(65));b.setPadding(dp(10),dp(9),dp(10),dp(9));return b;}
    private LinearLayout.LayoutParams row(){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.topMargin=dp(10);return p;}
    @Override protected void onDestroy(){handler.removeCallbacks(tick);if(pulse!=null)pulse.cancel();if(spotifySession!=null){spotifySession.close(true);spotifySession=null;if(visibleId.equals(CortanaAlarmStore.getRingingAlarmId(this)))startService(new Intent(this,AlarmRingingService.class).setAction(AlarmRingingService.ACTION_SPOTIFY_STATE).putExtra(CortanaAlarmStore.EXTRA_ALARM_ID,visibleId).putExtra("verified",false));}super.onDestroy();}
    private final class Orb extends View {
        final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);float glow=1f;
        Orb(){super(AlarmActivity.this);setContentDescription("Pulsing cyan alarm orb");}
        @Override protected void onDraw(Canvas c){
            float x=getWidth()/2f,y=getHeight()/2f,r=Math.min(x,y)*.91f;
            p.setStyle(Paint.Style.FILL);p.setShader(new RadialGradient(x,y,r,new int[]{0xff139cbb,0xff053b53,0x0000bfff},new float[]{0,.55f,1},Shader.TileMode.CLAMP));c.drawCircle(x,y,r,p);p.setShader(null);
            p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(dp(2));p.setColor(0xff1a789a);c.drawCircle(x,y,r*.95f,p);c.drawCircle(x,y,r*.78f,p);
            p.setStrokeWidth(dp(5));p.setColor(CYAN);p.setAlpha((int)(glow*255));c.drawCircle(x,y,r*.63f,p);p.setAlpha(255);
            p.setStrokeWidth(dp(1));p.setColor(0xff45aacc);for(int i=0;i<60;i++){double a=i*Math.PI/30;float ra=r*(i%5==0?.81f:.88f),rb=r*.94f;c.drawLine(x+(float)Math.cos(a)*ra,y+(float)Math.sin(a)*ra,x+(float)Math.cos(a)*rb,y+(float)Math.sin(a)*rb,p);}
        }
    }
}
