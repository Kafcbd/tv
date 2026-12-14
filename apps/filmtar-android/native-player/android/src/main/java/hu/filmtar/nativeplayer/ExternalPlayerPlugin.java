package hu.filmtar.nativeplayer;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Iterator;
import org.json.JSONObject;

@CapacitorPlugin(name = "ExternalPlayer")
public class ExternalPlayerPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
            call.reject("Érvényes HTTP(S) videó URL szükséges.");
            return;
        }
        String title = call.getString("title");
        if (title == null || title.trim().isEmpty()) title = "FilmTár";
        JSONObject headers = call.getObject("headers");
        ArrayList<String> pairs = new ArrayList<>();
        StringBuilder headerLines = new StringBuilder();
        if (headers != null) {
            Iterator<String> keys = headers.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                String value = headers.optString(key, "");
                if (value.isEmpty()) continue;
                pairs.add(key);
                pairs.add(value);
                if (headerLines.length() > 0) headerLines.append("\r\n");
                headerLines.append(key).append(": ").append(value);
            }
        }
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(Uri.parse(url), "video/*");
        intent.putExtra(Intent.EXTRA_TITLE, title);
        intent.putExtra("title", title);
        String[] headerArray = pairs.toArray(new String[0]);
        // MX Player consumes an alternating [header-name, header-value] string array.
        intent.putExtra("headers", headerArray);
        // Keep compatible aliases for external players which inspect these extras.
        intent.putExtra("http-headers", headerArray);
        intent.putExtra("http-header-fields", headerLines.toString());
        String subtitleUrl = call.getString("subtitleUrl");
        if (subtitleUrl != null && subtitleUrl.startsWith("http")) {
            intent.putExtra("subs", new String[]{subtitleUrl});
            intent.putExtra("subtitle", subtitleUrl);
        }
        try {
            Intent chooser = Intent.createChooser(intent, "Megnyitás külső lejátszóval");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            JSObject result = new JSObject();
            result.put("opened", true);
            result.put("headerCount", pairs.size() / 2);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Nem sikerült külső lejátszót indítani: " + error.getMessage(), error);
        }
    }
}
