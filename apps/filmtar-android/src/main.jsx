import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { rankFallbackSources } from "@filmtar/core";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style as StatusBarStyle } from "@capacitor/status-bar";
import { NativePlayer } from "@filmtar/native-player";
import { ExternalPlayer } from "@filmtar/native-player";
import {
  AlertTriangle, ArrowLeft, CalendarDays, Check, ChevronDown, ChevronRight,
  Clapperboard, Clock3, ExternalLink, Film, Home, Info, ListVideo, Play,
  Search, Settings as SettingsIcon, Subtitles, Tv, Volume2, X
} from "lucide-react";
import "./style.css";

const API_BASE = "https://tv-kafcbd.vercel.app";
const TMDB_API_KEY = "ffe7ef8916c61835264d2df68276ddc2";

async function tmdbRequest(path) {
  const response = await fetch("https://api.themoviedb.org/3" + path + (path.includes("?") ? "&" : "?") + "api_key=" + TMDB_API_KEY);
  if (!response.ok) throw new Error("TMDB HTTP " + response.status);
  return response.json();
}
async function tmdbExternalId(type, tmdbId) {
  try { const data = await tmdbRequest("/" + (type === "series" ? "tv" : "movie") + "/" + tmdbId + "/external_ids"); return data.imdb_id || ""; }
  catch { return ""; }
}
async function loadHungarianProviderCatalog(provider, type) {
  const route = type === "series" ? "tv" : "movie";
  const query = "?language=hu-HU&watch_region=HU&with_watch_providers=" + encodeURIComponent(provider.tmdbIds) + "&sort_by=popularity.desc&include_adult=false&page=1";
  const data = await tmdbRequest("/discover/" + route + query);
  const mapped = await Promise.all((data.results || []).map(async entry => {
    const imdbId = await tmdbExternalId(type, entry.id); if (!imdbId) return null;
    const date = type === "series" ? entry.first_air_date : entry.release_date;
    return { id: imdbId, imdb_id: imdbId, tmdbId: entry.id, type, name: entry.title || entry.name || "",
      poster: entry.poster_path ? "https://image.tmdb.org/t/p/w500" + entry.poster_path : "",
      background: entry.backdrop_path ? "https://image.tmdb.org/t/p/w780" + entry.backdrop_path : "",
      description: entry.overview || "", year: date || "", releaseInfo: date || "" };
  }));
  return mapped.filter(entry => entry && entry.name && entry.poster);
}
async function loadHungarianTmdbDetails(imdbId, type) {
  if (!imdbId || !/^tt[0-9]+$/.test(imdbId)) return null;
  const found = await tmdbRequest("/find/" + encodeURIComponent(imdbId) + "?external_source=imdb_id&language=hu-HU");
  const candidate = type === "series" ? found.tv_results?.[0] : found.movie_results?.[0];
  if (!candidate?.id) return null;
  const detail = await tmdbRequest("/" + (type === "series" ? "tv" : "movie") + "/" + candidate.id + "?language=hu-HU");
  return { ...detail, tmdbId: candidate.id };
}
async function loadHungarianTmdbSimilar(tmdbId, type) {
  if (!tmdbId) return [];
  const route = type === "series" ? "tv" : "movie";
  const data = await tmdbRequest("/" + route + "/" + tmdbId + "/similar?language=hu-HU&page=1");
  const mapped = await Promise.all((data.results || []).slice(0, 18).map(async entry => {
    const imdbId = await tmdbExternalId(type, entry.id); if (!imdbId) return null;
    const date = type === "series" ? entry.first_air_date : entry.release_date;
    return { id: imdbId, imdb_id: imdbId, tmdbId: entry.id, type, name: entry.title || entry.name || "",
      poster: entry.poster_path ? "https://image.tmdb.org/t/p/w500" + entry.poster_path : "",
      background: entry.backdrop_path ? "https://image.tmdb.org/t/p/w780" + entry.backdrop_path : "",
      description: entry.overview || "", year: date || "", releaseInfo: date || "" };
  }));
  return mapped.filter(entry => entry && entry.name && entry.poster).slice(0, 12);
}

async function loadHungarianTmdbEpisodes(imdbId) {
  if (!imdbId || !/^tt\d+$/.test(imdbId)) return [];
  const findUrl = "https://api.themoviedb.org/3/find/" + encodeURIComponent(imdbId) +
    "?api_key=" + TMDB_API_KEY + "&external_source=imdb_id&language=hu-HU";
  const findResponse = await fetch(findUrl);
  if (!findResponse.ok) return [];
  const findData = await findResponse.json();
  const tvId = findData.tv_results?.[0]?.id;
  if (!tvId) return [];
  const detailResponse = await fetch("https://api.themoviedb.org/3/tv/" + tvId + "?api_key=" + TMDB_API_KEY + "&language=hu-HU");
  if (!detailResponse.ok) return [];
  const detail = await detailResponse.json();
  const seasons = (detail.seasons || []).filter(season => Number(season.episode_count) > 0);
  const loaded = await Promise.all(seasons.map(async season => {
    try {
      const response = await fetch("https://api.themoviedb.org/3/tv/" + tvId + "/season/" + season.season_number + "?api_key=" + TMDB_API_KEY + "&language=hu-HU");
      if (!response.ok) return [];
      const data = await response.json();
      return (data.episodes || []).map(video => ({
        id: imdbId + ":" + season.season_number + ":" + video.episode_number,
        title: video.name || video.episode_number + ". rész",
        name: video.name || video.episode_number + ". rész",
        season: Number(video.season_number ?? season.season_number) || 0,
        episode: Number(video.episode_number) || 1,
        overview: video.overview || "",
        thumbnail: video.still_path ? "https://image.tmdb.org/t/p/w780" + video.still_path : ""
      }));
    } catch { return []; }
  }));
  return loaded.flat();
}
const LIVE_CATEGORIES = [
  ["hu-live-orszagos", "Országos"],
  ["hu-live-film", "Film és sorozat"],
  ["hu-live-doksi", "Dokumentum"],
  ["hu-live-sport", "Sport és zene"],
  ["hu-live-gyerek", "Gyerek"],
  ["hu-live-helyi", "Helyi TV"]
];
const STREAMING_PROVIDERS = [
  { id: 8, name: "Netflix", tmdbIds: "8", logo: "https://image.tmdb.org/t/p/original/wwemzKWzjKYJFfCeiB57q3r4Bcm.svg" },
  { id: 1899, name: "HBO Max", tmdbIds: "1899|384", logo: "https://image.tmdb.org/t/p/original/nmU0UMDJB3dRRQSTUqawzF2Od1a.svg" },
  { id: 337, name: "Disney+", tmdbIds: "337", logo: "https://image.tmdb.org/t/p/original/gJ8ejPvSys2f1v2g5q81m6c6M0S.svg", white: true },
  { id: 119, name: "Prime Video", tmdbIds: "119", logo: "https://image.tmdb.org/t/p/original/emthp39XA2YScoYL1p0sdbAH2WA.svg" },
  { id: 1773, name: "SkyShowtime", tmdbIds: "1773", logo: "https://image.tmdb.org/t/p/original/u7dwMceEbjxd1N3IJ9XN40C1l7K.svg", white: true },
  { id: 350, name: "Apple TV+", tmdbIds: "350", logo: "https://image.tmdb.org/t/p/original/4KAy34EHvRM25Ih8wb82AuGU7zJ.svg", white: true }
];
const MEDIAKLIKK_IDS = [
  "mediaklikk-live-m4", "mediaklikk-live-m4plus", "mediaklikk-live-m1",
  "mediaklikk-live-m2", "mediaklikk-live-m5", "mediaklikk-live-duna",
  "mediaklikk-live-dunaworld"
];
const FALLBACK_POSTER = "https://images.metahub.space/poster/medium/tt0133093/img";

function readContinueWatching() {
  try {
    const raw = window.localStorage.getItem("filmtar-continue-watching");
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(entry =>
      entry && typeof entry === "object" &&
      typeof entry.id === "string" && entry.id.length > 0 &&
      entry.item && typeof entry.item === "object"
    ).slice(0, 12);
  } catch {
    return [];
  }
}

function readSavedPlayback(item) {
  if (!item) return null;
  const ids = new Set([item.id, item.imdb_id, item.imdbId].filter(Boolean).map(String));
  return readContinueWatching().find(entry => ids.has(String(entry.id)) || ids.has(String(entry.item?.id)) || ids.has(String(entry.item?.imdb_id))) || null;
}
function formatResumeTime(milliseconds) {
  const total = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}

function parsePlaybackEntry(entry) {
  try {
    const value = typeof entry === "string" ? JSON.parse(entry) : entry;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (typeof value.id !== "string" || !value.id || typeof value.name !== "string" || !value.name) return null;
    return value;
  } catch {
    return null;
  }
}

async function safeNativeCall(method, ...args) {
  try {
    if (typeof method !== "function") return null;
    return await method(...args);
  } catch (error) {
    console.warn("FilmTár natív hívás sikertelen:", error);
    return null;
  }
}

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, info: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    this.setState({ info });
    console.error("FilmTár renderelési hiba:", error, info);
  }
  clearAndReload = () => {
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch (error) {
      console.warn("A helyi adatok törlése nem sikerült:", error);
    }
    try { window.location.reload(); } catch (error) { console.error(error); }
  };
  copyError = async () => {
    const message = [this.state.error?.stack || this.state.error?.message || String(this.state.error), this.state.info?.componentStack || ""].join("\\n\\n");
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(message);
      else {
        const field = document.createElement("textarea");
        field.value = message;
        document.body.appendChild(field);
        field.select();
        document.execCommand("copy");
        field.remove();
      }
    } catch (error) {
      console.error("A hiba másolása nem sikerült:", error);
    }
  };
  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error?.stack || this.state.error?.message || String(this.state.error);
    return (
      <main role="alert" style={{ minHeight: "100vh", boxSizing: "border-box", padding: "32px 22px", background: "#090a0e", color: "#fff", fontFamily: "system-ui,sans-serif" }}>
        <h1 style={{ color: "#e50914" }}>A FilmTár hibába ütközött</h1>
        <p>Az alkalmazás nem tudott elindulni. A hiba részletei:</p>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: 14, borderRadius: 8, background: "#191a20", color: "#ffd1d1", fontSize: 12 }}>{message}</pre>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <button onClick={this.clearAndReload} style={{ padding: "12px 16px", border: 0, borderRadius: 8, background: "#e50914", color: "#fff", fontWeight: 700 }}>Helyi adatok törlése és újratöltés</button>
          <button onClick={this.copyError} style={{ padding: "12px 16px", border: "1px solid #777", borderRadius: 8, background: "#222", color: "#fff" }}>Hiba másolása</button>
        </div>
      </main>
    );
  }
}

const clean = value => String(value || "").replace(/<[^>]*>/g, "").trim();
const isLiveItem = item => Boolean(item && (
  item.type === "tv" || item.type === "channel" ||
  item.behaviorHints?.isLive ||
  String(item.id || "").startsWith("onlinestream-live-") ||
  String(item.id || "").startsWith("mediaklikk-live-")
));
const imageFor = item => item?.background || item?.poster || FALLBACK_POSTER;
const yearFor = item => String(item?.releaseInfo || item?.year || "").slice(0, 4);
const genreList = item => (item?.genres || item?.categories || [])
  .map(value => typeof value === "string" ? value : value?.name)
  .filter(Boolean)
  .slice(0, 5);
const hasWarning = stream => Boolean(
  stream?.warning || stream?.warnings?.length ||
  stream?.matchDetails?.warning || stream?.matchDetails?.warnings?.length ||
  stream?.matchDetails?.warningText || /⚠️|ellenőrizendő|figyelmeztetés/i.test(String(stream?.title || ""))
);
const sourceQuality = stream => {
  const value = stream?.quality || stream?.resolution || stream?.name || stream?.title || "";
  const match = String(value).match(/(2160|1440|1080|720|576|540|480|360)\s*p?/i);
  return match ? match[1] + "p" : (stream?.quality || "HD");
};
const qualityScore = stream => Number((String(sourceQuality(stream)).match(/\d+/) || [0])[0]);
const providerFor = (stream, isLive = false) => {
  const text = [stream?.source, stream?.sourceName, stream?.name, stream?.title].join(" ").toLowerCase();
  if (/mediaklikk|mtva|mtv[aá]/.test(text)) return "mediaklikk";
  if (/onlinestream|grade.?tv|iptv|közvetlen/.test(text)) return "onlinestream";
  return isLive ? "onlinestream" : (stream?.sourceName || stream?.source || "egyéb");
};
const audioLabel = stream => stream?.audio || stream?.audioLanguage || stream?.language || stream?.behaviorHints?.audioLanguage || "";
const audioBadgeLabel = (stream, live) => { const label = audioLabel(stream); if (!label) return live ? "Élő hang" : "Szinkron"; return /magyar|hungarian|^hu$/i.test(String(label)) ? "Szinkron" : label; };
const hasSubtitle = stream => Boolean(
  stream?.subtitles || stream?.subtitle || stream?.subtitleUrl ||
  stream?.behaviorHints?.subtitles?.length
);
const resolveStreamUrl = value => {
  if (!value) return "";
  try { return new URL(String(value), API_BASE + "/").toString(); }
  catch { return ""; }
};
const requestHeaders = stream => {
  const raw = {
    ...(stream?.headers || {}),
    ...(stream?.requestHeaders || {}),
    ...(stream?.behaviorHints?.proxyHeaders?.request || {})
  };
  const headers = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined && value !== null && String(value).trim()) headers[key] = String(value);
  }
  if (!Object.keys(headers).some(key => key.toLowerCase() === "user-agent")) {
    headers["User-Agent"] = navigator.userAgent || "Mozilla/5.0 (Linux; Android) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
  }
  return headers;
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function api(path) {
  const response = await fetch(API_BASE + path, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}
async function catalog(type, id, params = "") {
  const result = await api("/catalog/" + type + "/" + encodeURIComponent(id) + ".json" + params);
  return (result.metas || []).map(item => isLiveItem(item) ? { ...item, type: "tv" } : item);
}
function sortedSources(list, mediaType) {
  const sourceOrder = rankFallbackSources(mediaType || "movie");
  return [...(list || [])]
    .filter(stream => resolveStreamUrl(stream.url))
    .map(stream => ({ ...stream, url: resolveStreamUrl(stream.url) }))
    .sort((a, b) => {
      const warningDiff = Number(hasWarning(a)) - Number(hasWarning(b));
      if (warningDiff) return warningDiff;
      const scoreDiff = (Number(b.matchScore) || 0) - (Number(a.matchScore) || 0);
      if (scoreDiff) return scoreDiff;
      const qualityDiff = qualityScore(b) - qualityScore(a);
      if (qualityDiff) return qualityDiff;
      const aIndex = sourceOrder.indexOf(a.source);
      const bIndex = sourceOrder.indexOf(b.source);
      return (aIndex < 0 ? 999 : aIndex) - (bIndex < 0 ? 999 : bIndex);
    });
}

function Poster({ item, onOpen }) {
  return (
    <button className="poster-card" onClick={() => onOpen(item)} aria-label={clean(item.name)}>
      <span className="poster-art">
        <img loading="lazy" src={imageFor(item)} onError={event => { event.currentTarget.src = FALLBACK_POSTER; }} />
        {isLiveItem(item) && <span className="live-tag">ÉLŐ</span>}
      </span>
      <strong>{clean(item.name)}</strong>
      <small>{isLiveItem(item) ? "Élő televízió" : yearFor(item)}</small>
    </button>
  );
}
function Shelf({ title, items, onOpen, icon: Icon }) {
  if (!items?.length) return null;
  return (
    <section className="catalog-shelf">
      <div className="shelf-heading">
        <h2>{Icon && <Icon size={18} />} {title}</h2>
        
      </div>
      <div className="poster-rail">
        {items.map((item, index) => <Poster key={item.id || title + index} item={item} onOpen={onOpen} />)}
      </div>
    </section>
  );
}
function Badge({ children, tone = "neutral" }) {
  if (!children) return null;
  return <span className={"meta-badge " + tone}>{children}</span>;
}

function App() {
  const [tab, setTab] = useState("home");
  const [heroIndex, setHeroIndex] = useState(0);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [favorites, setFavorites] = useState(() => { try { const value = JSON.parse(localStorage.getItem("filmtar-favorites") || "[]"); return Array.isArray(value) ? value.filter(id => typeof id === "string") : []; } catch { return []; } });
  const [continueWatching, setContinueWatching] = useState(readContinueWatching);
  const [online, setOnline] = useState(false);
  const [catalogs, setCatalogs] = useState({});
  const [streamingProvider, setStreamingProvider] = useState(null);
  const [streamingFilter, setStreamingFilter] = useState("all");
  const [similarItems, setSimilarItems] = useState([]);
  const [savedPlayback, setSavedPlayback] = useState(null);
  const [streamingMovies, setStreamingMovies] = useState([]);
  const [streamingSeries, setStreamingSeries] = useState([]);
  const [streamingBusy, setStreamingBusy] = useState(false);
  const [streamingError, setStreamingError] = useState("");
  const [liveChannels, setLiveChannels] = useState([]);
  const [liveCategory, setLiveCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [item, setItem] = useState(null);
  const [meta, setMeta] = useState(null);
  const [streams, setStreams] = useState([]);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [episodes, setEpisodes] = useState([]);
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sourcesBusy, setSourcesBusy] = useState(false);
  const [error, setError] = useState("");
  const [queue, setQueue] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [player, setPlayer] = useState(null);
  const [playerError, setPlayerError] = useState("");
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const playbackAttemptRef = useRef(0);
  const detailLoadRef = useRef(0);
  const resumePositionRef = useRef(0);

  const native = (() => { try { return Boolean(Capacitor.isNativePlatform?.()); } catch { return false; } })();
  const live = isLiveItem(item || meta);
  const filteredLive = useMemo(() => liveChannels.filter(channel => {
    const matchesCategory = liveCategory === "all" || channel.category === liveCategory;
    const matchesQuery = !query || clean(channel.name).toLocaleLowerCase("hu").includes(query.toLocaleLowerCase("hu"));
    return matchesCategory && matchesQuery;
  }), [liveChannels, liveCategory, query]);
  const heroItems = useMemo(() => (catalogs.trendingMovies || []).filter(entry => entry?.background || entry?.poster).slice(0,7), [catalogs.trendingMovies]);
  const heroItem = heroItems[heroIndex] || catalogs.trendingMovies?.[0] || null;
  useEffect(() => { if(heroItems.length<2)return undefined; const timer=setInterval(()=>setHeroIndex(index=>(index+1)%heroItems.length),7000); return ()=>clearInterval(timer); }, [heroItems.length]);
  const popularSeries = useMemo(() => { const seen=new Set(); const excluded=/magyar népmesék|mézga|frakk|kukori|kotkoda|pom-pom|dr\. bubó|süsü|nagy ho-ho-horgász|ho-ho-horgász/i; return (catalogs.popularSeries || []).filter(entry => { const id=entry?.id || entry?.name; if(!id || seen.has(id) || excluded.test(String(entry?.name || ""))) return false; seen.add(id); const genres=(entry.genres || []).map(genre=>typeof genre==="string"?genre:genre?.name||"").join(" ").toLowerCase(); return !/animation|children|family|rajzfilm|gyerek/.test(genres); }); }, [catalogs.popularSeries]);
  const visibleSources = useMemo(() => streams.filter(stream => {
    if (sourceFilter === "all") return true;
    return providerFor(stream, live) === sourceFilter;
  }), [streams, sourceFilter]);

  useEffect(() => {
    if (!native || typeof NativePlayer.getLastPlayback !== "function") return;
    Promise.resolve().then(() => safeNativeCall(NativePlayer.getLastPlayback.bind(NativePlayer))).then(result => {
      const saved = parsePlaybackEntry(result?.entry);
      if (!saved) return;
      const resumeItem = { id: saved.id, name: saved.name, poster: saved.poster, background: saved.background, description: saved.description, type: saved.type, imdb_id: saved.imdb_id };
      const entry = { id: saved.id, item: resumeItem, positionMs: Number(saved.positionMs)||0, durationMs: Number(saved.durationMs)||0, progress: Number(saved.progress)||0, remaining: Number(saved.remaining)||0, seasonEpisode: saved.seasonEpisode || "", episodeTitle: saved.episodeTitle || "", completed: Boolean(saved.completed) };
      setContinueWatching(previous => { const next = [entry, ...previous.filter(value => value.id !== entry.id)].slice(0,12); try { localStorage.setItem("filmtar-continue-watching", JSON.stringify(next)); } catch {} return next; });
    }).catch(() => {});
  }, [native]);

  useEffect(() => {
    if (!native) return;
    void safeNativeCall(StatusBar.setOverlaysWebView?.bind(StatusBar), { overlay: true });
    void safeNativeCall(StatusBar.setStyle?.bind(StatusBar), { style: StatusBarStyle.Light });
    void safeNativeCall(StatusBar.setBackgroundColor?.bind(StatusBar), { color: "#00000000" });
  }, [native]);

  useEffect(() => {
    if (!native) return undefined;
    const refreshProgress = () => {
      if (typeof NativePlayer.getLastPlayback !== "function") return;
      Promise.resolve().then(() => safeNativeCall(NativePlayer.getLastPlayback.bind(NativePlayer))).then(result => {
        const saved=parsePlaybackEntry(result?.entry);
        if (!saved) return;
        const resumeItem={id:saved.id,name:saved.name,poster:saved.poster,background:saved.background,description:saved.description,type:saved.type,imdb_id:saved.imdb_id};
        const entry={id:saved.id,item:resumeItem,positionMs:Number(saved.positionMs)||0,durationMs:Number(saved.durationMs)||0,progress:Number(saved.progress)||0,remaining:Number(saved.remaining)||0,seasonEpisode:saved.seasonEpisode||"",episodeTitle:saved.episodeTitle||"",completed:Boolean(saved.completed)};
        setContinueWatching(previous=>{const next=[entry,...previous.filter(value=>value.id!==entry.id)].slice(0,12);try{localStorage.setItem("filmtar-continue-watching",JSON.stringify(next));}catch{}return next;});
      }).catch(()=>{});
    };
    const restoreWebScreen = () => {
      setTab(isLiveItem(item) ? "live" : "detail");
      setPlayer(null);
      setPlayerError("");
      refreshProgress();
    };
    window.addEventListener("focus", restoreWebScreen);
    document.addEventListener("resume", restoreWebScreen);
    return () => {
      window.removeEventListener("focus", restoreWebScreen);
      document.removeEventListener("resume", restoreWebScreen);
    };
  }, [native, item]);

  useEffect(() => {
    let active = true;
    const requests = [
      ["trendingMovies", catalog("movie", "hu-trending-movies")],
      ["popularSeries", catalog("series", "hu-popular-series")],
      ["hungarianMovies", catalog("movie", "hu-hungarian-movies")],
      ["classicSeries", catalog("series", "hu-mediaklikk-classics")],
      ["actionMovies", catalog("movie", "hu-popular-movies", "?genre=action")],
      ["sciFiMovies", catalog("movie", "hu-popular-movies", "?genre=scifi")],
      ["comedyMovies", catalog("movie", "hu-popular-movies", "?genre=comedy")]
    ];
    Promise.all([
      api("/api/health").catch(() => ({ status: "offline" })),
      ...requests.map(([, promise]) => promise.catch(() => [])),
      ...LIVE_CATEGORIES.map(([id]) => catalog("movie", id).catch(() => [])),
      ...MEDIAKLIKK_IDS.map(id => api("/meta/tv/" + encodeURIComponent(id) + ".json").catch(() => null))
    ]).then(values => {
      if (!active) return;
      const health = values[0];
      setOnline(health.status === "ok");
      const nextCatalogs = {};
      requests.forEach(([key], index) => { nextCatalogs[key] = values[index + 1] || []; });
      setCatalogs(nextCatalogs);
      const categoryStart = 1 + requests.length;
      const onlineChannels = values.slice(categoryStart, categoryStart + LIVE_CATEGORIES.length).flatMap((channels, index) => channels.map(channel => ({ ...channel, category: LIVE_CATEGORIES[index][0] })));
      const mediaStart = categoryStart + LIVE_CATEGORIES.length;
      const officialChannels = values.slice(mediaStart).map(result => result?.meta).filter(Boolean).map(channel => ({ ...channel, category: channel.id.includes("m4") ? "hu-live-sport" : "hu-live-orszagos" }));
      const unique = new Map();
      [...onlineChannels, ...officialChannels].forEach(channel => {
        if (channel?.id) unique.set(channel.id, { ...channel, type: "tv", behaviorHints: { ...(channel.behaviorHints || {}), isLive: true } });
      });
      setLiveChannels([...unique.values()]);
    }).catch(() => { if (active) setOnline(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!query.trim() || tab !== "search") {
      setSearchResults([]);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setSearchBusy(true);
      try {
        const results = await catalog("movie", "hu-unified-search", "?search=" + encodeURIComponent(query.trim()));
        if (active) setSearchResults(results);
      } catch {
        if (active) setSearchResults([]);
      } finally {
        if (active) setSearchBusy(false);
      }
    }, 280);
    return () => { active = false; clearTimeout(timer); };
  }, [query, tab]);

  const openStreamingCatalog = useCallback(async provider => {
    setStreamingProvider(provider);
    setStreamingFilter("all");
    setStreamingMovies([]);
    setStreamingSeries([]);
    setStreamingError("");
    setStreamingBusy(true);
    setTab("streaming");
    try {
      const [movies, series] = await Promise.all([
        loadHungarianProviderCatalog(provider, "movie"),
        loadHungarianProviderCatalog(provider, "series")
      ]);
      setStreamingMovies(movies);
      setStreamingSeries(series);
      if (!movies.length && !series.length) setStreamingError("Ehhez a szolgáltatóhoz jelenleg nincs elérhető magyar katalógustartalom.");
    } catch (failure) {
      setStreamingError("A TMDB katalógus betöltése nem sikerült: " + failure.message);
    } finally {
      setStreamingBusy(false);
    }
  }, []);

  const openItem = useCallback(async selected => {
    const selectedItem = isLiveItem(selected) ? { ...selected, type: "tv" } : selected;
    setItem(selectedItem);
    setMeta(selectedItem);
    setStreams([]);
    setPlayer(null);
    setQueue([]);
    setCurrentIndex(0);
    setEpisodes([]);
    setEpisode(null);
    setSimilarItems([]);
    const saved = readSavedPlayback(selectedItem);
    setSavedPlayback(saved);
    resumePositionRef.current = saved && !saved.completed ? Number(saved.positionMs) || 0 : 0;
    setSourceFilter("all");
    setError("");
    setTab("detail");
    setBusy(true);
    const requestId = ++detailLoadRef.current;
    const streamType = isLiveItem(selectedItem) ? "tv" : (selectedItem.type || "movie");
    if (streamType !== "series") {
      setSourcesBusy(true);
      api("/stream/" + streamType + "/" + encodeURIComponent(selectedItem.id) + ".json")
        .then(result => { if (detailLoadRef.current === requestId) setStreams(sortedSources(result.streams || [], streamType)); })
        .catch(failure => { if (detailLoadRef.current === requestId) setError("A forráslekérés sikertelen: " + failure.message); })
        .finally(() => { if (detailLoadRef.current === requestId) setSourcesBusy(false); });
    } else {
      setSourcesBusy(false);
    }
    try {
      const type = isLiveItem(selectedItem) ? "tv" : (selectedItem.type || "movie");
      const result = await api("/meta/" + type + "/" + encodeURIComponent(selectedItem.id) + ".json");
      let details = result.meta || selectedItem;
      const imdbId = String(details.imdb_id || details.imdbId || selectedItem.imdb_id || selectedItem.id || "").match(/tt[0-9]+/)?.[0] || "";
      let localized = null;
      try { localized = await loadHungarianTmdbDetails(imdbId, type); } catch (tmdbError) { console.warn("TMDB magyar adatlap nem érhető el:", tmdbError); }
      if (localized) {
        details = { ...details, name: localized.title || localized.name || details.name,
          description: localized.overview || details.description,
          year: localized.release_date || localized.first_air_date || details.year,
          releaseInfo: localized.release_date || localized.first_air_date || details.releaseInfo,
          poster: localized.poster_path ? "https://image.tmdb.org/t/p/w500" + localized.poster_path : details.poster,
          background: localized.backdrop_path ? "https://image.tmdb.org/t/p/w780" + localized.backdrop_path : details.background,
          genres: localized.genres || details.genres, seasons: localized.seasons || details.seasons,
          tmdbId: localized.tmdbId || details.tmdbId };
      }
      setMeta(details);
      try {
        const similar = await loadHungarianTmdbSimilar(details.tmdbId, type);
        if (detailLoadRef.current === requestId) setSimilarItems(similar.filter(entry => entry.id !== selectedItem.id));
      } catch (similarError) { console.warn("Hasonló tartalmak betöltése sikertelen:", similarError); }
      let videos = details.videos || [];
      if (type === "series") {
        const imdbId = String(details.imdb_id || details.imdbId || selectedItem.imdb_id || selectedItem.id || "").match(/tt\d+/)?.[0] || selectedItem.id;
        try {
          let tmdbEpisodes = [];
          try { tmdbEpisodes = await loadHungarianTmdbEpisodes(imdbId); } catch (tmdbError) {
            console.warn("TMDB epizódlekérés sikertelen, szerveroldali tartalék következik:", tmdbError);
          }
          if (tmdbEpisodes.length) videos = tmdbEpisodes;
          else {
            const episodeData = await api("/api/episodes?id=" + encodeURIComponent(imdbId));
            if (episodeData?.seasons && typeof episodeData.seasons === "object") {
            const localized = Object.entries(episodeData.seasons).flatMap(([seasonNumber, seasonEpisodes]) =>
              (Array.isArray(seasonEpisodes) ? seasonEpisodes : []).map(video => ({
                id: video.id || imdbId + ":" + seasonNumber + ":" + video.episode,
                title: video.name || video.title || "Epizód " + video.episode,
                name: video.name || video.title || "Epizód " + video.episode,
                season: Number(video.season ?? seasonNumber) || 1,
                episode: Number(video.episode) || 1,
                overview: video.overview || video.description || "",
                thumbnail: video.thumbnail || video.poster || ""
              }))
            );
              if (localized.length) videos = localized;
            }
          }
        } catch (episodeError) {
          console.warn("Magyar TMDB epizódadatok nem érhetők el:", episodeError);
        }
      }
      setEpisodes(videos);
      const realSeasons = videos.map(video => Number(video.season) || 1).filter(number => number > 0);
      if (realSeasons.length) setSeason(realSeasons.includes(1) ? 1 : Math.min(...realSeasons));
      if (type === "series" && saved?.seasonEpisode) {
        const match = String(saved.seasonEpisode).match(/S([0-9]+)[ ]*E([0-9]+)/i);
        if (match) {
          const savedSeason = Number(match[1]), savedEpisodeNumber = Number(match[2]);
          const savedIndex = videos.findIndex(video => Number(video.season || 1) === savedSeason && Number(video.episode) === savedEpisodeNumber);
          let targetIndex = savedIndex;
          if (saved.completed && savedIndex >= 0) targetIndex = Math.min(savedIndex + 1, videos.length - 1);
          const target = videos[targetIndex];
          if (target) { setEpisode(target); setSeason(Number(target.season) || 1); if (saved.completed) resumePositionRef.current = 0; }
        }
      }
    } catch (failure) {
      setError("Az adatlap részleteit nem sikerült betölteni: " + failure.message);
    } finally {
      setBusy(false);
    }
  }, []);

  const loadStreams = useCallback(async (selected = item, selectedEpisode = episode) => {
    if (!selected?.id) return [];
    setBusy(true);
    setSourcesBusy(true);
    setError("");
    try {
      const type = isLiveItem(selected) ? "tv" : (selected.type === "series" ? "series" : "movie");
      const streamId = selectedEpisode?.id || selected.id;
      const result = await api("/stream/" + type + "/" + encodeURIComponent(streamId) + ".json");
      const list = sortedSources(result.streams || [], type);
      setStreams(list);
      setSourceFilter("all");
      if (!list.length) setError("Ehhez a címhez jelenleg nem érkezett lejátszható forrás.");
      return list;
    } catch (failure) {
      setStreams([]);
      setError("A forráslekérés sikertelen: " + failure.message);
      return [];
    } finally {
      setBusy(false);
      setSourcesBusy(false);
    }
  }, [item, episode]);

  const startPlayback = useCallback((selectedStream, available = streams) => {
    if (!selectedStream?.url) return;
    const ordered = sortedSources(available, live ? "tv" : (item?.type || "movie"));
    const selectedUrl = resolveStreamUrl(selectedStream.url);
    const index = Math.max(0, ordered.findIndex(stream => stream.url === selectedUrl));
    const selected = ordered[index] || { ...selectedStream, url: selectedUrl };
    const nextQueue = ordered.length ? ordered : [selected];
    setQueue(nextQueue);
    setCurrentIndex(index);
    setPlayer(selected);
    setPlayerError("");
    playbackAttemptRef.current += 1;
    setTab("player");
  }, [streams, live, item]);

  const playBest = useCallback(async () => {
    let selectedEpisode = episode;
    if (item?.type === "series" && !selectedEpisode) {
      selectedEpisode = episodes.find(video => Number(video.season || 1) === 1 && Number(video.episode) === 1) || episodes[0] || null;
      if (selectedEpisode) setEpisode(selectedEpisode);
    }
    const list = streams.length ? streams : await loadStreams(item, selectedEpisode);
    if (!list.length) return;
    const cleanList = list.filter(stream => !hasWarning(stream));
    const selected = cleanList[0] || list[0];
    const currentId = String(item?.id || meta?.id || "");
    const historyEntry = { id: currentId, item: { ...(meta || item), id: currentId, name: clean(meta?.name || item?.name || "FilmTár") },
      positionMs: resumePositionRef.current, durationMs: Number(savedPlayback?.durationMs) || 0,
      progress: Number(savedPlayback?.progress) || 0, remaining: Number(savedPlayback?.remaining) || 0,
      seasonEpisode: selectedEpisode ? "S" + (selectedEpisode.season || 1) + " E" + (selectedEpisode.episode || 1) : "",
      episodeTitle: selectedEpisode?.title || selectedEpisode?.name || "", completed: false };
    setContinueWatching(previous => { const next=[historyEntry,...previous.filter(entry=>entry.id!==currentId)].slice(0,12);try{localStorage.setItem("filmtar-continue-watching",JSON.stringify(next));}catch{}return next; });
    startPlayback(selected, list);
  }, [loadStreams, item, meta, episode, episodes, startPlayback, streams, savedPlayback]);

  const advanceSource = useCallback(async () => {
    const nextIndex = currentIndex + 1;
    if (nextIndex >= queue.length) {
      setPlayerError("A további források sem indultak el. Válassz másik forrást a listából.");
      return;
    }
    setCurrentIndex(nextIndex);
    setPlayer(queue[nextIndex]);
    setPlayerError("Az előző forrás nem indult el; próbálom a következőt.");
    playbackAttemptRef.current += 1;
  }, [currentIndex, queue, native]);

  useEffect(() => {
    if (tab !== "player" || !player?.url) return undefined;
    let cancelled = false;
    let movedForward = false;
    const headers = requestHeaders(player);
    const title = clean(meta?.name || item?.name || "FilmTár");
    const failover = async message => {
      if (cancelled || movedForward) return;
      movedForward = true;
      setPlayerError(message || "A stream nem indult el; következő forrás…");
      const nextIndex = currentIndex + 1;
      if (nextIndex >= queue.length) {
        setPlayerError("A forrás nem indult el, és nincs több kipróbálható forrás.");
        return;
      }
      if (!cancelled) {
        setCurrentIndex(nextIndex);
        setPlayer(queue[nextIndex]);
      }
    };

    if (native) {
      (async () => {
        try {
          const nativeSources = queue.map(stream => ({
            ...stream,
            url: resolveStreamUrl(stream.url),
            headers: requestHeaders(stream),
            isLive: live
          }));
          const streamSubtitles = (player.subtitles || player.behaviorHints?.subtitles || [])
            .filter(subtitle => subtitle && (subtitle.url || subtitle.uri))
            .map(subtitle => ({ ...subtitle, url: subtitle.url || subtitle.uri, lang: subtitle.lang || subtitle.language || "und" }));
          await NativePlayer.open({
            url: player.url,
            title,
            posterUrl: imageFor(meta || item),
            overview: clean(episode?.overview || episode?.description || meta?.description || item?.description || ""),
            episodeTitle: clean(episode?.title || episode?.name || ""),
            seasonEpisode: episode ? `S${episode.season || 1} E${episode.episode || ""}` : "",
            apiBase: API_BASE,
            imdbId: String(meta?.imdb_id || meta?.imdbId || item?.imdb_id || item?.id || "").match(/tt\d+/)?.[0] || "",
            mediaType: live ? "tv" : (item?.type || "movie"),
            sourceIndex: currentIndex,
            sources: nativeSources,
            episodes: episodes,
            channels: liveChannels,
            subtitles: streamSubtitles,
            itemId: item?.id || "",
            currentEpisodeId: episode?.id || "",
            resumePositionMs: resumePositionRef.current
          });
          resumePositionRef.current = 0;
          if (!cancelled) setPlayerError("");
        } catch (failure) {
          if (!cancelled) await failover("Natív ExoPlayer-hiba: " + failure.message);
        }
      })();
      return () => { cancelled = true; };
    }

    const video = videoRef.current;
    if (!video) return undefined;
    const onPlaying = () => setPlayerError("");
    const onError = () => { failover("A böngészős lejátszó hibát jelzett; következő forrás…"); };
    const onLoadedMetadata = () => {
      if (resumePositionRef.current > 0 && Number.isFinite(video.duration) && resumePositionRef.current < video.duration * 1000 - 30000) {
        video.currentTime = resumePositionRef.current / 1000; resumePositionRef.current = 0;
      }
    };
    const onTimeUpdate = () => {
      const total=Number(video.duration), current=Number(video.currentTime);
      if(!Number.isFinite(total)||total<60||!Number.isFinite(current))return;
      const id=item?.id||meta?.id||player?.url;if(!id)return;
      const entry={id,item:{...(meta||item),id,name:clean(meta?.name||item?.name||"FilmTár"),background:imageFor(meta||item)},
        positionMs:Math.round(current*1000),durationMs:Math.round(total*1000),
        progress:Math.max(1,Math.min(100,Math.round(current/total*100))),
        remaining:Math.max(0,Math.ceil((total-current)/60)),
        seasonEpisode:episode?"S"+(episode.season||1)+" E"+(episode.episode||1):"",
        episodeTitle:episode?.title||episode?.name||"",completed:current>=total-45};
      setSavedPlayback(entry);
      setContinueWatching(previous=>{const next=[entry,...previous.filter(value=>value.id!==id)].slice(0,12);try{localStorage.setItem("filmtar-continue-watching",JSON.stringify(next));}catch{}return next;});
    };
    video.addEventListener("playing", onPlaying);
    video.addEventListener("error", onError);
    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("timeupdate", onTimeUpdate);
    const startupTimer = setTimeout(() => {
      if (video.readyState < 2) failover("A stream 8 másodperc alatt nem indult el; következő forrás…");
    }, 8000);
    (async () => {
      try {
        if (/\.m3u8(?:$|[?#])/i.test(player.url)) {
          const module = await import("https://cdn.jsdelivr.net/npm/hls.js@1.6.13/+esm");
          const Hls = module.default;
          if (Hls.isSupported()) {
            hlsRef.current = new Hls({ xhrSetup: xhr => {
              Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
            }});
            hlsRef.current.loadSource(player.url);
            hlsRef.current.attachMedia(video);
            hlsRef.current.on(Hls.Events.ERROR, (_, data) => {
              if (data.fatal) failover("HLS lejátszási hiba; következő forrás…");
            });
          } else if (!Object.keys(headers).some(key => key.toLowerCase() === "referer")) {
            video.src = player.url;
          } else {
            throw new Error("A böngésző nem tudja biztosítani a szükséges Referer-fejlécet.");
          }
        } else if (Object.keys(headers).some(key => key.toLowerCase() === "referer")) {
          throw new Error("Referer-fejléces streamhez natív Android-lejátszó szükséges.");
        } else {
          video.src = player.url;
        }
        await video.play().catch(() => {});
      } catch (failure) {
        await failover("Lejátszási hiba: " + failure.message);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(startupTimer);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("error", onError);
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("timeupdate", onTimeUpdate);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [tab, player, currentIndex, queue, native, meta, item, live, episodes, liveChannels, episode]);

  const closePlayer = async () => {
    setTab(isLiveItem(item) ? "live" : "detail");
    setPlayer(null);
    setPlayerError("");
  };
  const openExternal = async () => {
    let target = player;
    if (!target?.url) {
      if (item?.type === "series" && !episode) { setError("A külső lejátszáshoz előbb válassz epizódot."); return; }
      const list = streams.length ? streams : await loadStreams(item, episode);
      target = list.find(stream => !hasWarning(stream)) || list[0];
    }
    if (!target?.url) return;
    try {
      const headers = requestHeaders(target);
      if (Capacitor.getPlatform() === "android") {
        const subtitleList = target.subtitles || target.behaviorHints?.subtitles || [];
        const selectedSubtitle = subtitleList.find(subtitle => /^(hu|hun|hungarian)$/i.test(String(subtitle.lang || subtitle.language || ""))) || subtitleList[0];
        await ExternalPlayer.open({ url: target.url, title: clean(meta?.name || item?.name || "FilmTár"), headers, subtitleUrl: selectedSubtitle?.url || selectedSubtitle?.uri || "" });
      } else {
        window.open(target.url, "_blank", "noopener,noreferrer");
      }
    } catch (failure) {
      setPlayerError("A külső lejátszó nem indítható: " + (failure?.message || failure));
    }
  };
  const chooseEpisode = async selectedEpisode => {
    setEpisode(selectedEpisode);
    const list = await loadStreams(item, selectedEpisode);
    if (list.length) {
      const cleanList = list.filter(stream => !hasWarning(stream));
      startPlayback(cleanList[0] || list[0], list);
    }
  };
  const showSources = async () => {
    if (!streams.length && !sourcesBusy) await loadStreams(item, episode);
    document.getElementById("source-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const filteredStreamingMovies = streamingFilter === "series" ? [] : streamingMovies;
  const filteredStreamingSeries = streamingFilter === "movies" ? [] : streamingSeries;
  const liveGroups = useMemo(() => LIVE_CATEGORIES.map(([id, name]) => ({
    id, name, items: liveChannels.filter(channel => channel.category === id)
  })), [liveChannels]);

  return (
    <div className="app-shell">
      {tab !== "home" && tab !== "detail" && <header className="topbar">
        <button className="brand" onClick={() => setTab("home")} aria-label="FilmTár főoldal">Film<span>Tár</span></button>
        <div className="topbar-right"><button className="icon-button" onClick={() => { setTab("search"); setQuery(""); }} aria-label="Keresés"><Search size={20} /></button></div>
      </header>}

      {tab === "home" && (
        <main className="home-view">
          <div className="home-brandbar"><button className="brand" onClick={() => setTab("home")} aria-label="FilmTár főoldal">Film<span>Tár</span></button><button className="home-search" onClick={() => { setTab("search"); setQuery(""); }} aria-label="Keresés"><Search size={22}/></button></div>
          <section className="featured-hero hero-carousel" style={{ backgroundImage: "linear-gradient(0deg,#090a0e 0%,rgba(5,6,9,.25) 55%,rgba(5,6,9,.18) 100%),linear-gradient(90deg,rgba(5,6,9,.3),transparent 65%),url(" + (heroItem?.background || imageFor(heroItem)) + ")" }}>
            <div className="hero-copy">
              <span className="eyebrow"><span className="red-dot" /> KIEMELT TARTALOM</span>
              <h1>{clean(heroItem?.name || "A következő kedvenced")}</h1>
              <div className="hero-rating">{heroItem?.imdbRating ? <span>★ IMDb {heroItem.imdbRating}</span> : <span>FILMTÁR AJÁNLÓ</span>} {yearFor(heroItem) && <span>{yearFor(heroItem)}</span>}</div>
              <p>{clean(heroItem?.description || "Válogatott magyar filmek és sorozatok.")}</p>
              <div className="hero-actions">
                <button className="primary-button" onClick={() => heroItem && openItem(heroItem)}><Play size={17} fill="currentColor" /> Lejátszás</button>
                <button className="secondary-button" onClick={() => heroItem && openItem(heroItem)}><Info size={17} /> Adatlap</button>
              </div>
            </div>
            <div className="hero-dots">{heroItems.map((entry,index)=><button key={entry.id || index} aria-label={"Kiemelt "+(index+1)} className={index===heroIndex?"active":""} onClick={()=>setHeroIndex(index)} />)}</div>
          </section>
          {continueWatching.length > 0 && <section className="continue-shelf"><div className="shelf-heading"><h2>Nézés folytatása</h2></div><div className="continue-rail">{continueWatching.map(entry=><button className="continue-card" key={entry.id} onClick={()=>{resumePositionRef.current=entry.positionMs||0;openItem(entry.item);}}><img src={imageFor(entry.item)} onError={event=>{event.currentTarget.src=FALLBACK_POSTER;}}/><span className="continue-left">{entry.remaining} perc van hátra</span><span className="continue-progress"><i style={{width:entry.progress+"%"}} /></span><strong>{clean(entry.item?.name)}</strong></button>)}</div></section>}
          <div className="provider-rail" aria-label="Streaming szolgáltatók">
            {STREAMING_PROVIDERS.map(provider => (
              <button type="button" className="provider-logo" key={provider.id}
                aria-label={provider.name + " katalógus megnyitása"}
                onClick={() => openStreamingCatalog(provider)}>
                <img alt={provider.name} src={provider.logo} style={provider.white ? { filter: "brightness(0) invert(1)" } : undefined} />
              </button>
            ))}
          </div>
          <div className="home-shelves">
            <Shelf title="Felkapott filmek" items={catalogs.trendingMovies} onOpen={openItem} icon={Film} />
            <Shelf title="Népszerű sorozatok" items={popularSeries} onOpen={openItem} icon={Tv} />
            <Shelf title="Magyar klasszikusok" items={catalogs.hungarianMovies} onOpen={openItem} icon={Clapperboard} />
            <Shelf title="Akció és kaland" items={catalogs.actionMovies} onOpen={openItem} icon={Play} />
            <Shelf title="Sci-fi és fantasy" items={catalogs.sciFiMovies} onOpen={openItem} icon={Film} />
            <Shelf title="Vígjátékok" items={catalogs.comedyMovies} onOpen={openItem} icon={Clapperboard} />
            <Shelf title="Magyar klasszikus sorozatok" items={catalogs.classicSeries} onOpen={openItem} icon={Tv} />
          </div>
        </main>
      )}

      {tab === "search" && (
        <main className="content-view">
          <div className="page-heading"><div><span className="eyebrow">KATALÓGUS</span><h1>Keresés</h1></div></div>
          <div className="search-field"><Search size={19} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Film, sorozat vagy csatorna neve…" autoFocus /></div>
          {searchBusy && <p className="muted status-line">Keresés a magyar katalógusban…</p>}
          {query && !searchBusy && !searchResults.length && <p className="muted status-line">Nincs találat erre a keresésre.</p>}
          <div className="poster-grid">
            {searchResults.map((result, index) => <Poster key={result.id || index} item={result} onOpen={openItem} />)}
          </div>
        </main>
      )}

      {tab === "streaming" && (
        <main className="content-view streaming-view">
          <div className="streaming-catalog-header">
            <button className="streaming-back" onClick={() => setTab("home")} aria-label="Vissza"><ArrowLeft size={22}/></button>
            {streamingProvider && <img className="streaming-catalog-logo" src={streamingProvider.logo} alt={streamingProvider.name} style={streamingProvider.white ? { filter: "brightness(0) invert(1)" } : undefined}/>}
          </div>
          <div className="category-pills provider-filters">
            <button className={streamingFilter === "all" ? "active" : ""} onClick={() => setStreamingFilter("all")}>Összes</button>
            <button className={streamingFilter === "movies" ? "active" : ""} onClick={() => setStreamingFilter("movies")}>Filmek</button>
            <button className={streamingFilter === "series" ? "active" : ""} onClick={() => setStreamingFilter("series")}>Sorozatok</button>
          </div>
          {streamingBusy && <p className="muted status-line">A magyar {streamingProvider?.name || "szolgáltató"} katalógus betöltése…</p>}
          {streamingError && <p className="muted status-line">{streamingError}</p>}
          <div className="poster-grid provider-poster-grid">
            {(streamingFilter === "series" ? streamingSeries : streamingFilter === "movies" ? streamingMovies : [...streamingMovies, ...streamingSeries]).map(entry => <Poster key={entry.id} item={entry} onOpen={openItem}/>)}
          </div>
          {!streamingBusy && !streamingError && !(streamingFilter === "series" ? streamingSeries : streamingFilter === "movies" ? streamingMovies : [...streamingMovies, ...streamingSeries]).length && <p className="muted status-line">Ebben a kategóriában nincs megjeleníthető magyar tartalom.</p>}
        </main>
      )}

      {tab === "settings" && <main className="content-view settings-view"><div className="page-heading"><div><span className="eyebrow">FILMTÁR</span><h1>Beállítások</h1></div></div><p className="muted">A lejátszó és az alkalmazás beállításai.</p><button className="secondary-button" onClick={()=>setTab("home")}><Home size={17}/> Vissza a főoldalra</button></main>}

      {tab === "live" && (
        <main className="content-view live-view">
          <div className="page-heading"><div><span className="eyebrow"><span className="red-dot" /> ÉLŐ KÖZVETÍTÉSEK</span><h1>Élő TV</h1><p className="muted">OnlineStream és hivatalos MédiaKlikk adások.</p></div><Badge tone="live">{liveChannels.length} csatorna</Badge></div>
          <div className="search-field"><Search size={19} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Csatorna keresése…" /></div>
          <div className="category-pills">
            <button className={liveCategory === "all" ? "active" : ""} onClick={() => setLiveCategory("all")}>Összes</button>
            {LIVE_CATEGORIES.map(([id, name]) => <button key={id} className={liveCategory === id ? "active" : ""} onClick={() => setLiveCategory(id)}>{name}</button>)}
          </div>
          <div className="channel-grid">
            {filteredLive.map(channel => (
              <button className="channel-card" key={channel.id} onClick={() => openItem(channel)}>
                <span className="channel-logo"><img src={channel.logo || channel.poster || FALLBACK_POSTER} onError={event => { event.currentTarget.src = FALLBACK_POSTER; }} /></span>
                <span className="channel-info"><strong>{clean(channel.name)}</strong><small><span className="red-dot" /> ÉLŐ ADÁS</small></span>
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
          {!filteredLive.length && <p className="muted status-line">Nincs találat ebben a kategóriában.</p>}
          {liveGroups.length > 0 && liveCategory === "all" && !query && <div className="live-category-summary">{liveGroups.filter(group => group.items.length).map(group => <button key={group.id} onClick={() => setLiveCategory(group.id)}>{group.name}<span>{group.items.length}</span></button>)}</div>}
        </main>
      )}

      {tab === "detail" && (
        <main className="detail-view">
          <div className="detail-stickybar">
            <button onClick={() => setTab(live ? "live" : "home")} aria-label="Vissza"><ArrowLeft size={22}/></button>
            <strong>{clean(meta?.name || item?.name)}</strong>
            <button aria-label="Kedvencekhez adás" onClick={() => {
              const id=String(item?.id || meta?.id || "");
              if(!id)return;
              setFavorites(previous=>{const next=previous.includes(id)?previous.filter(value=>value!==id):[...previous,id];try{localStorage.setItem("filmtar-favorites",JSON.stringify(next));}catch{}return next;});
            }}><span className={favorites.includes(String(item?.id || meta?.id || ""))?"favorite-active":""}>＋</span></button>
          </div>
          <section className="detail-hero nuvio-detail-hero" style={{ backgroundImage: "linear-gradient(0deg,#000 0%,rgba(0,0,0,.76) 18%,rgba(0,0,0,.06) 76%),url(" + imageFor(meta || item) + ")" }}>
            <div className="detail-hero-copy nuvio-detail-copy">
              <h1>{clean(meta?.name || item?.name)}</h1>
              <div className="genre-tags">{genreList(meta || item).map(genre => <span key={genre}>{genre}</span>)}</div>
              <div className="detail-actions nuvio-detail-actions">
                <button className="primary-button detail-play-button" onClick={playBest} disabled={busy || sourcesBusy}><Play size={18} fill="currentColor"/> {sourcesBusy ? "Forrás keresése..." : item?.type === "series" ? (episode ? savedPlayback && !savedPlayback.completed ? `S${episode.season || 1} E${episode.episode || 1} folytatása (${formatResumeTime(savedPlayback.positionMs)})` : `S${episode.season || 1} E${episode.episode || 1} lejátszása` : "S1 E1 lejátszása") : savedPlayback && !savedPlayback.completed && Number(savedPlayback.positionMs) > 0 ? `Folytatás (${formatResumeTime(savedPlayback.positionMs)})` : "Lejátszás"}</button>
                <button className="detail-more-button" aria-label="További lehetőségek" onClick={showSources}>•••</button>
              </div>
            </div>
          </section>
          <section className="detail-meta-block">
            <div className="detail-facts nuvio-facts">
              <strong>{meta?.releaseInfo || meta?.year || yearFor(meta || item) || "—"}</strong>
              {meta?.certification && <Badge>{meta.certification}</Badge>}
              {meta?.imdbRating && <span className="rating"><b>IMDb</b> {meta.imdbRating}</span>}
            </div>
            {(meta?.director || meta?.directors?.length) && <p className="detail-director"><span>Rendező:</span> {(meta.directors || [meta.director]).filter(Boolean).join(", ")}</p>}
            <p className={"detail-description nuvio-description " + (descriptionExpanded ? "expanded" : "")}>{clean(meta?.description || item?.description)}</p>
            {(meta?.description || item?.description || "").length > 180 && <button className="description-toggle" onClick={()=>setDescriptionExpanded(value=>!value)}>{descriptionExpanded?"Kevesebb":"Több"} <ChevronDown size={16}/></button>}
            {(() => { const networks=Array.isArray(meta?.networks)?meta.networks:(meta?.network?[meta.network]:[]); return networks.length>0 ? <section className="detail-networks"><h2>Csatornák</h2><div>{networks.map((network,index)=><span key={network.id || network.name || index}>{network.logo_path ? <img src={"https://image.tmdb.org/t/p/w185"+network.logo_path} alt={network.name || "Csatorna"}/> : network.name}</span>)}</div></section> : null; })()}
          </section>
          {Array.isArray(meta?.trailers) && meta.trailers.length>0 && <section className="detail-extra-section"><h2>Előzetesek</h2><div className="trailer-rail">{meta.trailers.slice(0,6).map((trailer,index)=><a key={trailer.source || trailer.url || index} href={trailer.url || trailer.source} target="_blank" rel="noreferrer"><img src={trailer.thumbnail || imageFor(meta || item)} alt={trailer.title || "Előzetes"}/><strong>{trailer.title || "Előzetes"}</strong></a>)}</div></section>}
          {!live && episodes.length>0 && (() => {
            const seasonNumbers=[...new Set(episodes.map(video=>Number(video.season)||1))].sort((a,b)=>a===0?1:b===0?-1:a-b);
            const activeSeason=seasonNumbers.includes(season)?season:(seasonNumbers.includes(1)?1:(seasonNumbers.find(value=>value>0)||seasonNumbers[0]));
            const seasonMeta=Array.isArray(meta?.seasons)?meta.seasons.find(value=>Number(value.season_number ?? value.season)===activeSeason):null;
            return <section className="detail-extra-section detail-episodes">
              <div className="detail-section-heading"><h2>Évadok</h2></div>
              <div className="season-rail">{seasonNumbers.map(number=><button key={number} className={activeSeason===number?"active":""} onClick={()=>setSeason(number)}><img src={seasonMeta?.poster_path && number===activeSeason ? "https://image.tmdb.org/t/p/w342"+seasonMeta.poster_path : imageFor(meta || item)} alt=""/><strong>{number===0?"Különkiadás":number+". évad"}</strong></button>)}</div>
              <div className="episode-card-rail">{episodes.filter(video=>(Number(video.season)||1)===activeSeason).map((video,index)=><button className={"episode-image-card "+(episode?.id===video.id?"selected":"")} key={video.id || index} onClick={()=>chooseEpisode(video)}>
                <img src={video.thumbnail || video.poster || imageFor(meta || item)} alt=""/>
                <span className="episode-image-shade"/>
                <span className="episode-image-copy"><small>S{video.season || 1} E{video.episode || index+1}</small><strong>{clean(video.title || video.name || "Epizód "+(index+1))}</strong><em>{clean(video.overview || video.description || "")}</em><small>{video.runtime ? video.runtime+" perc · " : ""}{video.imdbRating ? "IMDb "+video.imdbRating : ""}</small></span>
              </button>)}</div>
            </section>;
          })()}
          <section className="source-section" id="source-list">
            <div className="section-title"><div><span className="eyebrow">LEJÁTSZÁSI LEHETŐSÉGEK</span><h2>{live ? "Elérhető élő források" : "Magyar források"}</h2></div><span className="source-count">{streams.length}</span></div>
            {live && <div className="provider-filters">
              <button className={sourceFilter === "all" ? "active" : ""} onClick={() => setSourceFilter("all")}>Összes forrás</button>
              <button className={sourceFilter === "mediaklikk" ? "active" : ""} onClick={() => setSourceFilter("mediaklikk")}>MédiaKlikk</button>
              <button className={sourceFilter === "onlinestream" ? "active" : ""} onClick={() => setSourceFilter("onlinestream")}>OnlineStream</button>
            </div>}
            {!streams.length && <div className="empty-sources"><p>{sourcesBusy ? "Források keresése…" : live ? "A csatorna forrásai még nincsenek lekérve." : "Válassz epizódot, vagy indítsd el a forráskeresést."}</p>{!sourcesBusy && <button className="secondary-button" onClick={() => loadStreams(item, episode)} disabled={busy}><Search size={16}/> Források keresése</button>}</div>}
            <div className="source-list">{visibleSources.map((stream,index)=>{const provider=providerFor(stream,live);const audio=audioBadgeLabel(stream,live);return <article className="source-card" key={stream.url || index}>
              <div className="source-main"><div className="source-title-row"><strong>{clean(stream.sourceName || stream.source || stream.name || "Magyar forrás")}</strong><Badge tone="quality">{sourceQuality(stream)}</Badge></div>
                <p>{clean(stream.name || stream.title || provider)}</p><div className="source-badges"><Badge tone="audio"><Volume2 size={12}/>{audio}</Badge>{hasSubtitle(stream)&&<Badge tone="subtitle"><Subtitles size={12}/> Felirat</Badge>}{provider==="mediaklikk"&&<Badge tone="provider">MédiaKlikk</Badge>}{provider==="onlinestream"&&<Badge tone="provider">OnlineStream</Badge>}{hasWarning(stream)&&<Badge tone="warning"><AlertTriangle size={12}/> Figyelmeztetés</Badge>}</div>
                {hasWarning(stream)&&<p className="warning-copy">{clean(stream.warning || stream.matchDetails?.warningText || stream.warnings?.join(" · ") || "A forrás egyezése vagy elérhetősége ellenőrizendő.")}</p>}</div>
              <button className="source-play" onClick={()=>startPlayback(stream,streams)} aria-label="Forrás lejátszása"><Play size={18} fill="currentColor"/></button>
            </article>;})}</div>
          </section>
          <section className="detail-facts-table"><h2>{live?"Csatorna részletei":item?.type==="series"?"Sorozat részletei":"Film részletei"}</h2>
            {[["Állapot",meta?.status],["Megjelenési információk",meta?.releaseInfo || meta?.year],["Korhatár-besorolás",meta?.certification],["Származási ország",(meta?.country || meta?.countries || []).toString()],["Eredeti nyelv",meta?.language || meta?.originalLanguage]].filter(row=>row[1]).map(([label,value])=><div key={label}><strong>{label}</strong><span>{String(value)}</span></div>)}
          </section>
          <section className="detail-extra-section"><h2>Hasonló tartalmak</h2><div className="similar-poster-rail">{similarItems.map(entry=><Poster key={entry.id} item={entry} onOpen={openItem}/>)}</div>{!similarItems.length && <p className="muted">Jelenleg nincs magyar ajánlólista ehhez a címhez.</p>}</section>
          {error && <p className="error-message">{error}</p>}{busy && <p className="muted status-line">Betöltés…</p>}
        </main>
      )}

      {tab === "player" && (
        <main className="cinema-player">
          <div className="cinema-backdrop" style={{ backgroundImage: "linear-gradient(0deg,#050609 0%,rgba(5,6,9,.7) 48%,rgba(5,6,9,.88) 100%),url(" + imageFor(meta || item) + ")" }} />
          <div className="cinema-top">
            <button className="player-close" onClick={closePlayer}><X size={20} /> Bezárás</button>
            <div><span className="eyebrow">{live ? "ÉLŐ KÖZVETÍTÉS" : "MOST JÁTSZIK"}</span><strong>{clean(meta?.name || item?.name)}</strong></div>
          </div>
          {native ? (
            <div className="native-player-stage">
              <div className="stage-art"><img src={imageFor(meta || item)} /></div>
              <span className="playing-indicator"><span className="red-dot" /> NATÍV EXOPLAYER</span>
              <h2>{clean(meta?.name || item?.name)}</h2>
              <p>{player?.sourceName || player?.source || player?.name || "FilmTár stream"}</p>
              <p className="muted">A videó a teljes képernyős Android-lejátszóban fut. Visszalépés után itt válthatsz forrást.</p>
            </div>
          ) : (
            <div className="web-video-wrap"><video ref={videoRef} controls autoPlay playsInline /></div>
          )}
          <div className="cinema-controls">
            <div className="now-playing"><span className="eyebrow">AKTUÁLIS FORRÁS</span><strong>{player?.sourceName || player?.source || player?.name || "Forrás"}</strong><Badge tone="quality">{sourceQuality(player || {})}</Badge></div>
            <div className="control-actions">
              <button className="secondary-button" onClick={advanceSource}><ChevronRight size={17} /> Forrás váltása</button>
              <button className="secondary-button" onClick={openExternal}><ExternalLink size={17} /> Külső lejátszó (VLC / MX)</button>
            </div>
            {playerError && <p className="player-message">{playerError}</p>}
            <p className="queue-note">{Math.min(currentIndex + 1, queue.length)} / {queue.length || 1} forrás</p>
          </div>
        </main>
      )}

      {tab !== "player" && (
        <nav className="bottom-nav">
          <button className={tab === "home" ? "selected" : ""} onClick={() => setTab("home")}><Home size={21} /><span>Főoldal</span></button>
          <button className={tab === "search" ? "selected" : ""} onClick={() => { setTab("search"); setQuery(""); }}><Search size={21} /><span>Keresés</span></button>
          <button className={tab === "live" ? "selected" : ""} onClick={() => { setTab("live"); setQuery(""); }}><Tv size={21} /><span>Élő TV</span></button>
          <button className={tab === "settings" ? "selected" : ""} onClick={() => setTab("settings")}><SettingsIcon size={21} /><span>Beállítások</span></button>
        </nav>
      )}
    </div>
  );
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error('Hiányzik az alkalmazás gyökéreleme (#root).');
createRoot(rootElement).render(<AppErrorBoundary><React.StrictMode><App /></React.StrictMode></AppErrorBoundary>);
