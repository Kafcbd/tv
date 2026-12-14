package hu.filmtar.nativeplayer;

import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
            call.reject("Érvényes HTTP(S) videó URL szükséges.");
            return;
        }
        try {
            Intent intent = new Intent(getContext(), PlayerActivity.class);
            intent.putExtra("url", url);
            intent.putExtra("title", call.getString("title", "FilmTár"));
            intent.putExtra("posterUrl", call.getString("posterUrl", ""));
            intent.putExtra("overview", call.getString("overview", ""));
            intent.putExtra("episodeTitle", call.getString("episodeTitle", ""));
            intent.putExtra("seasonEpisode", call.getString("seasonEpisode", ""));
            intent.putExtra("apiBase", call.getString("apiBase", "https://tv-kafcbd.vercel.app"));
            intent.putExtra("imdbId", call.getString("imdbId", ""));
            intent.putExtra("mediaType", call.getString("mediaType", "movie"));
            intent.putExtra("sourceIndex", call.getInt("sourceIndex", 0));
            intent.putExtra("sources", call.getArray("sources") == null ? "[]" : call.getArray("sources").toString());
            intent.putExtra("episodes", call.getArray("episodes") == null ? "[]" : call.getArray("episodes").toString());
            intent.putExtra("channels", call.getArray("channels") == null ? "[]" : call.getArray("channels").toString());
            intent.putExtra("subtitles", call.getArray("subtitles") == null ? "[]" : call.getArray("subtitles").toString());
            intent.putExtra("itemId", call.getString("itemId", ""));
            intent.putExtra("currentEpisodeId", call.getString("currentEpisodeId", ""));\n            intent.putExtra("resumePositionMs", call.getLong("resumePositionMs", 0L));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("A natív FilmTár-lejátszó nem indítható: " + error.getMessage(), error);
        }
    }
    @PluginMethod
    public void getLastPlayback(PluginCall call) {
        JSObject result = new JSObject();
        String entry = getContext().getSharedPreferences("filmtar_playback", android.content.Context.MODE_PRIVATE).getString("last", "");
        result.put("entry", entry);
        call.resolve(result);
    }

}
