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
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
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
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class PlayerActivity extends Activity {
    private static final String TMDB_API_KEY = "ffe7ef8916c61835264d2df68276ddc2";
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private ExoPlayer player;
    private PlayerView view;
    private FrameLayout root;
    private LinearLayout top, bottom, panel, controlsRow, infoBlock;
    private FrameLayout aspectHud, speedOverlay, infoOverlay;
    private TextView aspectHudText, collapseButton;
    private int aspectIndex = 0;
    private float activeSpeed = 1.0f;
    private FrameLayout loading, centerControls, gestureLayer;
    private TextView seekFeedback, gestureHudLabel;
    private FrameLayout gestureHud;
    private View gestureHudFill;
    private LinearLayout extraActions;
    private SeekBar seekBar;
    private TextView clock, duration, liveBadge, loadingLabel;
    private String posterUrl = "", overview = "", episodeTitle = "", seasonEpisode = "";
    private boolean expanded = false, seeking = false;
    private final Runnable ticker = new Runnable(){ public void run(){ updateTimeline(); ui.postDelayed(this,500); } };
    private JSONArray sources = new JSONArray(), episodes = new JSONArray(), channels = new JSONArray(), subtitles = new JSONArray(), subtitleOriginals = new JSONArray();
    private JSONObject current = new JSONObject(), headers = new JSONObject();
    private String api = "https://tv-kafcbd.vercel.app", title = "FilmTár", imdb = "", type = "movie";
    private int sourceIndex = 0, resize = AspectRatioFrameLayout.RESIZE_MODE_FIT;
    private float subtitleScale = 1.0f;
    private boolean subtitleBackground = true;
    private String currentEpisodeId = "", itemId = "";
    private long resumePositionMs = 0, lastProgressSaveMs = 0;
    private boolean locked = false, dragging = false;
    private long subtitleOffsetMs = 0;
    private int selectedSubtitleIndex = -1;
    private String selectedSubtitleLanguage = "Magyar";
    private float downX, downY, startBrightness;
    private int startVolume;
    private GestureDetector gestures;
    private final Runnable hideControls = () -> { if (!locked && panel == null) { top.setVisibility(View.GONE); bottom.setVisibility(View.GONE); centerControls.setVisibility(View.GONE); } };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enterImmersive();
        Intent i = getIntent();
        title = i.getStringExtra("title") == null ? title : i.getStringExtra("title");
        api = i.getStringExtra("apiBase") == null ? api : i.getStringExtra("apiBase");
        imdb = i.getStringExtra("imdbId") == null ? "" : i.getStringExtra("imdbId");
        type = i.getStringExtra("mediaType") == null ? "movie" : i.getStringExtra("mediaType");
        posterUrl=i.getStringExtra("posterUrl")==null?"":i.getStringExtra("posterUrl"); overview=i.getStringExtra("overview")==null?"":i.getStringExtra("overview"); episodeTitle=i.getStringExtra("episodeTitle")==null?"":i.getStringExtra("episodeTitle"); seasonEpisode=i.getStringExtra("seasonEpisode")==null?"":i.getStringExtra("seasonEpisode");
        sourceIndex = i.getIntExtra("sourceIndex", 0); itemId=i.getStringExtra("itemId")==null?"":i.getStringExtra("itemId"); resumePositionMs=i.getLongExtra("resumePositionMs",0); currentEpisodeId = i.getStringExtra("currentEpisodeId") == null ? "" : i.getStringExtra("currentEpisodeId");
        if (currentEpisodeId.isEmpty() && type.equals("tv")) currentEpisodeId = i.getStringExtra("itemId") == null ? "" : i.getStringExtra("itemId");
        sources = arr(i.getStringExtra("sources")); episodes = arr(i.getStringExtra("episodes"));
        channels = arr(i.getStringExtra("channels")); subtitles = arr(i.getStringExtra("subtitles")); subtitleOriginals = subtitles;
        buildUi();
        player = new ExoPlayer.Builder(this).build();
        view.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override public void onIsPlayingChanged(boolean isPlaying){updatePlayIcon(); if(player!=null&&player.getPlaybackState()==Player.STATE_READY)infoBlock.setVisibility(isPlaying?View.GONE:View.VISIBLE);}
            @Override public void onPlaybackStateChanged(int state){if(state==Player.STATE_READY&&loading!=null){loading.setVisibility(View.GONE);if(resumePositionMs>0){player.seekTo(resumePositionMs);resumePositionMs=0;}}}
            @Override public void onPlayerError(PlaybackException error) { nextSource("Lejátszási hiba: " + error.getErrorCodeName()); }
        });
        if (sources.length() > 0) playSource(Math.min(sourceIndex, sources.length() - 1));
        else status("Nem érkezett stream.");
        if (!imdb.isEmpty()) { fetchSubtitles(); if(type.equals("series")&&episodes.length()==0) fetchEpisodesFallback(); }
    }

    private JSONArray arr(String s) { try { return s == null ? new JSONArray() : new JSONArray(s); } catch (Exception e) { return new JSONArray(); } }
    private int dp(float n) { return (int)(n * getResources().getDisplayMetrics().density + .5f); }
    private Button button(String label, View.OnClickListener click) {
        Button b=new Button(this); b.setText(label); b.setTextSize(12); b.setAllCaps(false); b.setTextColor(Color.WHITE);
        b.setBackgroundColor(Color.TRANSPARENT); b.setMinWidth(dp(42)); b.setMinimumWidth(dp(42)); b.setMinHeight(dp(44)); b.setPadding(dp(8),0,dp(8),0);
        b.setOnClickListener(v->{revealControls();click.onClick(v);}); return b;
    }
    private TextView text(String value, int size) { TextView t = new TextView(this); t.setText(value); t.setTextSize(size); t.setTextColor(Color.WHITE); return t; }

    private void buildUi() {
        root=new FrameLayout(this); root.setBackgroundColor(Color.BLACK);
        view=new PlayerView(this); view.setUseController(false); view.setControllerAutoShow(false); view.setResizeMode(resize);
        root.addView(view,new FrameLayout.LayoutParams(-1,-1));
        gestureLayer=new FrameLayout(this); gestureLayer.setBackgroundColor(Color.TRANSPARENT); gestureLayer.setClickable(true); gestureLayer.setFocusable(false); root.addView(gestureLayer,new FrameLayout.LayoutParams(-1,-1));
        top=new LinearLayout(this); top.setGravity(Gravity.RIGHT|Gravity.CENTER_VERTICAL); top.setPadding(dp(16),dp(12),dp(20),dp(8));
        top.addView(iconButton(R.drawable.ic_lock,v->toggleLock(),40));
        top.addView(iconButton(R.drawable.ic_back,v->finish(),40));
        root.addView(top,new FrameLayout.LayoutParams(-1,dp(64),Gravity.TOP));
        centerControls=new FrameLayout(this);
        LinearLayout center=new LinearLayout(this); center.setGravity(Gravity.CENTER); center.setGravity(Gravity.CENTER_VERTICAL);
        center.addView(seekControl(R.drawable.ic_replay,v->seekBy(-10000),52));
        center.addView(iconButton(R.drawable.ic_play,v->{if(player!=null){if(player.isPlaying())player.pause();else player.play();updatePlayIcon();}revealControls();},72));
        center.addView(seekControl(R.drawable.ic_forward,v->seekBy(10000),52));
        centerControls.addView(center,new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        root.addView(centerControls,new FrameLayout.LayoutParams(-1,-1));
        infoBlock=new LinearLayout(this); infoBlock.setOrientation(LinearLayout.VERTICAL); infoBlock.setPadding(0,0,0,0);
        TextView name=text(title,22); name.setTypeface(null,1); infoBlock.addView(name);
        String subtitleLine=seasonEpisode.isEmpty()?releaseYear():seasonEpisode+(episodeTitle.isEmpty()?"":" • "+episodeTitle);
        TextView ep=text(subtitleLine,15); ep.setTextColor(0xFFCCCCCC); infoBlock.addView(ep);
        FrameLayout.LayoutParams ip=new FrameLayout.LayoutParams(-1,-2,Gravity.LEFT|Gravity.BOTTOM); ip.leftMargin=dp(18); ip.rightMargin=dp(18); ip.bottomMargin=dp(82); root.addView(infoBlock,ip); infoBlock.setVisibility(View.VISIBLE);
        bottom=new LinearLayout(this); bottom.setOrientation(LinearLayout.VERTICAL); bottom.setPadding(dp(18),dp(4),dp(18),dp(10)); bottom.setBackgroundColor(0x55000000);
        LinearLayout timeline=new LinearLayout(this); timeline.setGravity(Gravity.CENTER_VERTICAL);
        seekBar=new SeekBar(this); seekBar.setMax(1000); seekBar.setProgressTintList(android.content.res.ColorStateList.valueOf(0xFFE53945)); seekBar.setThumbTintList(android.content.res.ColorStateList.valueOf(Color.WHITE)); seekBar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(0x88FFFFFF));
        timeline.addView(seekBar,new LinearLayout.LayoutParams(0,dp(26),1));
        liveBadge=text("● ÉLŐ",14); liveBadge.setTextColor(0xFFFF3545); liveBadge.setTypeface(null,1); timeline.addView(liveBadge); liveBadge.setVisibility(type.equals("tv")?View.VISIBLE:View.GONE);seekBar.setVisibility(type.equals("tv")?View.GONE:View.VISIBLE);
        bottom.addView(timeline);
        LinearLayout actions=new LinearLayout(this); actions.setGravity(Gravity.CENTER_VERTICAL); controlsRow=actions;
        Object[][] items={{R.drawable.ic_next,"next"},{R.drawable.ic_subtitles,"subs"},{R.drawable.ic_audio,"audio"},{R.drawable.ic_cloud,"sources"},{R.drawable.ic_library,"episodes"},{R.drawable.ic_speed,"speed"},{R.drawable.ic_aspect,"aspect"},{R.drawable.ic_info,"info"}};
        for(Object[] item:items){String key=(String)item[1];if(key.equals("episodes")&&type.equals("movie"))continue;actions.addView(iconButton((int)item[0],v->{switch(key){case "next":nextEpisode();break;case "subs":showTracks();break;case "audio":showAudioTracks();break;case "sources":showSources();break;case "episodes":showEpisodes();break;case "speed":speed();break;case "aspect":cycleResize();break;case "info":showStreamInfo();break;}},44));}
        collapseButton=text("‹",28);collapseButton.setGravity(Gravity.CENTER);collapseButton.setOnClickListener(v->toggleMore());actions.addView(collapseButton,new LinearLayout.LayoutParams(dp(40),dp(44)));
        View actionSpacer=new View(this);actions.addView(actionSpacer,new LinearLayout.LayoutParams(0,1,1));
        clock=text("00:00 / 00:00",12);clock.setTypeface(null,1);clock.setGravity(Gravity.RIGHT|Gravity.CENTER_VERTICAL);LinearLayout.LayoutParams cp=new LinearLayout.LayoutParams(-2,-2);cp.leftMargin=dp(8);actions.addView(clock,cp);
        bottom.addView(actions); root.addView(bottom,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){public void onProgressChanged(SeekBar s,int p,boolean u){if(u&&player!=null&&player.getDuration()>0)clock.setText(format(player.getDuration()*p/1000)+" / "+format(player.getDuration()));}public void onStartTrackingTouch(SeekBar s){seeking=true;}public void onStopTrackingTouch(SeekBar s){if(player!=null&&player.getDuration()>0)player.seekTo(player.getDuration()*s.getProgress()/1000);seeking=false;}});
        loading=new FrameLayout(this); loading.setBackgroundColor(Color.BLACK);
        ImageView art=new ImageView(this); art.setScaleType(ImageView.ScaleType.CENTER_CROP); art.setAlpha(.32f); loading.addView(art,new FrameLayout.LayoutParams(-1,-1));
        TextView loadingText=text("Stream indítása…",16); loadingText.setTypeface(null,1); FrameLayout.LayoutParams lp=new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER); loading.addView(loadingText,lp);
        ImageButton back=iconButton(R.drawable.ic_back,v->finish(),40); FrameLayout.LayoutParams bp=new FrameLayout.LayoutParams(dp(52),dp(52),Gravity.RIGHT|Gravity.TOP); bp.setMargins(0,dp(18),dp(22),0); loading.addView(back,bp);
        root.addView(loading,new FrameLayout.LayoutParams(-1,-1));
        if(!posterUrl.isEmpty())io.execute(()->{try{java.net.URL u=new java.net.URL(posterUrl);java.net.HttpURLConnection c=(java.net.HttpURLConnection)u.openConnection();c.setConnectTimeout(5000);c.setReadTimeout(7000);android.graphics.Bitmap bm=android.graphics.BitmapFactory.decodeStream(c.getInputStream());ui.post(()->{if(bm!=null)art.setImageBitmap(bm);});}catch(Exception ignored){}});
        gestures=new GestureDetector(this,new GestureDetector.SimpleOnGestureListener(){
            @Override public boolean onDown(MotionEvent e){return true;}
            @Override public boolean onSingleTapConfirmed(MotionEvent e){if(locked)return true;if(top.getVisibility()==View.VISIBLE)hideControlsNow();else revealControls();return true;}
            @Override public boolean onDoubleTap(MotionEvent e){if(locked||player==null)return false;long delta=e.getX()<gestureLayer.getWidth()/2f?-10000:10000;seekBy(delta);showSeekFeedback(delta);return true;}
            @Override public boolean onScroll(MotionEvent first,MotionEvent current,float dx,float dy){if(locked||first==null)return false;if(Math.abs(dy)<dp(5))return false;if(first.getX()<gestureLayer.getWidth()*.45f)adjustBrightness(dy,first);else if(first.getX()>gestureLayer.getWidth()*.55f)adjustVolume(dy,first);return true;}
        });
        gestureLayer.setOnTouchListener((v,e)->{if(locked)return true;gestures.onTouchEvent(e);return true;}); setContentView(root); revealControls(); ui.post(ticker);
    }


    private void loadImage(ImageView target,String url){if(url==null||!url.startsWith("http"))return;io.execute(()->{try{java.net.HttpURLConnection c=(java.net.HttpURLConnection)new java.net.URL(url).openConnection();c.setConnectTimeout(5000);c.setReadTimeout(7000);android.graphics.Bitmap bm=android.graphics.BitmapFactory.decodeStream(c.getInputStream());ui.post(()->{if(bm!=null)target.setImageBitmap(bm);});}catch(Exception ignored){}});}
    private void enterImmersive(){getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);WindowInsetsControllerCompat c=new WindowInsetsControllerCompat(getWindow(),getWindow().getDecorView());c.hide(WindowInsetsCompat.Type.statusBars()|WindowInsetsCompat.Type.navigationBars());c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);}
    private ImageButton iconButton(int icon,View.OnClickListener action,int size){ImageButton b=new ImageButton(this);b.setImageResource(icon);b.setScaleType(ImageView.ScaleType.CENTER_INSIDE);b.setColorFilter(Color.WHITE);b.setBackgroundColor(Color.TRANSPARENT);b.setElevation(dp(3));b.setContentDescription(getResources().getResourceEntryName(icon));b.setPadding(dp(9),dp(9),dp(9),dp(9));b.setMinimumWidth(dp(size));b.setMinimumHeight(dp(size));b.setOnClickListener(v->{revealControls();action.onClick(v);});return b;}
    private View seekControl(int icon,View.OnClickListener action,int size){
        FrameLayout wrap=new FrameLayout(this);wrap.setMinimumWidth(dp(size));wrap.setMinimumHeight(dp(size));
        ImageButton button=iconButton(icon,action,size);FrameLayout.LayoutParams bp=new FrameLayout.LayoutParams(-1,-1,Gravity.CENTER);wrap.addView(button,bp);
        TextView ten=text("10",10);ten.setTypeface(null,1);ten.setGravity(Gravity.CENTER);ten.setShadowLayer(dp(3),0,dp(1),Color.BLACK);
        FrameLayout.LayoutParams tp=new FrameLayout.LayoutParams(dp(22),dp(16),Gravity.CENTER);tp.topMargin=dp(5);wrap.addView(ten,tp);
        return wrap;
    }
    private android.graphics.drawable.GradientDrawable round(int color,int radius){android.graphics.drawable.GradientDrawable d=new android.graphics.drawable.GradientDrawable();d.setColor(color);d.setCornerRadius(radius);return d;}
    private TextView pill(String label,boolean active){TextView t=text(label,13);t.setGravity(Gravity.CENTER);t.setPadding(dp(12),dp(9),dp(12),dp(9));t.setBackground(round(active?Color.WHITE:0xFF292A30,dp(30)));t.setTextColor(active?Color.BLACK:Color.WHITE);return t;}
    private void seekBy(long delta){if(player!=null&&!player.isCurrentMediaItemLive())player.seekTo(Math.max(0,player.getCurrentPosition()+delta));}
    private String format(long ms){long sec=Math.max(0,ms/1000);return String.format(Locale.ROOT,"%02d:%02d",sec/60,sec%60);}
    private void updateTimeline(){if(player!=null&&clock!=null){long d=player.getDuration(),p=player.getCurrentPosition();if(System.currentTimeMillis()-lastProgressSaveMs>5000){persistProgress();lastProgressSaveMs=System.currentTimeMillis();}if(!seeking&&!player.isCurrentMediaItemLive()&&d>0)seekBar.setProgress((int)(p*1000/d));clock.setText(format(p)+" / "+(d>0?format(d):"--:--"));liveBadge.setVisibility(player.isCurrentMediaItemLive()?View.VISIBLE:View.GONE);seekBar.setVisibility(player.isCurrentMediaItemLive()?View.GONE:View.VISIBLE);if(loading!=null&&player.getPlaybackState()==Player.STATE_READY)loading.setVisibility(View.GONE);}}
    private void persistProgress(){try{if(player==null||player.isCurrentMediaItemLive())return;long duration=player.getDuration(),position=player.getCurrentPosition();android.content.SharedPreferences prefs=getSharedPreferences("filmtar_playback",MODE_PRIVATE);if(duration>0&&position>=20000){boolean completed=position>=duration-45000;long savedPosition=completed?duration:position;JSONObject entry=new JSONObject();entry.put("id",itemId.isEmpty()?imdb:itemId);entry.put("name",title);entry.put("poster",posterUrl);entry.put("background",posterUrl);entry.put("description",overview);entry.put("type",type);entry.put("imdb_id",imdb);entry.put("positionMs",savedPosition);entry.put("durationMs",duration);entry.put("progress",completed?100:Math.max(1,Math.min(99,Math.round(position*100f/duration))));entry.put("remaining",completed?0:Math.max(1,Math.round((duration-position)/60000f)));entry.put("completed",completed);entry.put("seasonEpisode",seasonEpisode);entry.put("episodeTitle",episodeTitle);prefs.edit().putString("last",entry.toString()).apply();}}catch(Exception ignored){}}
    private void updatePlayIcon(){if(centerControls!=null){LinearLayout row=(LinearLayout)centerControls.getChildAt(0);if(row!=null&&row.getChildCount()>1)((ImageButton)row.getChildAt(1)).setImageResource(player!=null&&player.isPlaying()?R.drawable.ic_pause:R.drawable.ic_play);}}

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
                .setSelectionFlags((selectedSubtitleIndex >= 0 ? i == selectedSubtitleIndex : i == 0) ? C.SELECTION_FLAG_DEFAULT : 0).build());
        }
        return list;
    }

    private void nextSource(String why) {
        if (sourceIndex + 1 < sources.length()) { status(why + " · következő forrás"); ui.postDelayed(() -> playSource(sourceIndex + 1), 300); }
        else status(why + " · nincs több forrás");
    }

    private void showSources() { showList("Források", sources, (entry, index) -> playSource(index), true); }
    private void showEpisodes(){if(type.equals("movie"))return;centerControls.setVisibility(View.GONE);if(type.equals("series")&&episodes.length()==0){fetchEpisodesFallback();status("Epizódlista betöltése…");return;}JSONArray data=type.equals("tv")?channels:episodes;hidePanel();centerControls.setVisibility(View.GONE);panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);panel.setPadding(dp(20),dp(18),dp(18),dp(18));panel.setBackground(drawerBackground());LinearLayout head=new LinearLayout(this);head.setGravity(Gravity.CENTER_VERTICAL);TextView h=text(type.equals("tv")?"Csatornák":"Epizódok",22);h.setTypeface(null,1);head.addView(h,new LinearLayout.LayoutParams(0,-2,1));head.addView(button("Bezárás",v->hidePanel()));panel.addView(head);LinearLayout seasons=new LinearLayout(this);seasons.setPadding(0,dp(12),0,dp(12));ArrayList<Integer> seasonValues=new ArrayList<>();if(!type.equals("tv"))for(int i=0;i<data.length();i++){JSONObject e=data.optJSONObject(i);if(e!=null&&!seasonValues.contains(e.optInt("season",1)))seasonValues.add(e.optInt("season",1));}Collections.sort(seasonValues,(a,b)->a==0?1:b==0?-1:Integer.compare(a,b));int initialSeason=1;for(int n=0;n<seasonValues.size();n++){if(seasonValues.get(n)>0){initialSeason=seasonValues.get(n);break;}}if(!seasonEpisode.isEmpty()){Matcher currentSeason=Pattern.compile("S(\\d+)",Pattern.CASE_INSENSITIVE).matcher(seasonEpisode);if(currentSeason.find()){int parsed=Integer.parseInt(currentSeason.group(1));if(seasonValues.contains(parsed))initialSeason=parsed;}}final int[] active={initialSeason};ScrollView scroll=new ScrollView(this);LinearLayout rows=new LinearLayout(this);rows.setOrientation(LinearLayout.VERTICAL);Runnable render=()->{rows.removeAllViews();for(int i=0;i<data.length();i++){JSONObject item=data.optJSONObject(i);if(item==null||(!type.equals("tv")&&item.optInt("season",1)!=active[0]))continue;final JSONObject selected=item;String name=item.optString("title",item.optString("name","Epizód "+(i+1)));String desc=item.optString("overview",item.optString("description",""));String badge=type.equals("tv")?"ÉLŐ":"S"+item.optInt("season",1)+" E"+item.optInt("episode",i+1);LinearLayout card=new LinearLayout(this);card.setGravity(Gravity.CENTER_VERTICAL);card.setPadding(dp(10),dp(10),dp(10),dp(10));android.graphics.drawable.GradientDrawable bg=round(0xFF25262B,dp(16));if(item.optString("id").equals(currentEpisodeId))bg.setStroke(dp(2),Color.WHITE);card.setBackground(bg);LinearLayout.LayoutParams rp=new LinearLayout.LayoutParams(-1,-2);rp.bottomMargin=dp(10);rows.addView(card,rp);ImageView image=new ImageView(this);image.setScaleType(ImageView.ScaleType.CENTER_CROP);image.setBackground(round(0xFF383A40,dp(12)));String img=item.optString("thumbnail",item.optString("poster",item.optString("image","")));loadImage(image,img);card.addView(image,new LinearLayout.LayoutParams(dp(132),dp(86)));LinearLayout copy=new LinearLayout(this);copy.setOrientation(LinearLayout.VERTICAL);copy.setPadding(dp(12),0,0,0);copy.addView(text(badge,12));TextView nm=text(name,16);nm.setTypeface(null,1);copy.addView(nm);if(!desc.isEmpty())copy.addView(text(desc,12));card.addView(copy,new LinearLayout.LayoutParams(0,-2,1));card.setOnClickListener(v->{String id=selected.optString("id","");if(!id.isEmpty()){if(type.equals("series")){currentEpisodeId=id;seasonEpisode="S"+selected.optInt("season",1)+" E"+selected.optInt("episode",1);episodeTitle=name;}fetchStreams(type.equals("tv")?"tv":"series",id,name);}});}};if(type.equals("tv"))seasons.addView(pill("Összes csatorna",true));else for(int sn:seasonValues){TextView chip=pill(sn+". évad",sn==active[0]);chip.setOnClickListener(v->{active[0]=sn;seasons.removeAllViews();for(int val:seasonValues){TextView c=pill(val+". évad",val==active[0]);c.setOnClickListener(w->{active[0]=val;for(int z=0;z<seasons.getChildCount();z++){View child=seasons.getChildAt(z);if(child instanceof TextView)((TextView)child).setBackground(round(((TextView)child).getText().toString().startsWith(val+".")?Color.WHITE:0xFF292A30,dp(30)));}render.run();});seasons.addView(c);}render.run();});seasons.addView(chip);}panel.addView(seasons);scroll.addView(rows);panel.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));FrameLayout.LayoutParams p=new FrameLayout.LayoutParams((int)(getResources().getDisplayMetrics().widthPixels*.55),-1,Gravity.RIGHT);p.setMargins(0,dp(8),dp(8),dp(8));root.addView(panel,p);render.run();}

    private interface Select { void run(JSONObject item, int index); }
    private void showList(String heading,JSONArray data,Select select,boolean sourceList){hidePanel();centerControls.setVisibility(View.GONE);panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);panel.setPadding(dp(20),dp(18),dp(18),dp(18));panel.setBackground(drawerBackground());LinearLayout head=new LinearLayout(this);head.setGravity(Gravity.CENTER_VERTICAL);TextView h=text(heading,21);h.setTypeface(null,1);head.addView(h,new LinearLayout.LayoutParams(0,-2,1));head.addView(button("Bezárás",v->hidePanel()));panel.addView(head);LinearLayout filters=new LinearLayout(this);filters.setPadding(0,dp(12),0,dp(12));filters.addView(pill("Összes",true));if(sourceList)filters.addView(pill("FilmTár HU",false));panel.addView(filters);ScrollView scroll=new ScrollView(this);LinearLayout rows=new LinearLayout(this);rows.setOrientation(LinearLayout.VERTICAL);for(int i=0;i<data.length();i++){JSONObject item=data.optJSONObject(i);if(item==null)continue;final int ix=i;String name=item.optString("sourceName",item.optString("source",item.optString("name","Forrás "+(i+1))));String q=item.optString("quality",item.optString("resolution",""));String lang=item.optString("audio",item.optString("audioLanguage",""));String detail=item.optString("name",item.optString("title",""));if(detail.equalsIgnoreCase(name)||detail.equalsIgnoreCase(title))detail="";String note=name+(q.isEmpty()?"":" · "+q)+(lang.isEmpty()?"":" · "+lang);LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);card.setPadding(dp(14),dp(12),dp(14),dp(12));card.setBackground(round(ix==sourceIndex?0xFF35363B:0xFF25262B,dp(16)));LinearLayout.LayoutParams rp=new LinearLayout.LayoutParams(-1,-2);rp.bottomMargin=dp(10);rows.addView(card,rp);TextView n=text(note,15);n.setTypeface(null,1);card.addView(n);if(!detail.isEmpty())card.addView(text(detail,12));if(item.has("warning")||item.optJSONArray("warnings")!=null)card.addView(text("⚠ Közösségi feltöltés – lehet, hogy nem a jó videó",12));if(sourceList&&ix==sourceIndex){TextView active=pill("Lejátszás folyamatban",true);LinearLayout.LayoutParams ap=new LinearLayout.LayoutParams(-2,-2);ap.topMargin=dp(7);card.addView(active,ap);}card.setOnClickListener(v->select.run(item,ix));}scroll.addView(rows);panel.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));FrameLayout.LayoutParams p=new FrameLayout.LayoutParams((int)(getResources().getDisplayMetrics().widthPixels*.55),-1,Gravity.RIGHT);p.setMargins(0,dp(8),dp(8),dp(8));root.addView(panel,p);}

    private void fetchEpisodesFallback() {
        if (imdb.isEmpty() || episodes.length() > 0) return;
        io.execute(() -> {
            try {
                URL findUrl = new URL("https://api.themoviedb.org/3/find/" + Uri.encode(imdb) + "?api_key=" + TMDB_API_KEY + "&external_source=imdb_id&language=hu-HU");
                HttpURLConnection findConnection = (HttpURLConnection) findUrl.openConnection();
                findConnection.setConnectTimeout(12000); findConnection.setReadTimeout(15000);
                findConnection.setRequestProperty("User-Agent", "FilmTar/1.0");
                JSONObject findData = new JSONObject(read(findConnection.getInputStream()));
                JSONArray tvResults = findData.optJSONArray("tv_results");
                JSONObject tvResult = tvResults != null && tvResults.length() > 0 ? tvResults.optJSONObject(0) : null;
                String tvId = tvResult == null ? "" : tvResult.optString("id", "");
                JSONArray mapped = new JSONArray();
                if (!tvId.isEmpty()) {
                    URL detailUrl = new URL("https://api.themoviedb.org/3/tv/" + tvId + "?api_key=" + TMDB_API_KEY + "&language=hu-HU");
                    HttpURLConnection detailConnection = (HttpURLConnection) detailUrl.openConnection();
                    detailConnection.setConnectTimeout(12000); detailConnection.setReadTimeout(15000);
                    detailConnection.setRequestProperty("User-Agent", "FilmTar/1.0");
                    JSONObject detail = new JSONObject(read(detailConnection.getInputStream()));
                    JSONArray seasons = detail.optJSONArray("seasons");
                    if (seasons != null) for (int s = 0; s < seasons.length(); s++) {
                        JSONObject season = seasons.optJSONObject(s); if (season == null || season.optInt("episode_count") <= 0) continue;
                        int seasonNumber = season.optInt("season_number", 0);
                        URL seasonUrl = new URL("https://api.themoviedb.org/3/tv/" + tvId + "/season/" + seasonNumber + "?api_key=" + TMDB_API_KEY + "&language=hu-HU");
                        HttpURLConnection seasonConnection = (HttpURLConnection) seasonUrl.openConnection();
                        seasonConnection.setConnectTimeout(12000); seasonConnection.setReadTimeout(15000);
                        seasonConnection.setRequestProperty("User-Agent", "FilmTar/1.0");
                        JSONObject seasonData = new JSONObject(read(seasonConnection.getInputStream()));
                        JSONArray seasonEpisodes = seasonData.optJSONArray("episodes"); if (seasonEpisodes == null) continue;
                        for (int e = 0; e < seasonEpisodes.length(); e++) {
                            JSONObject video = seasonEpisodes.optJSONObject(e); if (video == null) continue;
                            int episodeNumber = video.optInt("episode_number", e + 1);
                            JSONObject episode = new JSONObject();
                            episode.put("id", imdb + ":" + seasonNumber + ":" + episodeNumber);
                            episode.put("title", video.optString("name", episodeNumber + ". rész"));
                            episode.put("season", seasonNumber); episode.put("episode", episodeNumber);
                            episode.put("overview", video.optString("overview", ""));
                            String still = video.optString("still_path", "");
                            episode.put("thumbnail", still.isEmpty() ? "" : "https://image.tmdb.org/t/p/w780" + still);
                            mapped.put(episode);
                        }
                    }
                }
                if (mapped.length() == 0) {
                    URL fallbackUrl = new URL(api + "/api/episodes?id=" + Uri.encode(imdb));
                    HttpURLConnection fallbackConnection = (HttpURLConnection) fallbackUrl.openConnection();
                    fallbackConnection.setConnectTimeout(12000); fallbackConnection.setReadTimeout(15000);
                    fallbackConnection.setRequestProperty("User-Agent", "FilmTar/1.0");
                    JSONObject fallback = new JSONObject(read(fallbackConnection.getInputStream()));
                    JSONObject seasons = fallback.optJSONObject("seasons");
                    if (seasons != null) {
                        Iterator<String> keys = seasons.keys();
                        while (keys.hasNext()) { String key = keys.next(); JSONArray values = seasons.optJSONArray(key); if (values == null) continue;
                            for (int e = 0; e < values.length(); e++) { JSONObject video = values.optJSONObject(e); if (video == null) continue;
                                JSONObject episode = new JSONObject(); episode.put("id", video.optString("id"));
                                episode.put("title", video.optString("name", video.optString("title", "Epizód " + (e + 1))));
                                episode.put("season", video.optInt("season", Integer.parseInt(key))); episode.put("episode", video.optInt("episode", e + 1));
                                episode.put("overview", video.optString("overview", video.optString("description", "")));
                                episode.put("thumbnail", video.optString("thumbnail", video.optString("poster", ""))); mapped.put(episode);
                            }
                        }
                    }
                }
                ui.post(() -> { if (mapped.length() > 0) { episodes = mapped; showEpisodes(); } else status("A magyar TMDB epizódlista nem érhető el."); });
            } catch (Exception e) { ui.post(() -> status("A magyar TMDB epizódlista lekérése sikertelen.")); }
        });
    }

    private void fetchStreams(String route, String id, String newTitle) {
        status("Források keresése…");
        io.execute(() -> {
            try {
                URL url=new URL(api+"/stream/"+route+"/"+Uri.encode(id)+".json"); HttpURLConnection c=(HttpURLConnection)url.openConnection();
                c.setConnectTimeout(15000); c.setReadTimeout(20000); c.setRequestProperty("Accept","application/json");
                JSONObject result=new JSONObject(read(c.getInputStream())); JSONArray found=result.optJSONArray("streams"); if(found==null) found=new JSONArray();
                JSONArray finalFound=found; ui.post(() -> { title=newTitle; type=route; sources=finalFound; sourceIndex=0; currentEpisodeId=id; if(infoBlock!=null&&infoBlock.getChildCount()>1){((TextView)infoBlock.getChildAt(0)).setText(title);((TextView)infoBlock.getChildAt(1)).setText(seasonEpisode.isEmpty()?releaseYear():seasonEpisode+(episodeTitle.isEmpty()?"":" • "+episodeTitle));} if(route.equals("series")){subtitles=new JSONArray();subtitleOriginals=new JSONArray();selectedSubtitleIndex=-1;fetchSubtitles();} if(sources.length()>0) playSource(0); else status("Nincs elérhető forrás."); });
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

    private String languageName(String raw) {
        String value = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
        if (value.equals("hu") || value.equals("hun") || value.contains("hungarian") || value.contains("magyar")) return "Magyar";
        if (value.equals("en") || value.equals("eng") || value.contains("english") || value.contains("angol")) return "Angol";
        if (value.isEmpty() || value.equals("und")) return "Egyéb";
        Locale locale = Locale.forLanguageTag(value.length() == 3 ? value.substring(0, 2) : value);
        String name = locale.getDisplayLanguage(new Locale("hu"));
        return name == null || name.trim().isEmpty() ? "Egyéb" : name.substring(0, 1).toUpperCase(new Locale("hu")) + name.substring(1);
    }

    private void showTracks() {
        hidePanel(); centerControls.setVisibility(View.GONE);
        panel = new LinearLayout(this); panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(20), dp(18), dp(18), dp(18)); panel.setBackground(drawerBackground());
        LinearLayout head = new LinearLayout(this); head.setGravity(Gravity.CENTER_VERTICAL);
        TextView heading = text("Feliratok", 22); heading.setTypeface(null, 1);
        head.addView(heading, new LinearLayout.LayoutParams(0, -2, 1));
        head.addView(button("Bezárás", v -> hidePanel())); panel.addView(head);
        TreeSet<String> available = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        boolean hasHu = false, hasEn = false;
        for (int i=0;i<subtitles.length();i++) {
            JSONObject sub=subtitles.optJSONObject(i); if(sub==null)continue;
            String name=languageName(sub.optString("lang",sub.optString("language","")));
            available.add(name); hasHu|=name.equals("Magyar"); hasEn|=name.equals("Angol");
        }
        if(player!=null) for(Tracks.Group group:player.getCurrentTracks().getGroups()) {
            if(group==null||group.getType()!=C.TRACK_TYPE_TEXT)continue;
            TrackGroup tg=group.getMediaTrackGroup(); if(tg==null)continue;
            for(int i=0;i<Math.min(group.length,tg.length);i++) try {
                Format f=tg.getFormat(i); if(f==null)continue;
                String name=languageName(f.language); available.add(name);
                hasHu|=name.equals("Magyar"); hasEn|=name.equals("Angol");
            } catch(RuntimeException ignored) {}
        }
        ArrayList<String> languageOptions=new ArrayList<>();
        languageOptions.add("Magyar"); languageOptions.add("Angol"); languageOptions.add("Nincs (Kikapcsolva)");
        for(String value:available) if(!value.equals("Magyar")&&!value.equals("Angol")&&!value.equals("Egyéb")) languageOptions.add(value);
        if(selectedSubtitleIndex>=0&&selectedSubtitleIndex<subtitles.length()) {
            JSONObject selected=subtitles.optJSONObject(selectedSubtitleIndex);
            if(selected!=null)selectedSubtitleLanguage=languageName(selected.optString("lang",selected.optString("language","")));
        } else if(hasHu)selectedSubtitleLanguage="Magyar";
        else if(hasEn)selectedSubtitleLanguage="Angol";
        else selectedSubtitleLanguage="Nincs (Kikapcsolva)";
        Spinner picker=new Spinner(this);
        ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_item,languageOptions);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        picker.setAdapter(adapter); picker.setSelection(Math.max(0,languageOptions.indexOf(selectedSubtitleLanguage)));
        picker.setBackground(round(0xFF292A30,dp(14)));picker.setPadding(dp(12),0,dp(42),0);
        FrameLayout pickerWrap=new FrameLayout(this);pickerWrap.addView(picker,new FrameLayout.LayoutParams(-1,dp(48)));
        TextView dropdownArrow=text("⌄",24);dropdownArrow.setGravity(Gravity.CENTER);dropdownArrow.setTextColor(Color.WHITE);
        FrameLayout.LayoutParams arrowParams=new FrameLayout.LayoutParams(dp(44),dp(48),Gravity.RIGHT|Gravity.CENTER_VERTICAL);pickerWrap.addView(dropdownArrow,arrowParams);
        dropdownArrow.setOnClickListener(v->picker.performClick());
        LinearLayout.LayoutParams sp=new LinearLayout.LayoutParams(-1,dp(48));sp.topMargin=dp(14);sp.bottomMargin=dp(12);panel.addView(pickerWrap,sp);
        ScrollView scroll=new ScrollView(this); LinearLayout rows=new LinearLayout(this);rows.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(rows);panel.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        Runnable render=()->{
            rows.removeAllViews();String wanted=String.valueOf(picker.getSelectedItem());
            if(wanted.equals("Nincs (Kikapcsolva)")){rows.addView(text("A felirat ki van kapcsolva.",14));return;}
            boolean found=false;
            for(int i=0;i<subtitles.length();i++){
                JSONObject sub=subtitles.optJSONObject(i);if(sub==null)continue;
                if(!wanted.equals(languageName(sub.optString("lang",sub.optString("language","")))))continue;
                found=true;final int index=i;
                String label=sub.optString("release",sub.optString("filename",sub.optString("name",sub.optString("title",sub.optString("label","")))));
                if(label.trim().isEmpty()){
                    String raw=sub.optString("url",sub.optString("uri",""));
                    try{label=Uri.parse(raw).getLastPathSegment();}catch(Exception ignored){}
                }
                if(label==null||label.trim().isEmpty())label="Felirat "+(index+1);
                TextView choice=pill(label,selectedSubtitleIndex==index);choice.setGravity(Gravity.CENTER_VERTICAL);choice.setMaxLines(3);
                LinearLayout.LayoutParams cp=new LinearLayout.LayoutParams(-1,-2);cp.bottomMargin=dp(8);rows.addView(choice,cp);
                choice.setOnClickListener(v->selectSubtitle(index));
            }
            if(player!=null)for(Tracks.Group group:player.getCurrentTracks().getGroups()){
                if(group==null||group.getType()!=C.TRACK_TYPE_TEXT)continue;
                TrackGroup tg=group.getMediaTrackGroup();if(tg==null)continue;
                for(int i=0;i<Math.min(group.length,tg.length);i++)try{
                    Format fmt=tg.getFormat(i);if(fmt==null||!wanted.equals(languageName(fmt.language)))continue;
                    found=true;final int trackIndex=i;
                    String label=fmt.label==null||fmt.label.trim().isEmpty()?"Beépített felirat":fmt.label;
                    TextView choice=pill(label+" · Beépített",group.isTrackSelected(i));choice.setGravity(Gravity.CENTER_VERTICAL);
                    LinearLayout.LayoutParams cp=new LinearLayout.LayoutParams(-1,-2);cp.bottomMargin=dp(8);rows.addView(choice,cp);
                    choice.setOnClickListener(v->{try{player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT,false).setOverrideForType(new TrackSelectionOverride(tg,Collections.singletonList(trackIndex))).build());hidePanel();}catch(Exception e){status("A beépített felirat nem választható.");}});
                }catch(RuntimeException ignored){}
            }
            if(!found)rows.addView(text("Ehhez a nyelvhez nem található feliratfájl.",14));
        };
        picker.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener(){
            @Override public void onItemSelected(AdapterView<?> parent,View view,int position,long id){
                selectedSubtitleLanguage=String.valueOf(parent.getItemAtPosition(position));
                if(selectedSubtitleLanguage.equals("Nincs (Kikapcsolva)")){selectedSubtitleIndex=-1;try{player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT,true).clearOverridesOfType(C.TRACK_TYPE_TEXT).build());}catch(Exception ignored){}}
                render.run();
            }
            @Override public void onNothingSelected(AdapterView<?> parent){}
        });
        LinearLayout timing=new LinearLayout(this);timing.setGravity(Gravity.CENTER);timing.setPadding(0,dp(10),0,0);
        TextView offset=text(String.format(Locale.ROOT,"%.1f mp",subtitleOffsetMs/1000.0),13);offset.setGravity(Gravity.CENTER);
        timing.addView(button("−0.5 mp",v->{subtitleOffsetMs-=500;offset.setText(String.format(Locale.ROOT,"%.1f mp",subtitleOffsetMs/1000.0));cacheSubtitleFiles();}));
        timing.addView(offset,new LinearLayout.LayoutParams(0,-2,1));
        timing.addView(button("0.0 mp",v->{subtitleOffsetMs=0;offset.setText("0.0 mp");cacheSubtitleFiles();}));
        timing.addView(button("+0.5 mp",v->{subtitleOffsetMs+=500;offset.setText(String.format(Locale.ROOT,"%.1f mp",subtitleOffsetMs/1000.0));cacheSubtitleFiles();}));panel.addView(timing);
        FrameLayout.LayoutParams p=new FrameLayout.LayoutParams((int)(getResources().getDisplayMetrics().widthPixels*.62),-1,Gravity.RIGHT);
        p.setMargins(0,dp(8),dp(8),dp(8));root.addView(panel,p);render.run();
    }

    private void selectSubtitle(int index){try{if(index<0||index>=subtitles.length())return;selectedSubtitleIndex=index;rebuildCurrentMedia();hidePanel();}catch(Exception e){status("A felirat nem választható.");}}
    private void rebuildCurrentMedia(){if(player==null||current==null)return;try{player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT,selectedSubtitleIndex<0).build());}catch(Exception ignored){}long position=Math.max(0,player.getCurrentPosition());boolean playing=player.getPlayWhenReady();try{String url=current.optString("url","");DefaultHttpDataSource.Factory http=new DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true).setDefaultRequestProperties(toHeaderMap(headers));DefaultDataSource.Factory data=new DefaultDataSource.Factory(this,http);MediaItem item=new MediaItem.Builder().setUri(Uri.parse(url)).setSubtitleConfigurations(subtitleConfigs()).build();boolean hls=type.equals("tv")||current.optBoolean("isLive",false)||url.toLowerCase(Locale.ROOT).contains("m3u8")||current.optString("type").contains("hls");player.setMediaSource(hls?new HlsMediaSource.Factory(data).createMediaSource(item):new ProgressiveMediaSource.Factory(data).createMediaSource(item));player.prepare();player.seekTo(position);player.setPlayWhenReady(playing);}catch(Exception e){status("A felirat alkalmazása nem sikerült.");}}
    private Map<String,String> toHeaderMap(JSONObject json){Map<String,String> map=new HashMap<>();if(json!=null){Iterator<String> it=json.keys();while(it.hasNext()){String k=it.next();map.put(k,json.optString(k));}}return map;}
    private void showAudioTracks() {
        try {
            if(player==null){status("A lejátszó még nem áll készen.");return;}
            ArrayList<String> labels=new ArrayList<>();ArrayList<TrackGroup> groups=new ArrayList<>();ArrayList<Integer> indices=new ArrayList<>();int selected=-1;
            Tracks tracks=player.getCurrentTracks();
            if(tracks!=null&&tracks.getGroups()!=null)for(Tracks.Group group:tracks.getGroups()){
                if(group==null||group.getType()!=C.TRACK_TYPE_AUDIO)continue;
                TrackGroup mediaGroup;try{mediaGroup=group.getMediaTrackGroup();}catch(RuntimeException ignored){continue;}
                if(mediaGroup==null)continue;
                int count=Math.min(group.length,mediaGroup.length);
                for(int i=0;i<count;i++)try{
                    Format format=mediaGroup.getFormat(i);if(format==null)continue;
                    String language=format.language==null||format.language.trim().isEmpty()?"Ismeretlen nyelv":languageName(format.language);
                    String label=format.label==null||format.label.trim().isEmpty()?language:format.label;
                    String mime=format.sampleMimeType==null?"":format.sampleMimeType.replace("audio/","").toUpperCase(Locale.ROOT);
                    labels.add(label+(mime.isEmpty()?"":" · "+mime));groups.add(mediaGroup);indices.add(i);
                    if(group.isTrackSelected(i))selected=labels.size()-1;
                }catch(RuntimeException ignored){}
            }
            if(labels.size()<=1){
                String message=labels.isEmpty()?"Alapértelmezett hangsáv":"Alapértelmezett hangsáv\n"+labels.get(0);
                new AlertDialog.Builder(this).setTitle("Hangsáv").setMessage(message).setPositiveButton("Rendben",null).show();return;
            }
            new AlertDialog.Builder(this).setTitle("Hangsáv").setSingleChoiceItems(labels.toArray(new String[0]),Math.max(0,selected),(dialog,which)->{
                try{
                    if(which<0||which>=groups.size()||player==null)return;
                    TrackGroup group=groups.get(which);int track=indices.get(which);
                    if(group==null||track<0||track>=group.length)return;
                    player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_AUDIO,false).setOverrideForType(new TrackSelectionOverride(group,Collections.singletonList(track))).build());
                    dialog.dismiss();
                }catch(Exception e){status("A hangsáv nem váltható.");}
            }).setNegativeButton("Bezárás",null).show();
        }catch(Exception e){status("A hangsávlista nem érhető el.");}
    }

    private void toggleMore(){if(extraActions!=null){controlsRow.removeView(extraActions);extraActions=null;expanded=false;if(collapseButton!=null)collapseButton.setText("‹");return;}expanded=true;if(collapseButton!=null)collapseButton.setText("›");extraActions=new LinearLayout(this);extraActions.setGravity(Gravity.CENTER_VERTICAL);extraActions.addView(iconButton(R.drawable.ic_external,v->external(),40));controlsRow.addView(extraActions,Math.max(0,controlsRow.getChildCount()-1));}


    private String formatBitrate(int value){if(value<=0)return "Ismeretlen";return value>=1000000?String.format(Locale.ROOT,"%.1f Mbps",value/1000000f):Math.round(value/1000f)+" kbps";}
    private void showStreamInfo(){
        if(infoOverlay!=null){root.removeView(infoOverlay);infoOverlay=null;return;}
        infoOverlay=new FrameLayout(this);infoOverlay.setBackgroundColor(0xAA08090D);infoOverlay.setClickable(true);infoOverlay.setOnClickListener(v->{root.removeView(infoOverlay);infoOverlay=null;});
        LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);card.setPadding(dp(22),dp(18),dp(22),dp(18));card.setBackground(round(0xD916171D,dp(18)));card.setOnClickListener(v->{});
        ScrollView scroll=new ScrollView(this);scroll.addView(card);
        TextView sourceHead=text("FORRÁS",13);sourceHead.setTextColor(0xFFAAAAAA);sourceHead.setTypeface(null,1);card.addView(sourceHead);
        LinearLayout sourceRow=new LinearLayout(this);sourceRow.setGravity(Gravity.CENTER_VERTICAL);sourceRow.addView(pill("HU",true));LinearLayout sourceCopy=new LinearLayout(this);sourceCopy.setOrientation(LinearLayout.VERTICAL);sourceCopy.setPadding(dp(12),0,0,0);TextView provider=text("FilmTár HU",18);provider.setTypeface(null,1);sourceCopy.addView(provider);String sourceName=current.optString("sourceName",current.optString("source","Magyar stream"));sourceCopy.addView(text(sourceName,14));sourceRow.addView(sourceCopy);card.addView(sourceRow);
        String quality=current.optString("quality",current.optString("resolution",""));String audio=current.optString("audio",current.optString("audioLanguage",""));card.addView(text(title+(quality.isEmpty()?"":" · "+quality)+(audio.isEmpty()?"":" · "+audio),13));
        addInfoSection(card,"Lejátszómotor");card.addView(text("ExoPlayer",17));
        Format vf=null,af=null;if(player!=null)for(Tracks.Group group:player.getCurrentTracks().getGroups()){if(group==null)continue;TrackGroup tg=group.getMediaTrackGroup();if(tg==null)continue;for(int i=0;i<Math.min(group.length,tg.length);i++)try{Format f=tg.getFormat(i);if(f!=null&&group.isTrackSelected(i)){if(group.getType()==C.TRACK_TYPE_VIDEO)vf=f;else if(group.getType()==C.TRACK_TYPE_AUDIO)af=f;}}catch(Exception ignored){}}
        addInfoSection(card,"VIDEÓ");card.addView(text("Kódek     "+codecName(vf),15));int w=vf==null?0:vf.width,h=vf==null?0:vf.height;card.addView(text("Felbontás     "+(w>0&&h>0?w+" × "+h+" ("+h+"p)":"Ismeretlen"),15));card.addView(text("Képkockasebesség (FPS)     "+(vf!=null&&vf.frameRate>0?String.format(Locale.ROOT,"%.2f",vf.frameRate):"Ismeretlen"),15));card.addView(text("Bitráta     "+formatBitrate(vf==null?-1:vf.averageBitrate),15));
        addInfoSection(card,"HANG");card.addView(text("Kódek     "+codecName(af),15));int ch=af==null?0:af.channelCount;card.addView(text("Csatornák     "+(ch>=6?"5.1":ch==2?"Stereo":ch==1?"Mono":"Ismeretlen"),15));int rate=af==null?0:af.sampleRate;card.addView(text("Mintavételi frekvencia     "+(rate>0?(rate/1000)+" kHz":"Ismeretlen"),15));card.addView(text("Nyelv     "+(af==null?"Ismeretlen":languageName(af.language)),15));
        FrameLayout.LayoutParams cp=new FrameLayout.LayoutParams((int)(getResources().getDisplayMetrics().widthPixels*.43),-1,Gravity.LEFT);cp.setMargins(dp(10),dp(10),0,dp(10));infoOverlay.addView(scroll,cp);root.addView(infoOverlay,new FrameLayout.LayoutParams(-1,-1));
    }
    private void addInfoSection(LinearLayout parent,String label){TextView heading=text(label,13);heading.setTextColor(0xFFAAAAAA);heading.setTypeface(null,1);LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.topMargin=dp(16);parent.addView(heading,p);}
    private String codecName(Format f){if(f==null||f.sampleMimeType==null)return "Ismeretlen";String m=f.sampleMimeType.toLowerCase(Locale.ROOT);if(m.contains("avc"))return "AVC";if(m.contains("hevc")||m.contains("h265"))return "HEVC";if(m.contains("av01"))return "AV1";if(m.contains("mp4a"))return "AAC";if(m.contains("ac3"))return "AC3";if(m.contains("eac3"))return "E-AC3";return m.replace("video/","").replace("audio/","").toUpperCase(Locale.ROOT);}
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

    private int languageRank(JSONObject s){String l=s.optString("lang",s.optString("language","")).toLowerCase(Locale.ROOT);return l.equals("hu")||l.equals("hun")||l.contains("hungarian")?0:l.equals("en")||l.equals("eng")?2:1;}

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
                ui.post(()->{if(local.length()>0){subtitles=local;subtitleOriginals=originals;rebuildCurrentMedia();status("Felirat-időzítés: "+(subtitleOffsetMs/1000.0)+" mp");}});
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

    private void fetchSubtitles(){if(imdb.isEmpty()){status("Ehhez a tartalomhoz nincs IMDb-azonosító.");return;}io.execute(()->{try{String path=type.equals("series")?"series":"movie";if(type.equals("series")){Matcher m=Pattern.compile("S(\\d+)\\s*E(\\d+)",Pattern.CASE_INSENSITIVE).matcher(seasonEpisode);if(m.find())path+="/"+imdb+":"+m.group(1)+":"+m.group(2);else path+="/"+Uri.encode(imdb);}else path+="/"+Uri.encode(imdb);URL url=new URL("https://opensubtitles-v3.strem.io/subtitles/"+path+".json");HttpURLConnection c=(HttpURLConnection)url.openConnection();c.setConnectTimeout(12000);c.setReadTimeout(15000);c.setRequestProperty("User-Agent","FilmTar/1.0");c.setRequestProperty("Accept","application/json");JSONObject response=new JSONObject(read(c.getInputStream()));JSONArray found=response.optJSONArray("subtitles");if(found==null)found=new JSONArray();ArrayList<JSONObject> ordered=new ArrayList<>();for(int i=0;i<found.length();i++){JSONObject entry=found.optJSONObject(i);if(entry!=null&&entry.optString("url",entry.optString("uri","")).startsWith("http"))ordered.add(entry);}ordered.sort((a,b)->Integer.compare(languageRank(a),languageRank(b)));JSONArray result=new JSONArray();for(JSONObject entry:ordered)result.put(entry);ui.post(()->{if(result.length()>0){subtitleOriginals=result;subtitles=result;selectedSubtitleIndex=-1;for(int n=0;n<result.length();n++){JSONObject sub=result.optJSONObject(n);if(sub!=null&&languageName(sub.optString("lang",sub.optString("language",""))).equals("Magyar")){selectedSubtitleIndex=n;break;}}if(selectedSubtitleIndex<0)for(int n=0;n<result.length();n++){JSONObject sub=result.optJSONObject(n);if(sub!=null&&languageName(sub.optString("lang",sub.optString("language",""))).equals("Angol")){selectedSubtitleIndex=n;break;}}rebuildCurrentMedia();showTracks();status("Feliratok betöltve: "+result.length());}else status("Nem található külső felirat.");});}catch(Exception e){ui.post(()->status("A feliratlekérés sikertelen."));}});}

    private String read(InputStream in)throws Exception{BufferedReader r=new BufferedReader(new InputStreamReader(in,StandardCharsets.UTF_8));StringBuilder b=new StringBuilder();String l;while((l=r.readLine())!=null)b.append(l).append("\n");r.close();return b.toString();}
    private String releaseYear(){String year=current.optString("year",current.optString("releaseYear",current.optString("releaseInfo","")));Matcher m=Pattern.compile("(19|20)\\d{2}").matcher(year);if(m.find())return m.group();return "";}
    private final Runnable hideAspectHud=()->{if(aspectHud!=null)aspectHud.animate().alpha(0f).setDuration(250).withEndAction(()->{if(aspectHud!=null)aspectHud.setVisibility(View.GONE);}).start();};
    private void cycleResize(){
        String[] labels={"Illesztés","Nagyítás","Kitöltés","16:9","4:3","Eredeti"};aspectIndex=(aspectIndex+1)%labels.length;float ratio=0f;
        switch(aspectIndex){case 0:resize=AspectRatioFrameLayout.RESIZE_MODE_FIT;break;case 1:resize=AspectRatioFrameLayout.RESIZE_MODE_ZOOM;break;case 2:resize=AspectRatioFrameLayout.RESIZE_MODE_FILL;break;case 3:resize=AspectRatioFrameLayout.RESIZE_MODE_FIT;ratio=16f/9f;break;case 4:resize=AspectRatioFrameLayout.RESIZE_MODE_FIT;ratio=4f/3f;break;default:resize=AspectRatioFrameLayout.RESIZE_MODE_FIT;ratio=0f;break;}
        view.setResizeMode(resize);try{View child=view.getChildAt(0);if(child instanceof AspectRatioFrameLayout)((AspectRatioFrameLayout)child).setAspectRatio(ratio);}catch(Exception ignored){}
        if(aspectHud==null){aspectHud=new FrameLayout(this);aspectHudText=text("",20);aspectHudText.setTypeface(null,1);aspectHudText.setGravity(Gravity.CENTER);aspectHud.addView(aspectHudText,new FrameLayout.LayoutParams(-1,-1));FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(dp(280),dp(54),Gravity.TOP|Gravity.CENTER_HORIZONTAL);p.topMargin=dp(34);root.addView(aspectHud,p);}
        ui.removeCallbacks(hideAspectHud);aspectHudText.setText(labels[aspectIndex]);aspectHud.setVisibility(View.VISIBLE);aspectHud.setAlpha(1f);ui.postDelayed(hideAspectHud,1500);
    }
    private void speed(){
        if(speedOverlay!=null){root.removeView(speedOverlay);speedOverlay=null;return;}
        speedOverlay=new FrameLayout(this);speedOverlay.setBackgroundColor(Color.TRANSPARENT);speedOverlay.setClickable(true);speedOverlay.setOnClickListener(v->{if(speedOverlay!=null){root.removeView(speedOverlay);speedOverlay=null;}});
        LinearLayout capsule=new LinearLayout(this);capsule.setGravity(Gravity.CENTER);capsule.setPadding(dp(10),dp(8),dp(10),dp(8));capsule.setBackground(round(0xE615151C,dp(20)));capsule.setOnClickListener(v->{});
        float[] values={.75f,1f,1.25f,1.5f,1.75f,2f};
        for(float value:values){String label=String.format(Locale.ROOT,"%.2f",value).replace('.',',')+"×";TextView option=pill(label,Math.abs(activeSpeed-value)<.001f);LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-2,-2);p.leftMargin=dp(3);p.rightMargin=dp(3);capsule.addView(option,p);option.setOnClickListener(v->{activeSpeed=value;if(player!=null)player.setPlaybackSpeed(value);root.removeView(speedOverlay);speedOverlay=null;});}
        FrameLayout.LayoutParams cp=new FrameLayout.LayoutParams(-2,-2,Gravity.BOTTOM|Gravity.LEFT);cp.leftMargin=dp(18);cp.bottomMargin=dp(76);speedOverlay.addView(capsule,cp);root.addView(speedOverlay,new FrameLayout.LayoutParams(-1,-1));
    }
    private void toggleLock(){locked=!locked;top.setVisibility(locked?View.GONE:View.VISIBLE);bottom.setVisibility(locked?View.GONE:View.VISIBLE);centerControls.setVisibility(locked?View.GONE:View.VISIBLE);if(locked)ui.removeCallbacks(hideControls);else revealControls();}
    private void revealControls(){if(top==null||bottom==null||locked)return;top.setVisibility(View.VISIBLE);bottom.setVisibility(View.VISIBLE);centerControls.setVisibility(View.VISIBLE);ui.removeCallbacks(hideControls);ui.postDelayed(hideControls,5000);}

    private void hideControlsNow(){ui.removeCallbacks(hideControls);top.setVisibility(View.GONE);bottom.setVisibility(View.GONE);centerControls.setVisibility(View.GONE);infoBlock.setVisibility(View.GONE);if(aspectHud!=null)aspectHud.setVisibility(View.GONE);}
    private void showSeekFeedback(long delta){if(seekFeedback==null){seekFeedback=text("",24);seekFeedback.setTypeface(null,1);seekFeedback.setGravity(Gravity.CENTER);seekFeedback.setBackground(round(0x99000000,dp(40)));FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(dp(150),dp(70),Gravity.CENTER);root.addView(seekFeedback,p);}seekFeedback.setText((delta<0?"−10 mp":"＋10 mp"));seekFeedback.setAlpha(1f);seekFeedback.setScaleX(.85f);seekFeedback.setScaleY(.85f);seekFeedback.animate().scaleX(1f).scaleY(1f).alpha(0f).setDuration(650).start();}
    private void adjustBrightness(float dy,MotionEvent first){WindowManager.LayoutParams p=getWindow().getAttributes();float base=p.screenBrightness<0?.5f:p.screenBrightness;p.screenBrightness=Math.max(.05f,Math.min(1f,base-dy/gestureLayer.getHeight()));getWindow().setAttributes(p);showGestureHud("Fényerő",p.screenBrightness,true);}
    private void adjustVolume(float dy,MotionEvent first){AudioManager a=(AudioManager)getSystemService(Context.AUDIO_SERVICE);if(a==null)return;int max=Math.max(1,a.getStreamMaxVolume(AudioManager.STREAM_MUSIC));int value=Math.max(0,Math.min(max,a.getStreamVolume(AudioManager.STREAM_MUSIC)-Math.round(dy/gestureLayer.getHeight()*max)));a.setStreamVolume(AudioManager.STREAM_MUSIC,value,0);showGestureHud("Hangerő",value/(float)max,false);}
    private void showGestureHud(String label,float value,boolean left){if(gestureHud==null){gestureHud=new FrameLayout(this);gestureHud.setPadding(dp(10),dp(10),dp(10),dp(10));gestureHud.setBackground(round(0xCC111111,dp(18)));LinearLayout content=new LinearLayout(this);content.setGravity(Gravity.CENTER);content.setOrientation(LinearLayout.VERTICAL);gestureHudLabel=text("",12);gestureHudLabel.setTypeface(null,1);content.addView(gestureHudLabel);FrameLayout track=new FrameLayout(this);track.setBackground(round(0x66FFFFFF,dp(8)));LinearLayout.LayoutParams tp=new LinearLayout.LayoutParams(dp(10),dp(112));tp.topMargin=dp(8);content.addView(track,tp);gestureHudFill=new View(this);gestureHudFill.setBackground(round(Color.WHITE,dp(8)));FrameLayout.LayoutParams fp=new FrameLayout.LayoutParams(-1,dp(56),Gravity.BOTTOM);track.addView(gestureHudFill,fp);gestureHud.addView(content,new FrameLayout.LayoutParams(-1,-1));FrameLayout.LayoutParams hp=new FrameLayout.LayoutParams(dp(62),dp(158),left?Gravity.LEFT|Gravity.CENTER_VERTICAL:Gravity.RIGHT|Gravity.CENTER_VERTICAL);hp.leftMargin=dp(22);hp.rightMargin=dp(22);root.addView(gestureHud,hp);}gestureHudLabel.setText(label+" "+Math.round(value*100)+"%");FrameLayout track=(FrameLayout)((LinearLayout)gestureHud.getChildAt(0)).getChildAt(1);FrameLayout.LayoutParams fp=(FrameLayout.LayoutParams)gestureHudFill.getLayoutParams();fp.height=Math.max(dp(2),Math.round(dp(112)*Math.max(0,Math.min(1,value))));fp.gravity=Gravity.BOTTOM;gestureHudFill.setLayoutParams(fp);gestureHud.setAlpha(1f);gestureHud.animate().cancel();gestureHud.animate().alpha(0f).setStartDelay(450).setDuration(650).start();}

    private void external(){
        try{Intent i=new Intent(Intent.ACTION_VIEW);i.setDataAndType(Uri.parse(current.optString("url")),"video/*");i.putExtra(Intent.EXTRA_TITLE,title);
            ArrayList<String> pairs=new ArrayList<>();Iterator<String> k=headers.keys();while(k.hasNext()){String key=k.next();pairs.add(key);pairs.add(headers.optString(key));}
            i.putExtra("headers",pairs.toArray(new String[0]));i.putExtra("http-headers",pairs.toArray(new String[0]));
            if(subtitleOriginals.length()>0){JSONObject s=subtitleOriginals.optJSONObject(0);if(s!=null)i.putExtra("subs",new String[]{s.optString("url")});}
            startActivity(Intent.createChooser(i,"Külső lejátszó"));
        }catch(Exception e){status("Külső lejátszó nem indítható.");}
    }

    private void status(String message){if(message==null)return;if(clock!=null&&message.length()>0&&!message.equals(" ")){clock.setContentDescription(message);}}
    private android.graphics.drawable.GradientDrawable drawerBackground(){android.graphics.drawable.GradientDrawable d=new android.graphics.drawable.GradientDrawable();d.setColor(0xF21A1B20);d.setCornerRadii(new float[]{dp(24),dp(24),dp(8),dp(8),dp(8),dp(8),dp(24),dp(24)});return d;}
    private void hidePanel(){if(panel!=null){root.removeView(panel);panel=null;if(!locked)revealControls();}}
    @Override public void onBackPressed(){if(panel!=null)hidePanel();else if(expanded)expanded=false;else finish();}
    @Override public void onWindowFocusChanged(boolean hasFocus){super.onWindowFocusChanged(hasFocus);if(hasFocus)enterImmersive();}
    @Override protected void onDestroy(){ui.removeCallbacks(ticker);ui.removeCallbacks(hideControls);persistProgress();if(player!=null){player.release();player=null;}io.shutdownNow();getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);super.onDestroy();}

}