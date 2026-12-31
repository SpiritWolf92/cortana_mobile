package com.cortana.mobile;
import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
import android.view.*;
import com.spotify.android.appremote.api.*;

/** Explicit user authorization; no client secret or Spotify tokens collected by Cortana. */
public final class SpotifySetupActivity extends Activity {
    public static final String REDIRECT="cortana-mobile://spotify-callback";
    private SpotifyAppRemote remote;
    private boolean closed=false;
    private android.content.SharedPreferences prefs(){return getSharedPreferences(WidgetBridge.PREFS_NAME,MODE_PRIVATE);}
    @Override public void onCreate(Bundle b){
        super.onCreate(b);LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setPadding(28,40,28,28);root.setBackgroundColor(0xff041622);
        TextView info=new TextView(this);info.setTextColor(0xffcff6ff);info.setText("UNSC HUB // SPOTIFY\n\nRegister your personal Android app in Spotify's developer dashboard, add redirect URI "+REDIRECT+", and enter its public client ID. No client secret is needed.");root.addView(info);
        EditText id=new EditText(this);id.setSingleLine(true);id.setTextColor(0xffcff6ff);id.setHintTextColor(0xff84a7bd);id.setHint("32-character client ID");id.setText(prefs().getString("spotify_client_id",""));root.addView(id);
        Button connect=new Button(this);connect.setText("Authorize Spotify");root.addView(connect);
        Button clear=new Button(this);clear.setText("Remove local connection");root.addView(clear);
        connect.setOnClickListener(v->{String value=id.getText().toString().trim();if(!value.matches("[a-fA-F0-9]{32}")){info.setText("Enter a valid Spotify developer client ID.");return;}
          connect.setEnabled(false);prefs().edit().putString("spotify_client_id",value).putBoolean("spotify_authorized",false).apply();
          try{SpotifyAppRemote.connect(this,new ConnectionParams.Builder(value).setRedirectUri(REDIRECT).showAuthView(true).build(),new Connector.ConnectionListener(){
            @Override public void onConnected(SpotifyAppRemote r){if(closed){SpotifyAppRemote.disconnect(r);return;}remote=r;prefs().edit().putBoolean("spotify_authorized",true).apply();info.setText("Spotify connected. Alarms can request playlist playback when the alarm screen is visible. Local tone remains the fallback.");connect.setEnabled(true);}
            @Override public void onFailure(Throwable t){if(!closed){info.setText("Spotify connection failed. Check Spotify login, app registration and permission. Local alarms still work.");connect.setEnabled(true);}}
          });}catch(Throwable t){connect.setEnabled(true);info.setText("Spotify unavailable on this device.");}});
        clear.setOnClickListener(v->{prefs().edit().remove("spotify_client_id").remove("spotify_authorized").apply();if(remote!=null){SpotifyAppRemote.disconnect(remote);remote=null;}finish();});
        setContentView(root);
    }
    @Override protected void onDestroy(){closed=true;if(remote!=null)SpotifyAppRemote.disconnect(remote);super.onDestroy();}
}
