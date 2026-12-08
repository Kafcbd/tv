const cheerio = require("cheerio");

const BASE = "https://diablotorrent.net/";
const CATEGORIES = [49, 21, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112];
const { timingSafeEqual } = require("crypto");
const rateBuckets = new Map();

function allowRequest(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const key = forwarded || "unknown";
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= 60_000) {
    bucket = { startedAt: now, count: 0 };
    rateBuckets.set(key, bucket);
  }
  bucket.count++;
  if (rateBuckets.size > 2000) {
    for (const [ip, entry] of rateBuckets) {
      if (now - entry.startedAt >= 60_000) rateBuckets.delete(ip);
    }
  }
  return bucket.count <= 45;
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function trackerFetch(path, jar, options = {}) {
  let url = new URL(path, BASE);
  let method = options.method || "GET";
  let headers = { "User-Agent": "Nuvio DiabloTorrent Connector/1.0", ...(options.headers || {}) };
  let body = options.body;
  for (let hop = 0; hop < 6; hop++) {
    if (url.origin !== new URL(BASE).origin) throw new Error("Tracker redirect outside allowed host");
    const cookie = cookieHeader(jar);
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(url, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(20000) });
    const setCookies = typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : (response.headers.get("set-cookie") || "").split(/, (?=[^;]+=)/);
    for (const item of setCookies) {
      const pair = item.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) return response;
      url = new URL(location, url);
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
        method = "GET"; body = undefined; delete headers["Content-Type"];
      }
      continue;
    }
    return response;
  }
  throw new Error("Too many tracker redirects");
}

async function login() {
  const username = process.env.DIABLOTORRENT_USERNAME;
  const password = process.env.DIABLOTORRENT_PASSWORD;
  if (!username || !password) throw new Error("DiabloTorrent credentials are not configured");
  const jar = new Map();
  const formPage = await trackerFetch("login", jar);
  if (!formPage.ok) throw new Error(`Tracker login page returned HTTP ${formPage.status}`);
  await formPage.text();
  const form = new URLSearchParams({
    referer: "",
    nev: username,
    jelszo: password,
    fsv: "0",
    login: "1",
    belepes: "1",
    rhash: "123"
  });
  const result = await trackerFetch("login/run", jar, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString()
  });
  const loginBody = await result.text();
  if (result.status >= 400 || loginBody.includes('"hiba":true')) {
    throw new Error("DiabloTorrent login failed; check credentials or tracker anti-bot response");
  }
  const check = await trackerFetch("browse", jar);
  const checkHtml = await check.text();
  const $ = cheerio.load(checkHtml);
  if (check.status >= 400 || !$('a[href*="logout"]').length) {
    throw new Error("DiabloTorrent session was not authenticated");
  }
  return jar;
}

function safeTrackerPath(value) {
  if (typeof value !== "string" || !value.trim() || value.startsWith("//")) {
    throw new Error("Invalid tracker path");
  }
  const parsed = new URL(value, BASE);
  if (parsed.origin !== new URL(BASE).origin) throw new Error("Invalid tracker host");
  return parsed.pathname + parsed.search;
}

function looksLikeMediaInfo(value) {
  const text = normalizeNfoText(value);
  if (text.length < 80) return false;
  // MediaInfo labels are standalone text lines. Anchor them so CSS declarations
  // such as "width:100%" and "height:100%" can never masquerade as NFO fields.
  const signals = [
    /^\s*Width\s*:/im,
    /^\s*Height\s*:/im,
    /^\s*(?:Overall )?Bit ?rate\s*:/im,
    /^\s*Format\s*:/im,
    /^\s*Codec ID\s*:/im,
    /^\s*Frame rate\s*:/im,
    /^\s*Duration\s*:/im,
    /^\s*Stream size\s*:/im,
    /^\s*Video length\s*:/im,
    /^\s*Video codec\s*:/im,
    /^\s*Resolution\s*:/im,
    /^\s*Felbontás\s*[.:]/im,
    /^\s*Video\s+Format\s*[.:]/im,
    /^\s*Framerate\s*:/im,
    /^\s*Audios?\s*:/im,
    /^\s*Subtitles?\s*:/im
  ];
  const matches = signals.filter((pattern) => pattern.test(text)).length;
  return matches >= 2 &&
    /(?:^\s*Width\s*:|^\s*Height\s*:|^\s*Resolution\s*:|^\s*Felbontás\s*[.:]|^\s*(?:Overall )?Bit ?rate\s*:|^\s*Framerate\s*:|^\s*Video\s+Format\s*[.:])/im.test(text);
}

function normalizeNfoText(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/\r/g, "")
    .replace(/\0/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim()
    .slice(0, 100000);
}

function extractNfoFromHtml(html) {
  const $ = cheerio.load(html);
  // DiabloTorrent returns the NFO as an HTML fragment. Preserve the actual
  // preformatted payload even when it is artwork-only and has no MediaInfo fields.
  const explicitNfo = normalizeNfoText($("pre.dt-nfo").first().text());
  if (explicitNfo.length >= 80) return explicitNfo;
  const selectors = [
    ".dt-nfo-frame pre", "pre", "textarea", "code",
    ".nfo:not(style):not(script)", "#nfo:not(style):not(script)",
    '[id*="nfo" i]:not(style):not(script)',
    '[class*="nfo" i]:not(style):not(script)', "[data-nfo]"
  ];
  const blocks = $(selectors.join(",")).map((_, el) => {
    if (/^(style|script|link)$/i.test(el.tagName || "")) return "";
    const node = $(el).clone();
    node.find("button, a, script, style, link").remove();
    return normalizeNfoText(node.text());
  }).get();
  const candidates = blocks.filter(looksLikeMediaInfo);
  if (candidates.length) return candidates.sort((a, b) => b.length - a.length)[0];

  // Never treat the whole torrent detail page as an NFO. It contains synopsis,
  // tracker labels and unrelated text that can trigger false MediaInfo matches.
  // NFO must come from an explicit NFO/MediaInfo container or its tab endpoint.
  return "";
}

function nfoCandidatesFromPage($, extraScripts = []) {
  const candidates = new Set();
  const addUrl = (value, force = false) => {
    if (!value) return;
    const matches = String(value).match(/(?:https?:\/\/[^"'\s<>]+|\/(?:[A-Za-z0-9_.~!$&'()*+,;=:@%/?#-]+))/g) || [];
    for (const match of matches) {
      try {
        const url = new URL(match, BASE);
        if (url.origin === new URL(BASE).origin && (force || /nfo|media.?info/i.test(match))) {
          candidates.add(url.pathname + url.search);
        }
      } catch (_) {}
    }
  };

  $("[href], [onclick], [data-url], [data-href], [data-target], [id], [class]").each((_, el) => {
    const node = $(el);
    const attrs = ["href", "onclick", "data-url", "data-href", "data-target",
      "data-bs-target", "data-toggle", "aria-controls", "aria-labelledby", "id", "class"]
      .map((key) => node.attr(key) || "").join(" ");
    const label = node.text().trim();
    if (!/nfo|media.?info/i.test(attrs + " " + label)) return;
    for (const key of ["href", "onclick", "data-url", "data-href", "data-target"]) addUrl(node.attr(key), true);
  });

  // Some tracker versions render the NFO tab as a JavaScript button instead of a link.
  const addNfoScriptHints = (script) => {
    const hints = String(script || "").match(/.{0,300}(?:nfo|media.?info).{0,300}/gi) || [];
    for (const hint of hints.slice(0, 8)) addUrl(hint, true);
  };
  $("script:not([src])").each((_, el) => addNfoScriptHints($(el).html() || ""));
  for (const script of extraScripts) addNfoScriptHints(script);
  return [...candidates].slice(0, 8);
}

async function inspectTorrentDetails(path, jar) {
  const safePath = safeTrackerPath(path);
  // The /nfo path currently resolves to the normal detail-page template.
  // Keep checking it for compatibility, but do not assume it is a raw NFO file.
  // DiabloTorrent loads NFO content through an XHR POST, not /details/{id}/nfo.
  const detailMatch = safePath.match(/^\/details\/(\d+)(?:\/|$)/);
  let nfoPostDebug = { path: "", status: 0, contentType: "", responseLength: 0, responsePreview: "", error: "" };
  if (detailMatch) {
    const torrentId = detailMatch[1];
    const referer = new URL(safePath, BASE).toString();
    const redactNfoPreview = (value) => String(value || "")
      .replace(/(cookie\s*[:=]\s*)[^\r\n<]+/gi, "$1[redacted]")
      .replace(/((?:passkey|pass_key|pass)\s*[:=]\s*)[^\s"'<>]+/gi, "$1[redacted]")
      .replace(/([?&](?:passkey|pass_key|pass|cookie|auth|token)=)[^&\s"'<>]*/gi, "$1[redacted]");
    try {
      nfoPostDebug.path = "/details/nfo/" + torrentId;
      const response = await trackerFetch(nfoPostDebug.path, jar, {
        method: "POST",
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "Referer": referer
        },
        body: ""
      });
      nfoPostDebug.status = response.status;
      nfoPostDebug.contentType = (response.headers.get("content-type") || "").slice(0, 160);
      const responseText = await response.text();
      nfoPostDebug.responseLength = Buffer.byteLength(responseText, "utf8");
      nfoPostDebug.responsePreview = redactNfoPreview(responseText).slice(0, 600);
      const $nfo = cheerio.load(responseText);
      const preText = normalizeNfoText($nfo("pre.dt-nfo").text());
      const postNfo = preText || extractNfoFromHtml(responseText);
      if (response.ok && postNfo.length >= 80) {
        return {
          detailsPath: safePath,
          nfo: postNfo,
          nfoSource: "nfo-post",
          nfoCandidates: 1,
          nfoPostDebug
        };
      }
    } catch (error) {
      nfoPostDebug.error = String(error.message || error).slice(0, 180);
    }
  } else {
    nfoPostDebug.error = "Unsupported details path; expected /details/{id}";
  }
  const nfoPath = (safePath.endsWith("/") ? safePath.slice(0, -1) : safePath) + "/nfo";
  let nfoEndpointDebug = { path: nfoPath, status: 0, contentType: "", bodyKind: "request-failed", title: "" };
  try {
    const nfoResponse = await trackerFetch(nfoPath, jar);
    nfoEndpointDebug.status = nfoResponse.status;
    nfoEndpointDebug.contentType = (nfoResponse.headers.get("content-type") || "").slice(0, 100);
    const body = await nfoResponse.text();
    nfoEndpointDebug.bodyKind = body.trim().startsWith("<") ? "html" : "text";
    nfoEndpointDebug.title = cheerio.load(body)("title").text().trim().slice(0, 100);
    try { nfoEndpointDebug.finalPath = new URL(nfoResponse.url).pathname; } catch (_) {}
    const directText = nfoEndpointDebug.bodyKind === "html"
      ? extractNfoFromHtml(body)
      : normalizeNfoText(body);
    if (nfoResponse.ok && looksLikeMediaInfo(directText)) {
      return { detailsPath: safePath, nfo: directText, nfoSource: "nfo-endpoint", nfoCandidates: 1, nfoEndpointDebug };
    }
  } catch (error) {
    nfoEndpointDebug.error = String(error.message || error).slice(0, 160);
  }

  const page = await trackerFetch(safePath, jar);
  if (!page.ok) throw new Error("Torrent details returned HTTP " + page.status);
  const html = await page.text();
  const $ = cheerio.load(html);
  const safeDebugUrl = (value) => {
    const raw = String(value || "");
    if (raw.startsWith("#")) return raw;
    try {
      const url = new URL(raw, BASE);
      return url.origin === new URL(BASE).origin
        ? url.pathname + url.hash
        : url.origin + url.pathname + url.hash;
    } catch (_) {
      return raw.split("?")[0].split("#")[0];
    }
  };
  const pageDebug = {
    htmlLength: html.length,
    title: $("title").text().trim().slice(0, 100),
    hasNfoWord: /nfo|media.?info/i.test(html),
    nfoTextContexts: (html.match(/.{0,100}(?:\bnfo\b|nfo[_-][A-Za-z0-9_-]+|dt-nfo|torrent_po|data-action=["']nfo["']).{0,220}/gi) || [])
      .map(value => value.replace(/([?&][^=\s"'<>]+)=([^&\s"'<>]*)/g, "$1=[redacted]")),
    nfoPayloadContexts: [...html.matchAll(/Video codec|Framerate/gi)].map(match => {
      const start = Math.max(0, match.index - 300);
      const end = Math.min(html.length, match.index + 300);
      return html.slice(start, end).replace(/([?&][^=\\s"'<>]+)=([^&\\s"'<>]*)/g, "$1=[redacted]");
    }),
    nfoDomTargets: $("[id^='nfo_'], [id*='torrent_po'], [class*='torrent_po']").map((_, el) => ({
      tag: el.tagName,
      id: $(el).attr("id") || "",
      classes: $(el).attr("class") || "",
      textLength: $(el).text().length,
      textPreview: normalizeNfoText($(el).text()).slice(0, 1800),
      htmlPreview: ($.html(el) || "").slice(0, 3500)
    })).get(),
    anchors: $("a").map((_, el) => ({
      text: $(el).text().trim().replace(/\s+/g, " ").slice(0, 70),
      href: safeDebugUrl($(el).attr("href") || ""),
      id: $(el).attr("id") || "",
      classes: $(el).attr("class") || "",
      title: $(el).attr("title") || ""
    })).get().filter(x => x.text || x.href).slice(0, 30),
    iframes: $("iframe, frame").map((_, el) => ({
      src: safeDebugUrl($(el).attr("src") || ""),
      id: $(el).attr("id") || "",
      title: $(el).attr("title") || "",
      classes: $(el).attr("class") || ""
    })).get().slice(0, 12),
    embeddedMedia: $("img, object, embed").map((_, el) => ({
      tag: el.tagName,
      src: safeDebugUrl($(el).attr("src") || $(el).attr("data") || $(el).attr("data-src") || ""),
      alt: $(el).attr("alt") || "",
      id: $(el).attr("id") || "",
      classes: $(el).attr("class") || ""
    })).get().slice(0, 20),
    scripts: $("script[src]").map((_, el) => safeDebugUrl($(el).attr("src"))).get().slice(0, 15),
    tabs: $("[role='tab'], [class*='tab' i], [id*='tab' i]").map((_, el) => ({
      tag: el.tagName,
      text: $(el).text().trim().replace(/\s+/g, " ").slice(0, 70),
      href: safeDebugUrl($(el).attr("href") || ""),
      id: $(el).attr("id") || "",
      classes: $(el).attr("class") || "",
      target: $(el).attr("data-target") || $(el).attr("aria-controls") || ""
    })).get().slice(0, 20)
  };
  const nfoMarkupContexts = (html.match(/.{0,220}(?:nfo[_-][A-Za-z0-9_-]+|data-action=["']nfo["']).{0,900}/gi) || [])
    .slice(0, 12)
    .map(value => value.replace(/([?&][^=\s"'<>]+)=([^&\s"'<>]*)/g, "$1=[redacted]"));
  const nfoElements = $("[id^='nfo_'], [class~='nfo' i], [data-nfo], .dt-nfo-frame, pre.dt-nfo").map((_, el) => {
    const node = $(el);
    const outer = $.html(el) || "";
    return {
      tag: el.tagName,
      id: node.attr("id") || "",
      classes: node.attr("class") || "",
      style: (node.attr("style") || "").slice(0, 240),
      hidden: node.attr("hidden") !== undefined || /display\s*:\s*none/i.test(node.attr("style") || ""),
      textLength: node.text().length,
      textPreview: normalizeNfoText(node.text()).slice(0, 2400),
      htmlPreview: outer.slice(0, 5000),
      parentPreview: ($(el).parent().length ? $.html($(el).parent().get(0)) : "").slice(0, 5000)
    };
  }).get().slice(0, 12);
  let nfoCssDebug = { status: 0, length: 0, selectors: [], preview: "" };
  try {
    const cssResponse = await trackerFetch("/views/details/css/nfo-viewer.css", jar);
    nfoCssDebug.status = cssResponse.status;
    const css = await cssResponse.text();
    nfoCssDebug.length = css.length;
    nfoCssDebug.preview = css.slice(0, 5000);
    nfoCssDebug.selectors = (css.match(/[^{}]+\{[^{}]{0,500}\}/g) || [])
      .filter(rule => /nfo|pre|iframe|textarea/i.test(rule))
      .slice(0, 20)
      .map(rule => rule.replace(/\s+/g, " ").slice(0, 700));
  } catch (error) {
    nfoCssDebug.error = String(error.message || error).slice(0, 160);
  }
  let nfo = extractNfoFromHtml(html);
  if (nfo) return { detailsPath: safePath, nfo, nfoSource: "detail-page" };

  let nfoPaths = nfoCandidatesFromPage($);
  const nfoControls = $("[data-action], [onclick], a, button, [role='tab']").filter((_, el) => {
    const node = $(el);
    const attrs = ["href", "onclick", "id", "class", "data-url", "data-href",
      "data-target", "data-bs-target", "data-toggle", "aria-controls", "aria-labelledby"]
      .map((key) => node.attr(key) || "").join(" ");
    return /nfo|media.?info/i.test(attrs + " " + node.text());
  }).map((_, el) => {
    const node = $(el);
    return {
      tag: el.tagName,
      text: node.text().trim().slice(0, 80),
      href: node.attr("href") || "",
      onclick: (node.attr("onclick") || "").slice(0, 240),
      dataUrl: node.attr("data-url") || node.attr("data-href") || "",
      target: node.attr("data-target") || node.attr("data-bs-target") || "",
      ariaControls: node.attr("aria-controls") || "",
      classes: node.attr("class") || ""
    };
  }).get().slice(0, 8);

  // The NFO tab may call a helper defined in an external tracker script.
  // Fetch only a few same-origin detail-related scripts and mine their NFO URL references.
  const allScriptSources = $("script[src]").map((_, el) => $(el).attr("src")).get()
    .filter(Boolean)
    .map((src) => {
      try {
        const url = new URL(src, BASE);
        return url.origin === new URL(BASE).origin ? url.pathname + url.search : "";
      } catch (_) { return ""; }
    }).filter(Boolean);
  // Always inspect the known detail controller even if markup parsing or a
  // relative-URL variant prevents it from appearing in the discovered list.
  const prioritizedScriptPaths = [...new Set([
    "/views/details/js/default.js",
    "/public/js/custom.js",
    ...allScriptSources
  ])].sort((a, b) => {
    const score = (value) => /\/views\/details\/js\/default\.js(?:\?|$)/i.test(value) ? 100
      : /\/views\/details\/js\/custom\.js(?:\?|$)/i.test(value) ? 90
        : /\/public\/js\/custom\.js(?:\?|$)/i.test(value) ? 90
        : /(?:detail|torrent)/i.test(value) ? 50
          : /(?:main|common|app|ajax)/i.test(value) ? 20 : 0;
    return score(b) - score(a);
  });
  const customJsPath = allScriptSources.find(value => value.split("?")[0].endsWith("/public/js/custom.js"));
  const scriptPaths = [...new Set([...prioritizedScriptPaths.slice(0, 2), ...(customJsPath ? [customJsPath] : [])])];
  // Inspect the detail-page JavaScript even when the NFO control is a generic
  // data-action element (not an anchor/button). The NFO viewer is initialized
  // by the page script and may request its payload dynamically.
  const externalScriptResults = await Promise.all(scriptPaths.map(async (src) => {
    try {
      const scriptPath = safeTrackerPath(src);
      const response = await trackerFetch(scriptPath, jar);
      if (!response.ok) return { path: scriptPath, status: response.status, script: "" };
      const script = await response.text();
      return {
        path: scriptPath,
        status: response.status,
        script: script.length <= 512 * 1024 ? script : ""
      };
    } catch (error) {
      return { path: String(src).split("?")[0], status: 0, script: "", error: String(error.message || error).slice(0, 160) };
    }
  }));
  const externalScripts = externalScriptResults.map(x => x.script).filter(Boolean);
  const scriptDiagnostics = externalScriptResults.map(({ path, status, script, error }) => ({
    path,
    status,
    length: script.length,
    error: error || "",
    matches: (script.match(/.{0,220}(?:nfo|media.?info|ajax|fetch|XMLHttpRequest|data-action|\.load\s*\().{0,300}/gi) || [])
      .slice(0, 8)
      .map(value => value.replace(/([?&][^=\s"'<>]+)=([^&\s"'<>]*)/g, "$1=[redacted]"))
  }));
  if (nfoPaths.length === 0 && externalScripts.length) {
    nfoPaths = [...new Set(nfoCandidatesFromPage($, externalScripts))].slice(0, 8);
  }

  const nfoScriptHints = [];
  $("script:not([src])").each((_, el) => {
    const script = $(el).html() || "";
    const matches = script.match(/.{0,100}(?:nfo|media.?info).{0,160}/gi) || [];
    nfoScriptHints.push(...matches.slice(0, 3));
  });
  for (const nfoPath of nfoPaths) {
    try {
      const response = await trackerFetch(nfoPath, jar);
      if (!response.ok) continue;
      const contentType = response.headers.get("content-type") || "";
      const body = await response.text();
      const candidate = normalizeNfoText(body);
      if (looksLikeMediaInfo(candidate)) {
        nfo = candidate;
        break;
      }
      if (/text\/html/i.test(contentType)) {
        nfo = extractNfoFromHtml(body);
        if (nfo) break;
      }
    } catch (_) {}
  }
  return {
    detailsPath: safePath,
    nfo,
    nfoSource: nfo ? "nfo-tab" : "not-found",
    nfoCandidates: nfoPaths.length,
    nfoControls,
    nfoScriptHints: nfoScriptHints.slice(0, 6),
    scriptDiagnostics,
    scriptSourcePaths: allScriptSources,
    inspectedScriptPaths: scriptPaths,
    nfoEndpointDebug,
    nfoPostDebug,
    pageDebug,
    nfoMarkupContexts,
    nfoElements,
    nfoCssDebug
  };
}

module.exports = async function handler(req, res) {
  // Vercel normally supplies req.query, but rewritten framework routes can
  // reach this function without it. Parse the URL as a safe fallback.
  const query = req.query || Object.fromEntries(
    new URL(req.url || "/", "http://localhost").searchParams.entries()
  );
  if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed" });
  if (!allowRequest(req)) return sendJson(res, 429, { error: "Rate limit exceeded" });
  const action = String(query.action || "search");
  const expected = process.env.DIABLOTORRENT_API_KEY;
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const providedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected || "");
  const apiAuthorized = !!expected && providedBytes.length === expectedBytes.length &&
    timingSafeEqual(providedBytes, expectedBytes);

  // The temporary browser tester can search and inspect NFO only. It cannot
  // download torrent metadata and never receives tracker/API credentials.
  const testExpected = process.env.DIABLOTORRENT_TEST_TOKEN;
  const testSupplied = String(req.headers["x-diablotorrent-test-token"] || "");
  const testBytes = Buffer.from(testSupplied);
  const testExpectedBytes = Buffer.from(testExpected || "");
  const testAuthorized = !!testExpected && testBytes.length === testExpectedBytes.length &&
    timingSafeEqual(testBytes, testExpectedBytes) && ["search", "inspect"].includes(action);

  if (!apiAuthorized && !testAuthorized) {
    return sendJson(res, 401, { error: "Unauthorized" });
  }

  try {
    const jar = await login();

    if (action === "search") {
      const q = String(query.q || "").trim().slice(0, 160);
      const imdb = String(query.imdb || "").trim().match(/^tt\\d{5,12}$/i)?.[0] || "";
      if (!q && !imdb) return sendJson(res, 400, { error: "Missing q or valid IMDb ID" });
      const params = new URLSearchParams();
      for (const category of CATEGORIES) params.append("category[]", String(category));
      if (q) params.set("search", q);
      if (imdb) params.set("imdb", imdb);
      else params.set("imdb", "");
      params.set("s_alapjan", "7");
      params.set("s_sorrend", "desc");
      const response = await trackerFetch(`browse?${params.toString()}`, jar);
      if (!response.ok) throw new Error(`Tracker search returned HTTP ${response.status}`);
      const html = await response.text();
      const $ = cheerio.load(html);
      const results = [];
      $("div.torrent_row").each((_, element) => {
        const row = $(element);
        const combined = row.add(row.next("div.torrent_details"));
        const title = combined.find("a.box_name_a > span").first().text().trim() ||
          combined.find("a.box_name_a").first().text().trim();
        const downloadHref = combined.find("div.box_download > a").attr("href");
        const detailsHref = combined.find("a.box_name_a").first().attr("href") ||
          combined.find('a[href*="details"]').first().attr("href");
        if (!title || !downloadHref) return;
        const downloadPath = safeTrackerPath(downloadHref);
        const detailsPath = detailsHref ? safeTrackerPath(detailsHref) : "";
        const text = (selector) => combined.find(selector).first().text().trim();
        results.push({
          title,
          downloadPath,
          detailsPath,
          seeders: Number(text("div.box_seeders")) || 0,
          leechers: Number(text("div.box_leechers")) || 0,
          size: text("div.box_size"),
          category: row.find("div.box_category img").attr("onclick") || ""
        });
      });
      return sendJson(res, 200, { provider: "DiabloTorrent", count: results.length, results });
    }

    if (action === "inspect") {
      let paths;
      try {
        paths = JSON.parse(String(req.query.paths || "[]"));
      } catch (_) {
        return sendJson(res, 400, { error: "Invalid paths JSON" });
      }
      if (!Array.isArray(paths) || paths.length === 0 || paths.length > 25) {
        return sendJson(res, 400, { error: "paths must contain between 1 and 25 detail paths" });
      }
      const uniquePaths = [...new Set(paths.map(safeTrackerPath))];
      const inspected = [];
      for (let i = 0; i < uniquePaths.length; i += 4) {
        const batch = uniquePaths.slice(i, i + 4);
        const results = await Promise.all(batch.map(async (path) => {
          try {
            return await inspectTorrentDetails(path, jar);
          } catch (error) {
            return { detailsPath: path, nfo: "", error: error.message };
          }
        }));
        inspected.push(...results);
      }
      return sendJson(res, 200, { provider: "DiabloTorrent", count: inspected.length, results: inspected });
    }

    if (action === "downloadBatch") {
      let paths;
      try {
        paths = JSON.parse(String(req.query.paths || "[]"));
      } catch (_) {
        return sendJson(res, 400, { error: "Invalid paths JSON" });
      }
      if (!Array.isArray(paths) || paths.length === 0 || paths.length > 25) {
        return sendJson(res, 400, { error: "paths must contain between 1 and 25 torrent paths" });
      }
      const uniquePaths = [...new Set(paths.map(safeTrackerPath))];
      const output = [];
      let totalBytes = 0;
      for (let i = 0; i < uniquePaths.length; i += 4) {
        const batch = uniquePaths.slice(i, i + 4);
        const results = await Promise.all(batch.map(async (path) => {
          try {
            const response = await trackerFetch(path, jar);
            if (!response.ok) throw new Error(`Torrent download returned HTTP ${response.status}`);
            const bytes = Buffer.from(await response.arrayBuffer());
            if (bytes.length < 20 || bytes.length > 1024 * 1024) throw new Error("Torrent exceeds batch item limit");
            return { path, bytes };
          } catch (error) {
            return { path, error: error.message };
          }
        }));
        for (const item of results) {
          if (!item.bytes || totalBytes + item.bytes.length > 2.8 * 1024 * 1024) {
            output.push({ path: item.path, error: item.error || "Batch response size limit reached" });
            continue;
          }
          totalBytes += item.bytes.length;
          output.push({ path: item.path, base64: item.bytes.toString("base64") });
        }
      }
      return sendJson(res, 200, { provider: "DiabloTorrent", count: output.length, results: output });
    }

    if (action === "download") {
      const path = safeTrackerPath(String(req.query.path || ""));
      const response = await trackerFetch(path, jar);
      if (!response.ok) throw new Error(`Torrent download returned HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 20 || bytes.length > 20 * 1024 * 1024) {
        throw new Error("Invalid torrent payload size");
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/x-bittorrent");
      res.setHeader("Content-Length", String(bytes.length));
      res.setHeader("Cache-Control", "no-store");
      return res.end(bytes);
    }

    return sendJson(res, 400, { error: "Unknown action" });
  } catch (error) {
    console.error("[DiabloTorrent API]", error.message);
    return sendJson(res, 502, { error: "DiabloTorrent request failed", detail: error.message });
  }
};
