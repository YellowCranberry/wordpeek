// WordPeek Popup Controller

const DEFAULT_SETTINGS = {
  enabled: true,
  triggerMode: "instant",
  theme: "auto",
  disabledDomains: []
};

const appEl = document.getElementById("app");
const brandIconEl = document.getElementById("brandIcon");
const statusTextEl = document.getElementById("statusText");
const enabledToggle = document.getElementById("enabledToggle");
const siteRowEl = document.getElementById("siteRow");
const siteHostEl = document.getElementById("siteHost");
const siteToggleBtn = document.getElementById("siteToggleBtn");
const searchForm = document.getElementById("searchForm");
const searchInput = document.getElementById("searchInput");
const resultCard = document.getElementById("resultCard");
const triggerModeGroup = document.getElementById("triggerModeGroup");
const themeGroup = document.getElementById("themeGroup");
const recentSection = document.getElementById("recentSection");
const recentChips = document.getElementById("recentChips");
const clearRecentBtn = document.getElementById("clearRecentBtn");

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

let settings = { ...DEFAULT_SETTINGS };
let currentHost = "";

function applyTheme(themePref) {
  const resolved =
    themePref === "dark"
      ? "dark"
      : themePref === "light"
      ? "light"
      : darkQuery.matches
      ? "dark"
      : "light";
  appEl.setAttribute("data-theme", resolved);
}

function isCurrentSiteDisabled() {
  if (!currentHost) return false;
  return settings.disabledDomains.some(
    (d) => d.toLowerCase() === currentHost.toLowerCase()
  );
}

function renderStatus() {
  const enabled = Boolean(settings.enabled);
  const sitePaused = isCurrentSiteDisabled();

  enabledToggle.checked = enabled;
  brandIconEl.src = enabled ? "icons/icon48.png" : "icons/icon48-off.png";

  if (!enabled) {
    appEl.classList.add("is-paused");
    statusTextEl.textContent = "Paused everywhere";
  } else if (sitePaused) {
    appEl.classList.add("is-paused");
    statusTextEl.textContent = "Paused on this site";
  } else {
    appEl.classList.remove("is-paused");
    statusTextEl.textContent =
      settings.triggerMode === "icon"
        ? "Click icon after selecting"
        : settings.triggerMode === "alt"
        ? "Hold Alt + select a word"
        : "Active on web pages";
  }

  if (currentHost) {
    siteRowEl.classList.remove("hidden");
    siteHostEl.textContent = currentHost;
    siteToggleBtn.textContent = sitePaused ? "Resume here" : "Pause here";
    siteToggleBtn.classList.toggle("is-site-paused", sitePaused);
  } else {
    siteRowEl.classList.add("hidden");
  }

  triggerModeGroup.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === settings.triggerMode);
  });

  themeGroup.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === settings.theme);
  });

  applyTheme(settings.theme);
}

function renderRecent(recentWords = []) {
  recentChips.innerHTML = "";
  const items = Array.isArray(recentWords) ? recentWords.slice(0, 6) : [];
  if (items.length === 0) {
    recentSection.classList.add("hidden");
    return;
  }

  recentSection.classList.remove("hidden");
  for (const item of items) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "recent-chip";
    chip.textContent = item.word;
    chip.addEventListener("click", () => {
      searchInput.value = item.word;
      renderSavedOrLookup(item);
    });
    recentChips.appendChild(chip);
  }
}

function clearResult() {
  resultCard.classList.add("hidden");
  resultCard.innerHTML = "";
}

function renderResultHeader(word, phonetic) {
  const head = document.createElement("div");
  head.className = "res-head";

  const wrap = document.createElement("div");
  wrap.className = "res-title-wrap";

  const title = document.createElement("span");
  title.className = "res-word";
  title.textContent = word;
  wrap.appendChild(title);

  if (phonetic) {
    const phon = document.createElement("span");
    phon.className = "res-phon";
    phon.textContent = phonetic;
    wrap.appendChild(phon);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "res-close";
  closeBtn.setAttribute("aria-label", "Close result");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", clearResult);

  head.append(wrap, closeBtn);
  return head;
}

function renderDefinitionCard({ word, phonetic, partOfSpeech, definition, example }) {
  resultCard.innerHTML = "";
  resultCard.appendChild(renderResultHeader(word, phonetic));

  if (partOfSpeech) {
    const pos = document.createElement("span");
    pos.className = "res-pos";
    pos.textContent = partOfSpeech;
    resultCard.appendChild(pos);
  }

  if (definition) {
    const def = document.createElement("p");
    def.className = "res-def";
    def.textContent = definition;
    resultCard.appendChild(def);
  }

  if (example) {
    const ex = document.createElement("p");
    ex.className = "res-example";
    ex.textContent = `“${example.replace(/^[“"']+|[”"']+$/g, "")}”`;
    resultCard.appendChild(ex);
  }

  resultCard.classList.remove("hidden");
}

function renderMessage(word, msg, isError = false) {
  resultCard.innerHTML = "";
  resultCard.appendChild(renderResultHeader(word, ""));
  const p = document.createElement("p");
  p.className = "res-status" + (isError ? " is-error" : "");
  p.textContent = msg;
  resultCard.appendChild(p);
  resultCard.classList.remove("hidden");
}

function renderSavedOrLookup(item) {
  if (item && item.definition) {
    renderDefinitionCard(item);
    return;
  }
  runLookup(item.word);
}

function runLookup(rawWord) {
  const word = String(rawWord || "").trim();
  if (!word) return;

  renderMessage(word, "Looking up…");

  chrome.runtime.sendMessage({ type: "LOOKUP_WORD", word, saveRecent: true }, async (res) => {
    if (chrome.runtime.lastError || !res) {
      renderMessage(word, "Could not reach the dictionary service.", true);
      return;
    }

    if (res.ok && res.data) {
      const m = res.data.meanings[0];
      renderDefinitionCard({
        word: res.data.word,
        phonetic: res.data.phonetic || "",
        partOfSpeech: m?.partOfSpeech || "",
        definition: m?.definitions?.[0]?.definition || "",
        example: m?.featuredExample || res.data.fallbackExample || ""
      });
      const { recentWords = [] } = await chrome.storage.local.get({ recentWords: [] });
      renderRecent(recentWords);
    } else {
      renderMessage(word, res.message || `No definition found for “${word}”.`, res.error === "network");
    }
  });
}

async function saveSettings(partial) {
  settings = { ...settings, ...partial };
  renderStatus();
  await chrome.storage.sync.set(partial);
}

// Event bindings
enabledToggle.addEventListener("change", () => {
  saveSettings({ enabled: enabledToggle.checked });
});

siteToggleBtn.addEventListener("click", () => {
  if (!currentHost) return;
  const hostLower = currentHost.toLowerCase();
  const list = Array.isArray(settings.disabledDomains) ? [...settings.disabledDomains] : [];
  const exists = list.some((d) => d.toLowerCase() === hostLower);
  const next = exists
    ? list.filter((d) => d.toLowerCase() !== hostLower)
    : [...list, hostLower];
  saveSettings({ disabledDomains: next });
});

triggerModeGroup.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn || !btn.dataset.value) return;
  saveSettings({ triggerMode: btn.dataset.value });
});

themeGroup.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn || !btn.dataset.value) return;
  saveSettings({ theme: btn.dataset.value });
});

searchForm.addEventListener("submit", (e) => {
  e.preventDefault();
  runLookup(searchInput.value);
});

clearRecentBtn.addEventListener("click", async () => {
  await chrome.storage.local.set({ recentWords: [] });
  renderRecent([]);
});

darkQuery.addEventListener("change", () => {
  if (settings.theme === "auto") applyTheme("auto");
});

// Initialize
async function init() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url) {
      const url = new URL(tab.url);
      if (url.protocol === "http:" || url.protocol === "https:") {
        currentHost = url.hostname;
      }
    }
  } catch {
    currentHost = "";
  }

  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  settings = { ...DEFAULT_SETTINGS, ...stored };
  renderStatus();

  const { recentWords = [] } = await chrome.storage.local.get({ recentWords: [] });
  renderRecent(recentWords);
}

init();
