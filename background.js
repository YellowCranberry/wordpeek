// WordPeek Background Service Worker
// Handles dictionary lookups (bypassing page CSP/CORS), caching, icon state, and recent history.

const DEFAULT_SETTINGS = {
  enabled: true,
  triggerMode: "instant", // "instant" | "icon" | "alt"
  theme: "auto",          // "auto" | "light" | "dark"
  disabledDomains: []
};

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const CACHE_MAX = 150;
const MAX_RECENT = 10;
const FETCH_TIMEOUT_MS = 6500;

const memoryCache = new Map();

// ---- Icon & badge state ----

function getIconPaths(enabled) {
  const suffix = enabled ? "" : "-off";
  return {
    16: `icons/icon16${suffix}.png`,
    32: `icons/icon32${suffix}.png`,
    48: `icons/icon48${suffix}.png`,
    128: `icons/icon128${suffix}.png`
  };
}

async function updateToolbarState(enabled) {
  try {
    await chrome.action.setIcon({ path: getIconPaths(enabled) });
    await chrome.action.setBadgeText({ text: enabled ? "" : "OFF" });
    await chrome.action.setBadgeBackgroundColor({ color: "#6E6B66" });
    await chrome.action.setTitle({
      title: enabled
        ? "WordPeek (On) — Highlight a word to see its meaning"
        : "WordPeek (Paused) — Click to turn back on"
    });
  } catch (err) {
    console.warn("WordPeek: failed to update toolbar state", err);
  }
}

async function getSettings() {
  const data = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...data };
}

async function injectIntoOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ["content.js"]
        });
      } catch {
        // Skip restricted or discarded tabs
      }
    }
  } catch (err) {
    console.warn("WordPeek: failed to inject into open tabs", err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get(null);
  const toSet = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (existing[k] === undefined) toSet[k] = v;
  }
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.sync.set(toSet);
  }
  const settings = await getSettings();
  await updateToolbarState(settings.enabled);
  await injectIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(async () => {
  const settings = await getSettings();
  await updateToolbarState(settings.enabled);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "sync" && changes.enabled) {
    updateToolbarState(Boolean(changes.enabled.newValue));
  }
});

// ---- Caching helpers ----

function cacheGet(key) {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    memoryCache.delete(key);
    return null;
  }
  // Refresh LRU order
  memoryCache.delete(key);
  memoryCache.set(key, entry);
  return entry.data;
}

function cacheSet(key, data) {
  if (memoryCache.size >= CACHE_MAX) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey !== undefined) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, { data, ts: Date.now() });
}

// ---- Fetch helpers ----

async function fetchJsonWithTimeout(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" }
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function stripHtml(html) {
  if (!html || typeof html !== "string") return "";
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 1114112 ? String.fromCodePoint(n) : "";
    })
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?)\]])/g, "$1")
    .replace(/([(\[])\s+/g, "$1")
    .trim();
}

function normalizeAudioUrl(url) {
  if (!url || typeof url !== "string") return "";
  if (url.startsWith("//")) return "https:" + url;
  if (url.startsWith("https://")) return url;
  if (url.startsWith("http://")) return "https://" + url.slice("http://".length);
  return "";
}

// ---- Dictionary parsers ----

function parseFreeDictionary(entries, originalWord, matchedWord) {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  let phonetic = "";
  let audio = "";
  const grouped = new Map();

  for (const entry of entries) {
    if (!phonetic && entry.phonetic) {
      phonetic = entry.phonetic.trim();
    }
    if (Array.isArray(entry.phonetics)) {
      for (const p of entry.phonetics) {
        if (!phonetic && p.text) phonetic = p.text.trim();
        const normalized = normalizeAudioUrl(p.audio);
        if (!audio && normalized) audio = normalized;
      }
    }

    if (!Array.isArray(entry.meanings)) continue;
    for (const m of entry.meanings) {
      const pos = (m.partOfSpeech || "other").toLowerCase().trim();
      if (!grouped.has(pos)) {
        grouped.set(pos, {
          partOfSpeech: pos,
          definitions: [],
          synonyms: []
        });
      }
      const bucket = grouped.get(pos);

      if (Array.isArray(m.definitions)) {
        for (const d of m.definitions) {
          const text = (d.definition || "").trim();
          if (!text) continue;
          const example = (d.example || "").trim();
          // Avoid duplicates across entries
          if (!bucket.definitions.some((existing) => existing.definition === text)) {
            bucket.definitions.push({ definition: text, example });
          }
        }
      }

      if (Array.isArray(m.synonyms)) {
        for (const syn of m.synonyms) {
          const s = (syn || "").trim().toLowerCase();
          if (s && s !== matchedWord && !bucket.synonyms.includes(s) && bucket.synonyms.length < 4) {
            bucket.synonyms.push(s);
          }
        }
      }
    }
  }

  const meanings = [];
  for (const bucket of grouped.values()) {
    if (bucket.definitions.length === 0) continue;
    // Prefer definitions that include an example, while keeping the top definition first
    const primary = bucket.definitions[0];
    let featuredExample = primary.example;
    if (!featuredExample) {
      const withEx = bucket.definitions.find((d) => Boolean(d.example));
      if (withEx) featuredExample = withEx.example;
    }

    meanings.push({
      partOfSpeech: bucket.partOfSpeech,
      featuredExample: featuredExample || "",
      definitions: bucket.definitions.slice(0, 3),
      synonyms: bucket.synonyms
    });
  }

  if (meanings.length === 0) return null;

  // If the first meaning has no example at all, gently check if any later meaning has one
  // (stored separately so the UI can show it cleanly only when no per-POS example exists)
  let fallbackExample = "";
  for (const m of meanings) {
    if (m.featuredExample) {
      fallbackExample = m.featuredExample;
      break;
    }
  }

  return {
    word: entries[0].word || matchedWord,
    originalWord,
    matchedWord,
    isStemMatch: originalWord.toLowerCase() !== matchedWord.toLowerCase(),
    phonetic,
    audio,
    meanings: meanings.slice(0, 4),
    fallbackExample,
    source: "dictionaryapi"
  };
}

function parseWiktionary(data, originalWord, matchedWord) {
  if (!data || !Array.isArray(data.en) || data.en.length === 0) return null;

  const grouped = new Map();
  for (const section of data.en) {
    const pos = (section.partOfSpeech || "other").toLowerCase().trim();
    if (!Array.isArray(section.definitions)) continue;

    if (!grouped.has(pos)) {
      grouped.set(pos, {
        partOfSpeech: pos,
        definitions: [],
        synonyms: []
      });
    }
    const bucket = grouped.get(pos);

    for (const d of section.definitions) {
      const defText = stripHtml(d.definition);
      if (!defText || defText.length < 3) continue;

      let example = "";
      if (Array.isArray(d.parsedExamples) && d.parsedExamples.length > 0) {
        const firstEx = d.parsedExamples.find((ex) => ex && ex.example);
        if (firstEx) example = stripHtml(firstEx.example);
      } else if (Array.isArray(d.examples) && d.examples.length > 0) {
        example = stripHtml(d.examples[0]);
      }

      if (!bucket.definitions.some((existing) => existing.definition === defText)) {
        bucket.definitions.push({ definition: defText, example });
      }
      if (bucket.definitions.length >= 3) break;
    }
  }

  const meanings = [];
  for (const bucket of grouped.values()) {
    if (bucket.definitions.length === 0) continue;
    const primary = bucket.definitions[0];
    let featuredExample = primary.example;
    if (!featuredExample) {
      const withEx = bucket.definitions.find((d) => Boolean(d.example));
      if (withEx) featuredExample = withEx.example;
    }
    meanings.push({
      partOfSpeech: bucket.partOfSpeech,
      featuredExample: featuredExample || "",
      definitions: bucket.definitions.slice(0, 3),
      synonyms: []
    });
  }

  if (meanings.length === 0) return null;

  let fallbackExample = "";
  for (const m of meanings) {
    if (m.featuredExample) {
      fallbackExample = m.featuredExample;
      break;
    }
  }

  return {
    word: matchedWord,
    originalWord,
    matchedWord,
    isStemMatch: originalWord.toLowerCase() !== matchedWord.toLowerCase(),
    phonetic: "",
    audio: "",
    meanings: meanings.slice(0, 4),
    fallbackExample,
    source: "wiktionary"
  };
}

// ---- Smart inflection / base-form candidates ----

function getCandidateWords(rawWord) {
  const lower = rawWord.toLowerCase();
  const candidates = [lower];

  // For multi-word phrases (e.g. "break a leg"), keep exact phrase instead of single-word stemming
  if (lower.includes(" ")) {
    return candidates;
  }

  const add = (w) => {
    if (w && w.length >= 2 && !candidates.includes(w)) {
      candidates.push(w);
    }
  };

  if (lower.endsWith("ies") && lower.length > 4) {
    add(lower.slice(0, -3) + "y");
  }
  if (lower.endsWith("es") && lower.length > 4) {
    add(lower.slice(0, -2));
  }
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3) {
    add(lower.slice(0, -1));
  }
  if (lower.endsWith("ing") && lower.length > 5) {
    const stem = lower.slice(0, -3);
    add(stem);
    add(stem + "e");
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
  }
  if (lower.endsWith("ied") && lower.length > 4) {
    add(lower.slice(0, -3) + "y");
  }
  if (lower.endsWith("ed") && lower.length > 4) {
    const stem = lower.slice(0, -2);
    add(stem);
    add(lower.slice(0, -1));
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
  }
  if (lower.endsWith("ily") && lower.length > 5) {
    add(lower.slice(0, -3) + "y");
  }
  if (lower.endsWith("ly") && lower.length > 4) {
    add(lower.slice(0, -2));
  }
  if (lower.endsWith("er") && lower.length > 4) {
    const stem = lower.slice(0, -2);
    add(stem);
    add(stem + "e");
  }
  if (lower.endsWith("est") && lower.length > 5) {
    const stem = lower.slice(0, -3);
    add(stem);
    add(stem + "e");
  }

  return candidates.slice(0, 5);
}

async function queryFreeDictionary(word) {
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
  return fetchJsonWithTimeout(url);
}

async function queryWiktionary(word) {
  const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`;
  return fetchJsonWithTimeout(url);
}

async function saveRecentWord(result) {
  try {
    const firstMeaning = result.meanings[0];
    const firstDef = firstMeaning?.definitions?.[0]?.definition || "";
    const entry = {
      word: result.word,
      phonetic: result.phonetic || "",
      partOfSpeech: firstMeaning?.partOfSpeech || "",
      definition: firstDef,
      example: firstMeaning?.featuredExample || result.fallbackExample || "",
      ts: Date.now()
    };
    const { recentWords = [] } = await chrome.storage.local.get({ recentWords: [] });
    const filtered = recentWords.filter(
      (item) => item.word.toLowerCase() !== entry.word.toLowerCase()
    );
    filtered.unshift(entry);
    await chrome.storage.local.set({ recentWords: filtered.slice(0, MAX_RECENT) });
  } catch (err) {
    console.warn("WordPeek: failed to save recent word", err);
  }
}

async function lookupWord(rawWord, { saveRecent = true } = {}) {
  const cleaned = String(rawWord || "").trim();
  if (!cleaned) {
    return { ok: false, error: "empty", message: "No word selected." };
  }

  const cacheKey = cleaned.toLowerCase();
  const cached = cacheGet(cacheKey);
  if (cached) {
    if (cached.ok && saveRecent) saveRecentWord(cached.data);
    return cached;
  }

  const candidates = getCandidateWords(cleaned);
  let sawNetworkError = false;

  // 1. Try Free Dictionary API across exact match and base forms
  for (const candidate of candidates) {
    try {
      const json = await queryFreeDictionary(candidate);
      const parsed = parseFreeDictionary(json, cleaned, candidate);
      if (parsed) {
        const response = { ok: true, data: parsed };
        cacheSet(cacheKey, response);
        if (saveRecent) saveRecentWord(parsed);
        return response;
      }
    } catch (err) {
      if (err && err.status === 404) {
        continue;
      }
      sawNetworkError = true;
      break;
    }
  }

  // 2. Fallback to Wiktionary REST API (great for idioms, rare/modern words, inflections)
  for (const candidate of candidates.slice(0, 2)) {
    try {
      const json = await queryWiktionary(candidate);
      const parsed = parseWiktionary(json, cleaned, candidate);
      if (parsed) {
        const response = { ok: true, data: parsed };
        cacheSet(cacheKey, response);
        if (saveRecent) saveRecentWord(parsed);
        return response;
      }
    } catch (err) {
      if (err && err.status === 404) {
        continue;
      }
      sawNetworkError = true;
      break;
    }
  }

  if (sawNetworkError) {
    return {
      ok: false,
      error: "network",
      message: "Couldn't reach the dictionary right now. Check your connection and try again."
    };
  }

  const notFound = {
    ok: false,
    error: "not_found",
    word: cleaned,
    message: `No definition found for “${cleaned}”.`
  };
  cacheSet(cacheKey, notFound);
  return notFound;
}

// ---- Message router ----

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === "LOOKUP_WORD") {
    lookupWord(message.word, { saveRecent: message.saveRecent !== false })
      .then((res) => sendResponse(res))
      .catch(() =>
        sendResponse({
          ok: false,
          error: "unknown",
          message: "Something went wrong looking up that word."
        })
      );
    return true;
  }

  if (message.type === "GET_SETTINGS") {
    getSettings()
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch(() => sendResponse({ ok: true, settings: DEFAULT_SETTINGS }));
    return true;
  }

  return false;
});
