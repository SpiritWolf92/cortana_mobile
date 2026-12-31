package com.cortana.mobile;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import com.spotify.android.appremote.api.*;
import com.spotify.protocol.types.*;
import com.spotify.protocol.client.Subscription;

/** Uses only an owner-authorized local App Remote session. No auth prompt during alarms. */
public final class SpotifyAlarmSession {
    public interface Listener {void playing(boolean verified,String status);}
    private final Context context;private final String uri;private final Listener listener;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private SpotifyAppRemote remote;private Subscription<PlayerState> stateSub;private Subscription<PlayerContext> contextSub;
    private PlayerState state;private PlayerContext playerContext;private boolean stopped=false,requested=false,verified=false;
    public SpotifyAlarmSession(Context context,String uri,Listener listener){this.context=context;this.uri=SpotifyLink.normalize(uri);this.listener=listener;}
    public void start(){
        android.content.SharedPreferences p=context.getSharedPreferences(WidgetBridge.PREFS_NAME,Context.MODE_PRIVATE);
        String id=p.getString("spotify_client_id","");
        if(uri.isEmpty()||!p.getBoolean("spotify_authorized",false)||!id.matches("[a-fA-F0-9]{32}")){listener.playing(false,"Spotify not connected · system tone");return;}
        handler.postDelayed(()->{if(!verified&&!stopped){listener.playing(false,"Spotify playback unverified · system tone");close(false);}},10000);
        try{SpotifyAppRemote.connect(context,new ConnectionParams.Builder(id).setRedirectUri(SpotifySetupActivity.REDIRECT).showAuthView(false).build(),new Connector.ConnectionListener(){
          @Override public void onConnected(SpotifyAppRemote r){
            if(stopped){SpotifyAppRemote.disconnect(r);return;}remote=r;
            stateSub=r.getPlayerApi().subscribeToPlayerState();stateSub.setEventCallback(v->{state=v;check();}).setErrorCallback(t->fail());
            contextSub=r.getPlayerApi().subscribeToPlayerContext();contextSub.setEventCallback(v->{playerContext=v;check();}).setErrorCallback(t->fail());
            r.getPlayerApi().play(uri).setResultCallback(v->{requested=true;check();}).setErrorCallback(t->fail());
          }
          @Override public void onFailure(Throwable t){fail();}
        });}catch(Throwable t){fail();}
    }
    private boolean matches(){
        if(state==null||state.isPaused)return false;
        if(uri.startsWith("spotify:track:"))return state.track!=null&&uri.equals(state.track.uri);
        return playerContext!=null&&uri.equals(playerContext.uri);
    }
    private void check(){if(stopped||!requested)return;boolean now=matches();if(now!=verified){verified=now;listener.playing(now,now?"Spotify playing · verified":"Spotify paused/unavailable · system tone");}}
    private void fail(){if(!stopped){listener.playing(false,"Spotify unavailable · system tone");close(false);}}
    public void close(boolean pause){if(stopped)return;stopped=true;handler.removeCallbacksAndMessages(null);
      if(stateSub!=null)stateSub.cancel();if(contextSub!=null)contextSub.cancel();
      SpotifyAppRemote r=remote;remote=null;
      if(r!=null){if(pause&&requested&&matches()){try{r.getPlayerApi().pause().setResultCallback(v->SpotifyAppRemote.disconnect(r)).setErrorCallback(t->SpotifyAppRemote.disconnect(r));new Handler(Looper.getMainLooper()).postDelayed(()->SpotifyAppRemote.disconnect(r),2000);}catch(Throwable t){SpotifyAppRemote.disconnect(r);}}else SpotifyAppRemote.disconnect(r);}
    }
}
