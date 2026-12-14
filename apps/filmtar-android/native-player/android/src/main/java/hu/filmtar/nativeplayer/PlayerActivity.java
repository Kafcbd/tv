package hu.filmtar.nativeplayer;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import androidx.media3.common.*;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.CaptionStyleCompat;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.TrackSelectionDialogBuilder;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class PlayerActivity extends Activity {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private ExoPlayer player;
    private PlayerView view;
    private FrameLayout root;
    private LinearLayout top, bottom, panel;
    private JSONArray sources = new JSONArray(), episodes = new JSONArray(), channels = new JSONArray(), subtitles = new JSONArray(), subtitleOriginals = new JSONArray();
    private JSONObject current = new JSONObject(), headers = new JSONObject();
    private String api = "https://tv-kafcbd.vercel.app", title = "FilmTár", imdb = "", type = "movie";
    private int sourceIndex = 0, resize = AspectRatioFrameLayout.RESIZE_MODE_FIT;
    private float subtitleScale = 1.0f;
    private boolean subtitleBackground = true;
    private String currentEpisodeId = "";
    private boolean locked = false, dragging = false;
    private long subtitleOffsetMs = 0;
    private float downX, downY, startBrightness;
    private int startVolume;
    private GestureDetector gestures;
    private final Runnable hideControls = () -> { if (!locked && panel == null) { top.setVisibility(View.GONE); bottom.setVisibility(View.GONE); } };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        Intent i = getIntent();
        title = i.getStringExtra("title") == null ? title : i.getStringExtra("title");
        api = i.getStringExtra("apiBase") == null ? api : i.getStringExtra("apiBase");
        imdb = i.getStringExtra("imdbId") == null ? "" : i.getStringExtra("imdbId");
        type = i.getStringExtra("mediaType") == null ? "movie" : i.getStringExtra("mediaType");
        sourceIndex = i.getIntExtra("sourceIndex", 0); currentEpisodeId = i.getStringExtra("currentEpisodeId") == null ? "" : i.getStringExtra("currentEpisodeId");\n        if (currentEpisodeId.isEmpty() && type.equals("tv")) currentEpisodeId = i.getStringExtra("itemId") == null ? "" : i.getStringExtra("itemId");
        sources = arr(i.getStringExtra("sources")); episodes = arr(i.getStringExtra("episodes"));
        channels = arr(i.getStringExtra("channels")); subtitles = arr(i.getStringExtra("subtitles")); subtitleOriginals = subtitles;
        buildUi();
        player = new ExoPlayer.Builder(this).build();
        view.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override public void onPlayerError(PlaybackException error) { nextSource("Lejátszási hiba: " + error.getErrorCodeName()); }
        });
        if (sources.length() > 0) playSource(Math.min(sourceIndex, sources.length() - 1));
        else status("Nem érkezett stream.");
        if (!imdb.isEmpty()) fetchSubtitles();
    }

    private JSONArray arr(String s) { try { return s == null ? new JSONArray() : new JSONArray(s); } catch (Exception e) { return new JSONArray(); } }
    private int dp(float n) { return (int)(n * getResources().getDisplayMetrics().density + .5f); }
    private Button button(String text, View.OnClickListener click) {
        Button b = new Button(this); b.setText(text); b.setTextSize(11); b.setAllCaps(false); b.setTextColor(Color.WHITE);
        b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xCC282A30));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-2, dp(42)); p.setMargins(dp(2), dp(2), dp(2), dp(2)); b.setLayoutParams(p); b.setOnClickListener(v -> { revealControls(); click.onClick(v); }); return b;
    }
    private TextView text(String value, int size) { TextView t = new TextView(this); t.setText(value); t.setTextSize(size); t.setTextColor(Color.WHITE); return t; }

    private void buildUi() {
        root = new FrameLayout(this); root.setBackgroundColor(Color.BLACK);
        view = new PlayerView(this); view.setUseController(true); view.setControllerAutoShow(true); view.setResizeMode(resize);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        top = new LinearLayout(this); top.setGravity(Gravity.CENTER_VERTICAL); top.setPadding(dp(10), dp(8), dp(10), dp(8)); top.setBackgroundColor(0x99000000);
        TextView heading = text(title, 17); top.addView(heading, new LinearLayout.LayoutParams(0, -2, 1)); top.addView(button("Bezárás", v -> finish()));
        root.addView(top, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
        bottom = new LinearLayout(this); bottom.setOrientation(LinearLayout.VERTICAL); bottom.setPadding(dp(6), dp(6), dp(6), dp(10)); bottom.setBackgroundColor(0x99000000);
        LinearLayout r1 = new LinearLayout(this); r1.setGravity(Gravity.CENTER);
        r1.addView(button("Források", v -> showSources()));
        r1.addView(button(type.equals("tv") ? "Csatornák" : "Epizódok", v -> showEpisodes()));
        r1.addView(button("Feliratok & Hang", v -> showTracks()));
        LinearLayout r2 = new LinearLayout(this); r2.setGravity(Gravity.CENTER);
        r2.addView(button("Következő rész", v -> nextEpisode()));
        r2.addView(button("VLC / MX", v -> external()));
        r2.addView(button("Képarány", v -> cycleResize()));
        r2.addView(button("Sebesség", v -> speed()));
        r2.addView(button("Lock", v -> toggleLock()));
        bottom.addView(r1); bottom.addView(r2);
        root.addView(bottom, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        gestures = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDoubleTap(MotionEvent e) {
                if (locked || player == null) return false;
                long delta = e.getX() < view.getWidth() / 2f ? -10000 : 10000;
                player.seekTo(Math.max(0, player.getCurrentPosition() + delta));
                status(delta < 0 ? "−10 mp" : "+10 mp"); return true;
            }
        });
        view.setOnTouchListener((v, e) -> gesture(e));
        setContentView(root);
        revealControls();
    }

    private void playSource(int index) {
        if (index < 0 || index >= sources.length()) return;
        try {
            sourceIndex = index; current = sources.getJSONObject(index);
            String url = current.optString("url", "");
            if (!url.startsWith("http://") && !url.startsWith("https://")) throw new Exception("Érvénytelen stream URL");
            headers = current.optJSONObject("headers"); if (headers == null) headers = new JSONObject();
            Map<String,String> request = new HashMap<>(); Iterator<String> keys = headers.keys();
            while (keys.hasNext()) { String k = keys.next(); request.put(k, headers.optString(k)); }
            DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(15000).setReadTimeoutMs(30000).setDefaultRequestProperties(request);
            DefaultDataSource.Factory dataSources = new DefaultDataSource.Factory(this, http);
            MediaItem item = new MediaItem.Builder().setUri(Uri.parse(url)).setSubtitleConfigurations(subtitleConfigs()).build();
            boolean hls = type.equals("tv") || current.optBoolean("isLive", false) || url.toLowerCase(Locale.ROOT).contains("m3u8") || current.optString("type").contains("hls");
            if (hls) player.setMediaSource(new HlsMediaSource.Factory(dataSources).createMediaSource(item));
            else player.setMediaSource(new ProgressiveMediaSource.Factory(dataSources).createMediaSource(item));
            player.prepare(); player.play(); status(current.optString("sourceName", current.optString("source", "Forrás " + (index + 1)))); hidePanel();
        } catch (Exception e) { nextSource("Forrásindítási hiba: " + e.getMessage()); }
    }

    private ArrayList<MediaItem.SubtitleConfiguration> subtitleConfigs() {
        ArrayList<MediaItem.SubtitleConfiguration> list = new ArrayList<>();
        for (int i=0;i<subtitles.length();i++) {
            JSONObject s = subtitles.optJSONObject(i); if (s == null) continue;
            String url = s.optString("url", ""); if (!url.startsWith("http") && !url.startsWith("file://")) continue;
            String mime = url.toLowerCase(Locale.ROOT).contains(".vtt") ? MimeTypes.TEXT_VTT : MimeTypes.APPLICATION_SUBRIP;
            list.add(new MediaItem.SubtitleConfiguration.Builder(Uri.parse(url)).setMimeType(mime)
                .setLanguage(s.optString("lang", s.optString("language", "und"))).setLabel(s.optString("label", "Felirat"))
                .setSelectionFlags(i == 0 ? C.SELECTION_FLAG_DEFAULT : 0).build());
        }
        return list;
    }

    private void nextSource(String why) {
        if (sourceIndex + 1 < sources.length()) { status(why + " · következő forrás"); ui.postDelayed(() -> playSource(sourceIndex + 1), 300); }
        else status(why + " · nincs több forrás");
    }

    private void showSources() { showList("Források", sources, (entry, index) -> playSource(index), true); }
    private void showEpisodes() {
        JSONArray list = type.equals("tv") ? channels : episodes;
        showList(type.equals("tv") ? "Élő csatornák" : "Epizódok", list, (entry, index) -> {
            String id = entry.optString("id", ""); if (id.isEmpty()) return;
            fetchStreams(type.equals("tv") ? "tv" : "series", id, entry.optString("name", entry.optString("title", title)));
        }, false);
    }

    private interface Select { void run(JSONObject item, int index); }
    private void showList(String heading, JSONArray data, Select select, boolean sourceList) {
        hidePanel(); panel = new LinearLayout(this); panel.setOrientation(LinearLayout.VERTICAL); panel.setPadding(dp(12), dp(10), dp(12), dp(10)); panel.setBackgroundColor(0xEF15171D);
        panel.addView(text(heading, 18)); ScrollView scroll = new ScrollView(this); LinearLayout rows = new LinearLayout(this); rows.setOrientation(LinearLayout.VERTICAL);
        for (int i=0;i<data.length();i++) {
            JSONObject item = data.optJSONObject(i); if (item == null) continue; final int ix=i;
            String name = item.optString("sourceName", item.optString("name", item.optString("title", "Elem " + (i+1))));
            String q = item.optString("quality", item.optString("resolution", ""));
            String lang = item.optString("audio", item.optString("audioLanguage", ""));
            String note = name + (q.isEmpty()?"":" · "+q) + (lang.isEmpty()?"":" · "+lang) +
                (item.optJSONArray("subtitles") != null ? " · Felirat" : "") +
                (item.has("warning") || item.optJSONArray("warnings") != null ? " · ⚠️" : "");
            Button b=button(note, v -> select.run(item, ix)); b.setGravity(Gravity.START|Gravity.CENTER_VERTICAL); rows.addView(b);
        }
        scroll.addView(rows); panel.addView(scroll, new LinearLayout.LayoutParams(-1,0,1)); panel.addView(button("Bezárás",v->hidePanel()));
        FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(-1,(int)(getResources().getDisplayMetrics().heightPixels*.62),Gravity.BOTTOM); p.setMargins(dp(12),0,dp(12),dp(80)); root.addView(panel,p);
    }

    private void fetchStreams(String route, String id, String newTitle) {
        status("Források keresése…");
        io.execute(() -> {
            try {
                URL url=new URL(api+"/stream/"+route+"/"+Uri.encode(id)+".json"); HttpURLConnection c=(HttpURLConnection)url.openConnection();
                c.setConnectTimeout(15000); c.setReadTimeout(20000); c.setRequestProperty("Accept","application/json");
                JSONObject result=new JSONObject(read(c.getInputStream())); JSONArray found=result.optJSONArray("streams"); if(found==null) found=new JSONArray();
                JSONArray finalFound=found; ui.post(() -> { title=newTitle; type=route; sources=finalFound; sourceIndex=0; if(route.equals("series")) currentEpisodeId=id;
                    ((TextView)top.getChildAt(0)).setText(title); if(sources.length()>0) playSource(0); else status("Nincs elérhető forrás."); });
            } catch(Exception e) { ui.post(() -> status("Forráslekérés sikertelen: "+e.getMessage())); }
        });
    }

    private void nextEpisode() {
        JSONArray list=type.equals("tv")?channels:episodes;
        if(list.length()==0){showEpisodes();return;}
        int current=-1;
        for(int i=0;i<list.length();i++){JSONObject entry=list.optJSONObject(i);if(entry!=null&&entry.optString("id").equals(currentEpisodeId)){current=i;break;}}
        JSONObject next=list.optJSONObject(current<0?0:Math.min(current+1,list.length()-1));
        if(next!=null) fetchStreams(type.equals("tv")?"tv":"series",next.optString("id"),next.optString("title",next.optString("name",title)));
    }

    private void showTracks() {
        if(player==null)return;
        new AlertDialog.Builder(this).setTitle("Feliratok & Hang")
            .setItems(new String[]{"Hangsáv választása","Feliratsáv választása","Magyar külső feliratok keresése","Felirat méretének növelése","Felirat méretének csökkentése","Sötét felirat-háttér kapcsolása","Felirat −0,5 mp","Felirat +0,5 mp","Felirat-időzítés alaphelyzet"},
            (d,w)->{
                if(w==0)new TrackSelectionDialogBuilder(this,"Hangsáv",player,C.TRACK_TYPE_AUDIO).build().show();
                else if(w==1)new TrackSelectionDialogBuilder(this,"Feliratsáv",player,C.TRACK_TYPE_TEXT).build().show();
                else if(w==2)fetchSubtitles();
                else if(w==3){subtitleScale=Math.min(1.8f,subtitleScale+0.1f);applySubtitleStyle();}
                else if(w==4){subtitleScale=Math.max(0.7f,subtitleScale-0.1f);applySubtitleStyle();}
                else if(w==5){subtitleBackground=!subtitleBackground;applySubtitleStyle();}
                else if(w==6){subtitleOffsetMs-=500;cacheSubtitleFiles();}
                else if(w==7){subtitleOffsetMs+=500;cacheSubtitleFiles();}
                else {subtitleOffsetMs=0;cacheSubtitleFiles();}
            }).show();
    }

    private void applySubtitleStyle() {
        if (view == null || view.getSubtitleView() == null) return;
        view.getSubtitleView().setFractionalTextSize(0.055f * subtitleScale);
        view.getSubtitleView().setStyle(new CaptionStyleCompat(
            Color.WHITE,
            subtitleBackground ? 0xB8000000 : Color.TRANSPARENT,
            Color.TRANSPARENT,
            CaptionStyleCompat.EDGE_TYPE_NONE,
            Color.BLACK,
            null
        ));
        status("Felirat megjelenítés frissítve");
    }

    private void cacheSubtitleFiles() {
        if (subtitleOriginals.length() == 0) { status("Nincs külső felirat."); return; }
        JSONArray originals = subtitleOriginals;
        io.execute(() -> {
            JSONArray local = new JSONArray();
            try {
                java.io.File directory = new java.io.File(getCacheDir(), "filmtar-subtitles");
                if (!directory.exists()) directory.mkdirs();
                for (int i=0;i<originals.length();i++) {
                    JSONObject entry = originals.optJSONObject(i); if(entry==null) continue;
                    String sourceUrl = entry.optString("url", entry.optString("uri", ""));
                    if(sourceUrl.startsWith("file://")) { local.put(entry); continue; }
                    if(!sourceUrl.startsWith("http")) continue;
                    HttpURLConnection connection=(HttpURLConnection)new URL(sourceUrl).openConnection();
                    connection.setConnectTimeout(12000); connection.setReadTimeout(15000);
                    Iterator<String> keys=headers.keys();
                    while(keys.hasNext()){String key=keys.next();connection.setRequestProperty(key,headers.optString(key));}
                    String subtitleText=read(connection.getInputStream());
                    if(subtitleOffsetMs!=0) subtitleText=shiftSubtitleTimes(subtitleText,subtitleOffsetMs);
                    String ext=sourceUrl.toLowerCase(Locale.ROOT).contains(".vtt")?".vtt":".srt";
                    java.io.File output=new java.io.File(directory,"subtitle-"+i+ext);
                    try(java.io.FileOutputStream stream=new java.io.FileOutputStream(output)){stream.write(subtitleText.getBytes(StandardCharsets.UTF_8));}
                    JSONObject copy=new JSONObject(entry.toString());copy.put("url",Uri.fromFile(output).toString());local.put(copy);
                }
                ui.post(()->{if(local.length()>0){subtitles=local;playSource(sourceIndex);status("Felirat-időzítés: "+(subtitleOffsetMs/1000.0)+" mp");}});
            } catch(Exception error) { ui.post(()->status("A külső felirat gyorsítótárazása nem sikerült.")); }
        });
    }

    private String shiftSubtitleTimes(String input, long offsetMs) {
        Pattern pattern=Pattern.compile("(\\d{2}):(\\d{2}):(\\d{2})([,.])(\\d{3})");
        Matcher matcher=pattern.matcher(input);StringBuffer output=new StringBuffer();
        while(matcher.find()){
            long time=(((Long.parseLong(matcher.group(1))*60+Long.parseLong(matcher.group(2)))*60+Long.parseLong(matcher.group(3)))*1000)+Long.parseLong(matcher.group(5));
            time=Math.max(0,time+offsetMs);
            long hours=time/3600000;time%=3600000;long minutes=time/60000;time%=60000;long seconds=time/1000;long millis=time%1000;
            String replacement=String.format(Locale.ROOT,"%02d:%02d:%02d%s%03d",hours,minutes,seconds,matcher.group(4),millis);
            matcher.appendReplacement(output,Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(output);return output.toString();
    }

    private void fetchSubtitles() {
        if(imdb.isEmpty())return;
        io.execute(() -> {
            try {
                URL url=new URL("https://opensubtitles-v3.strem.io/subtitles/"+(type.equals("series")?"series":"movie")+"/"+Uri.encode(imdb)+".json");
                HttpURLConnection c=(HttpURLConnection)url.openConnection(); c.setConnectTimeout(12000); c.setReadTimeout(15000);
                JSONObject response=new JSONObject(read(c.getInputStream())); JSONArray found=response.optJSONArray("subtitles"); if(found==null)found=new JSONArray();
                JSONArray preferred=new JSONArray(), english=new JSONArray();
                for(int pass=0;pass<2;pass++){
                    JSONArray input=pass==0?subtitles:found;
                    for(int i=0;i<input.length();i++){
                        JSONObject entry=input.optJSONObject(i); if(entry==null)continue;
                        String subtitleUrl=entry.optString("url",entry.optString("uri","")); if(!subtitleUrl.startsWith("http"))continue;
                        String lang=entry.optString("lang",entry.optString("language","")).toLowerCase(Locale.ROOT);
                        if(lang.equals("hu")||lang.equals("hun")||lang.contains("hungarian"))preferred.put(entry);
                        else if(lang.equals("en")||lang.equals("eng")||lang.contains("english"))english.put(entry);
                    }
                }
                JSONArray result=preferred.length()>0?preferred:english;
                if(result.length()>0)ui.post(()->{subtitleOriginals=result;subtitles=result;cacheSubtitleFiles();status(preferred.length()>0?"Magyar felirat betöltve":"Angol felirat betöltve");});
            }catch(Exception e){ui.post(()->{if(subtitleOriginals.length()>0)cacheSubtitleFiles();else status("Külső felirat nem érhető el.");});}
        });
    }

    private String read(InputStream in)throws Exception{BufferedReader r=new BufferedReader(new InputStreamReader(in,StandardCharsets.UTF_8));StringBuilder b=new StringBuilder();String l;while((l=r.readLine())!=null)b.append(l).append("\n");r.close();return b.toString();}
    private void cycleResize(){resize=resize==AspectRatioFrameLayout.RESIZE_MODE_FIT?AspectRatioFrameLayout.RESIZE_MODE_FILL:resize==AspectRatioFrameLayout.RESIZE_MODE_FILL?AspectRatioFrameLayout.RESIZE_MODE_ZOOM:AspectRatioFrameLayout.RESIZE_MODE_FIT;view.setResizeMode(resize);status(resize==0?"Illesztés":resize==1?"Kitöltés":"Nagyítás");}
    private void speed(){String[] names={"0,75×","1,0×","1,25×","1,5×","1,75×","2,0×"};float[] values={.75f,1f,1.25f,1.5f,1.75f,2f};new AlertDialog.Builder(this).setTitle("Sebesség").setItems(names,(d,w)->player.setPlaybackSpeed(values[w])).show();}
    private void toggleLock(){locked=!locked;top.setVisibility(locked?View.GONE:View.VISIBLE);bottom.setVisibility(locked?View.GONE:View.VISIBLE);if(locked){ui.removeCallbacks(hideControls);view.hideController();}else{view.showController();revealControls();}status(locked?"Lejátszó zárolva":"Lejátszó feloldva");}
    private void revealControls(){
        if(top==null||bottom==null||locked)return;
        top.setVisibility(View.VISIBLE);bottom.setVisibility(View.VISIBLE);
        ui.removeCallbacks(hideControls);ui.postDelayed(hideControls,5000);
    }

    private boolean gesture(MotionEvent e){
        if(e.getAction()==MotionEvent.ACTION_DOWN)revealControls();
        if(locked){if(e.getAction()==MotionEvent.ACTION_UP){locked=false;top.setVisibility(View.VISIBLE);bottom.setVisibility(View.VISIBLE);view.showController();}return true;}
        gestures.onTouchEvent(e);
        if(e.getAction()==MotionEvent.ACTION_DOWN){downX=e.getX();downY=e.getY();dragging=false;startBrightness=getWindow().getAttributes().screenBrightness;AudioManager a=(AudioManager)getSystemService(Context.AUDIO_SERVICE);startVolume=a.getStreamVolume(AudioManager.STREAM_MUSIC);return false;}
        if(e.getAction()==MotionEvent.ACTION_MOVE){float dy=e.getY()-downY;if(Math.abs(dy)>dp(40)&&Math.abs(dy)>Math.abs(e.getX()-downX)){dragging=true;if(downX<view.getWidth()/2f){WindowManager.LayoutParams p=getWindow().getAttributes();float base=p.screenBrightness<0?.5f:p.screenBrightness;p.screenBrightness=Math.max(.05f,Math.min(1f,base-dy/view.getHeight()));getWindow().setAttributes(p);status("Fényerő "+Math.round(p.screenBrightness*100)+"%");}else{AudioManager a=(AudioManager)getSystemService(Context.AUDIO_SERVICE);int max=a.getStreamMaxVolume(AudioManager.STREAM_MUSIC);int v=Math.max(0,Math.min(max,startVolume-Math.round(dy/view.getHeight()*max)));a.setStreamVolume(AudioManager.STREAM_MUSIC,v,0);status("Hangerő "+Math.round(v*100f/max)+"%");}return true;}}
        return dragging;
    }

    private void external(){
        try{Intent i=new Intent(Intent.ACTION_VIEW);i.setDataAndType(Uri.parse(current.optString("url")),"video/*");i.putExtra(Intent.EXTRA_TITLE,title);
            ArrayList<String> pairs=new ArrayList<>();Iterator<String> k=headers.keys();while(k.hasNext()){String key=k.next();pairs.add(key);pairs.add(headers.optString(key));}
            i.putExtra("headers",pairs.toArray(new String[0]));i.putExtra("http-headers",pairs.toArray(new String[0]));
            if(subtitleOriginals.length()>0){JSONObject s=subtitleOriginals.optJSONObject(0);if(s!=null)i.putExtra("subs",new String[]{s.optString("url")});}
            startActivity(Intent.createChooser(i,"Külső lejátszó"));
        }catch(Exception e){status("Külső lejátszó nem indítható.");}
    }

    private void status(String message){
        if(bottom==null)return;
        TextView t=findViewById(0x7f0f00a1);
        if(t==null){t=text(message,12);t.setId(0x7f0f00a1);bottom.addView(t,0);}else t.setText(message);
    }
    private void hidePanel(){if(panel!=null){root.removeView(panel);panel=null;}}
    @Override public void onBackPressed(){if(panel!=null)hidePanel();else finish();}
    @Override protected void onDestroy(){if(player!=null){player.release();player=null;}ui.removeCallbacks(hideControls);io.shutdownNow();getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);super.onDestroy();}
}
