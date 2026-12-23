// WordPeek Content Script
// Listens for text selections and renders an isolated Shadow DOM definition popover.

(() => {
  if (window.__wordpeekLoaded) return;
  window.__wordpeekLoaded = true;

  const DEFAULT_SETTINGS = {
    enabled: true,
    triggerMode: "instant", // "instant" | "icon" | "alt"
    theme: "auto",          // "auto" | "light" | "dark"
    disabledDomains: []
  };

  let settings = { ...DEFAULT_SETTINGS };
  let shadowHost = null;
  let shadowRoot = null;
  let popoverEl = null;
  let triggerBtnEl = null;

  let activeRequestId = 0;
  let currentWord = "";
  let currentRect = null;
  let currentData = null;
  let currentPosIndex = 0;
  let showMoreDefs = false;
  let openScrollY = 0;
  let openScrollX = 0;
  let pendingSelectionTimer = null;
  let activeAudio = null;
  let isPointerInsideUI = false;

  const systemDarkQuery = window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  // ---- Shadow DOM Styles (100% isolated from host website) ----

  const STYLES = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    .wp-surface {
      --wp-bg: #FFFFFF;
      --wp-bg-subtle: #F7F5F1;
      --wp-text: #1A1918;
      --wp-text-secondary: #4E4A44;
      --wp-text-muted: #7C776F;
      --wp-border: rgba(26, 25, 24, 0.11);
      --wp-accent: #1F6E5D;
      --wp-accent-soft: rgba(31, 110, 93, 0.10);
      --wp-accent-hover: #175749;
      --wp-quote-bar: #C8D6D1;
      --wp-shadow:
        0 18px 40px -12px rgba(20, 18, 15, 0.22),
        0 4px 12px -2px rgba(20, 18, 15, 0.08),
        0 0 0 1px rgba(20, 18, 15, 0.06);
      --wp-skeleton: rgba(26, 25, 24, 0.07);
      --wp-skeleton-hi: rgba(26, 25, 24, 0.13);
      --wp-danger: #9F3A32;
    }

    .wp-surface[data-theme="dark"] {
      --wp-bg: #1E1D1B;
      --wp-bg-subtle: #262522;
      --wp-text: #F2EFE9;
      --wp-text-secondary: #CFCAC2;
      --wp-text-muted: #989289;
      --wp-border: rgba(242, 239, 233, 0.12);
      --wp-accent: #5EBBA5;
      --wp-accent-soft: rgba(94, 187, 165, 0.14);
      --wp-accent-hover: #74CBB6;
      --wp-quote-bar: #435A53;
      --wp-shadow:
        0 20px 44px -10px rgba(0, 0, 0, 0.56),
        0 6px 14px -2px rgba(0, 0, 0, 0.34),
        0 0 0 1px rgba(255, 255, 255, 0.08);
      --wp-skeleton: rgba(242, 239, 233, 0.08);
      --wp-skeleton-hi: rgba(242, 239, 233, 0.16);
      --wp-danger: #E08A82;
    }

    .wp-card {
      position: fixed;
      z-index: 2147483647;
      width: 320px;
      max-width: calc(100vw - 24px);
      background: var(--wp-bg);
      color: var(--wp-text);
      border-radius: 14px;
      box-shadow: var(--wp-shadow);
      padding: 14px 16px 14px;
      pointer-events: auto;
      opacity: 0;
      transform: translateY(5px) scale(0.975);
      transition: opacity 145ms cubic-bezier(0.16, 1, 0.3, 1),
                  transform 145ms cubic-bezier(0.16, 1, 0.3, 1);
      line-height: 1.48;
      font-size: 13.5px;
      text-align: left;
      letter-spacing: -0.005em;
      user-select: text;
      -webkit-font-smoothing: antialiased;
    }

    .wp-card.wp-visible {
      opacity: 1;
      transform: translateY(0) scale(1);
    }

    .wp-card[data-placement="below"] {
      transform: translateY(-5px) scale(0.975);
    }

    .wp-card[data-placement="below"].wp-visible {
      transform: translateY(0) scale(1);
    }

    .wp-arrow {
      position: absolute;
      width: 10px;
      height: 10px;
      background: var(--wp-bg);
      transform: rotate(45deg);
      pointer-events: none;
    }

    .wp-card[data-placement="above"] .wp-arrow {
      bottom: -5px;
      border-right: 1px solid var(--wp-border);
      border-bottom: 1px solid var(--wp-border);
    }

    .wp-card[data-placement="below"] .wp-arrow {
      top: -5px;
      border-left: 1px solid var(--wp-border);
      border-top: 1px solid var(--wp-border);
    }

    .wp-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 8px;
    }

    .wp-title-group {
      min-width: 0;
      flex: 1;
    }

    .wp-word-row {
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 7px;
    }

    .wp-word {
      font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Book Antiqua", serif;
      font-size: 19px;
      font-weight: 600;
      line-height: 1.2;
      color: var(--wp-text);
      letter-spacing: -0.015em;
      word-break: break-word;
      margin: 0;
    }

    .wp-phonetic {
      font-size: 12.5px;
      color: var(--wp-text-muted);
      font-weight: 400;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    .wp-stem-note {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--wp-text-muted);
    }

    .wp-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
      margin-top: -2px;
      margin-right: -4px;
    }

    .wp-icon-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--wp-text-muted);
      width: 26px;
      height: 26px;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      transition: background-color 120ms ease, color 120ms ease;
    }

    .wp-icon-btn:hover {
      background: var(--wp-bg-subtle);
      color: var(--wp-text);
    }

    .wp-icon-btn.wp-speaking {
      color: var(--wp-accent);
      background: var(--wp-accent-soft);
    }

    .wp-icon-btn:focus-visible {
      outline: 2px solid var(--wp-accent);
      outline-offset: 1px;
    }

    .wp-pos-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px;
      margin-bottom: 10px;
    }

    .wp-pos-tab {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--wp-text-muted);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.03em;
      text-transform: lowercase;
      padding: 3px 8px;
      border-radius: 999px;
      cursor: pointer;
      transition: background-color 120ms ease, color 120ms ease;
    }

    .wp-pos-tab:hover {
      color: var(--wp-text);
      background: var(--wp-bg-subtle);
    }

    .wp-pos-tab.wp-active {
      color: var(--wp-accent);
      background: var(--wp-accent-soft);
    }

    .wp-pos-static {
      display: inline-block;
      color: var(--wp-accent);
      background: var(--wp-accent-soft);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.03em;
      text-transform: lowercase;
      padding: 2px 8px;
      border-radius: 999px;
    }

    .wp-definition {
      margin: 0;
      color: var(--wp-text);
      font-size: 13.75px;
      line-height: 1.5;
    }

    .wp-example-block {
      margin: 10px 0 0;
      padding: 7px 10px 7px 11px;
      border-left: 2px solid var(--wp-quote-bar);
      background: var(--wp-bg-subtle);
      border-radius: 0 8px 8px 0;
    }

    .wp-example-label {
      display: block;
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: var(--wp-text-muted);
      margin-bottom: 2px;
    }

    .wp-example-text {
      margin: 0;
      font-size: 12.75px;
      line-height: 1.45;
      color: var(--wp-text-secondary);
      font-style: italic;
    }

    .wp-extra-defs {
      margin: 10px 0 0;
      padding: 10px 0 0 16px;
      border-top: 1px solid var(--wp-border);
      display: flex;
      flex-direction: column;
      gap: 7px;
      font-size: 12.75px;
      color: var(--wp-text-secondary);
    }

    .wp-extra-defs li {
      line-height: 1.42;
    }

    .wp-extra-ex {
      display: block;
      margin-top: 2px;
      font-style: italic;
      font-size: 12px;
      color: var(--wp-text-muted);
    }

    .wp-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 11px;
      padding-top: 8px;
      border-top: 1px solid var(--wp-border);
      font-size: 11.5px;
    }

    .wp-more-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--wp-accent);
      font-weight: 500;
      font-size: 11.5px;
      padding: 0;
      cursor: pointer;
    }

    .wp-more-btn:hover {
      color: var(--wp-accent-hover);
      text-decoration: underline;
    }

    .wp-synonyms {
      font-size: 11.5px;
      color: var(--wp-text-muted);
      margin-top: 8px;
      line-height: 1.4;
    }

    .wp-synonyms strong {
      font-weight: 600;
      color: var(--wp-text-secondary);
    }

    .wp-source {
      margin-left: auto;
      font-size: 10.5px;
      color: var(--wp-text-muted);
      letter-spacing: 0.01em;
    }

    .wp-message {
      margin: 2px 0 0;
      font-size: 13px;
      color: var(--wp-text-secondary);
      line-height: 1.45;
    }

    .wp-message.wp-error {
      color: var(--wp-danger);
    }

    .wp-search-link {
      display: inline-block;
      margin-top: 8px;
      font-size: 12px;
      font-weight: 500;
      color: var(--wp-accent);
      text-decoration: none;
    }

    .wp-search-link:hover {
      text-decoration: underline;
    }

    /* Loading skeleton */
    .wp-skel {
      height: 12px;
      border-radius: 6px;
      background: linear-gradient(
        90deg,
        var(--wp-skeleton) 25%,
        var(--wp-skeleton-hi) 50%,
        var(--wp-skeleton) 75%
      );
      background-size: 200% 100%;
      animation: wp-shimmer 1.15s ease-in-out infinite;
    }

    .wp-skel-word { width: 42%; height: 18px; margin-bottom: 10px; }
    .wp-skel-line { width: 100%; margin-bottom: 6px; }
    .wp-skel-short { width: 72%; margin-bottom: 10px; }
    .wp-skel-box { width: 100%; height: 42px; border-radius: 8px; }

    @keyframes wp-shimmer {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }

    /* Compact trigger pill (used in "Show icon" mode) */
    .wp-trigger-pill {
      position: fixed;
      z-index: 2147483647;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 28px;
      padding: 0 9px;
      border-radius: 999px;
      border: 1px solid var(--wp-border);
      background: var(--wp-bg);
      color: var(--wp-accent);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      pointer-events: auto;
      opacity: 0;
      transform: scale(0.92);
      transition: opacity 120ms ease, transform 120ms ease, background-color 120ms ease;
    }

    .wp-trigger-pill.wp-visible {
      opacity: 1;
      transform: scale(1);
    }

    .wp-trigger-pill:hover {
      background: var(--wp-bg-subtle);
    }
  `;

  // ---- Helper icons (inline SVG, crisp at any DPI) ----

  function createSvg(paths, size = 15) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    for (const def of paths) {
      const el = document.createElementNS(ns, def.tag || "path");
      for (const [k, v] of Object.entries(def)) {
        if (k !== "tag") el.setAttribute(k, v);
      }
      svg.appendChild(el);
    }
    return svg;
  }

  function speakerIcon() {
    return createSvg([
      { tag: "polygon", points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" },
      { d: "M15.54 8.46a5 5 0 0 1 0 7.07" },
      { d: "M19.07 4.93a10 10 0 0 1 0 14.14" }
    ], 14);
  }

  function closeIcon() {
    return createSvg([
      { tag: "line", x1: "18", y1: "6", x2: "6", y2: "18" },
      { tag: "line", x1: "6", y1: "6", x2: "18", y2: "18" }
    ], 14);
  }

  function bookIcon() {
    return createSvg([
      { d: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20" },
      { d: "M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" }
    ], 13);
  }

  // ---- Shadow root management ----

  function resolvedTheme() {
    if (settings.theme === "dark") return "dark";
    if (settings.theme === "light") return "light";
    return systemDarkQuery && systemDarkQuery.matches ? "dark" : "light";
  }

  function ensureShadowRoot() {
    if (shadowHost && shadowHost.isConnected) return shadowRoot;

    shadowHost = document.createElement("div");
    shadowHost.id = "wordpeek-root";
    shadowHost.style.cssText =
      "all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;";

    shadowRoot = shadowHost.attachShadow({ mode: "open" });

    const styleEl = document.createElement("style");
    styleEl.textContent = STYLES;
    shadowRoot.appendChild(styleEl);

    const mountTarget = document.documentElement || document.body;
    mountTarget.appendChild(shadowHost);

    return shadowRoot;
  }

  function syncTheme() {
    if (!shadowRoot) return;
    const theme = resolvedTheme();
    shadowRoot.querySelectorAll(".wp-surface").forEach((el) => {
      el.setAttribute("data-theme", theme);
    });
  }

  // ---- Settings & domain guard ----

  function isDomainDisabled() {
    const host = (window.location.hostname || "").toLowerCase();
    if (!host) return false;
    const list = Array.isArray(settings.disabledDomains) ? settings.disabledDomains : [];
    return list.some((d) => {
      const clean = String(d || "").toLowerCase().trim();
      return clean && (host === clean || host.endsWith("." + clean));
    });
  }

  function isActiveHere() {
    return Boolean(settings.enabled) && !isDomainDisabled();
  }

  function loadSettings() {
    try {
      if (chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.get(DEFAULT_SETTINGS, (stored) => {
          if (chrome.runtime.lastError) return;
          if (stored) {
            settings = { ...DEFAULT_SETTINGS, ...stored };
            if (!isActiveHere()) dismissAll();
            syncTheme();
          }
        });
        return;
      }
      chrome.runtime.sendMessage({ type: "GET_SETTINGS" }, (res) => {
        if (chrome.runtime.lastError) return;
        if (res && res.ok && res.settings) {
          settings = { ...DEFAULT_SETTINGS, ...res.settings };
          if (!isActiveHere()) dismissAll();
          syncTheme();
        }
      });
    } catch {
      // Ignore if context is unavailable
    }
  }

  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync") return;
      for (const [key, change] of Object.entries(changes)) {
        settings[key] = change.newValue;
      }
      if (!isActiveHere()) {
        dismissAll();
      }
      syncTheme();
    });
  } catch {
    // Ignore
  }

  if (systemDarkQuery && systemDarkQuery.addEventListener) {
    systemDarkQuery.addEventListener("change", syncTheme);
  }

  // ---- Cleanup / Dismiss ----

  function stopAudio() {
    if (activeAudio) {
      try {
        activeAudio.pause();
        activeAudio.currentTime = 0;
      } catch {
        // Ignore
      }
      activeAudio = null;
    }
    if (window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  function dismissTrigger() {
    if (triggerBtnEl) {
      triggerBtnEl.remove();
      triggerBtnEl = null;
    }
  }

  function dismissPopover() {
    stopAudio();
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
    currentData = null;
    currentWord = "";
    currentPosIndex = 0;
    showMoreDefs = false;
  }

  function dismissAll() {
    activeRequestId++;
    dismissTrigger();
    dismissPopover();
  }

  // ---- Selection validation ----

  function isEditableTarget(node) {
    if (!node) return false;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el) return false;
    if (el.isContentEditable) return true;
    const editableSelector = "input, textarea, select, .cm-editor, .monaco-editor";
    return Boolean(el.closest && el.closest(editableSelector));
  }

  function cleanSelectedWord(raw) {
    if (!raw || typeof raw !== "string") return "";
    // Collapse whitespace & strip outer punctuation/quotes/brackets
    const trimmed = raw
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
      .trim();

    if (!trimmed || trimmed.length > 60) return "";
    // Must contain at least one letter
    if (!/\p{L}/u.test(trimmed)) return "";
    // Reject obvious URLs, emails, paths, code tokens
    if (/[/@_=<>{}\[\]\\|;:~`^%$#]/.test(trimmed)) return "";
    // Allow single words and short idioms/phrases (up to 4 words, e.g. "break a leg")
    const parts = trimmed.split(" ").filter(Boolean);
    if (parts.length > 4) return "";
    // Filter out tokens with digits inside
    if (/\d/.test(trimmed)) return "";
    return {
      text: trimmed,
      wordCount: parts.length
    };
  }

  function getSelectionRect(selection, fallbackEvent) {
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const rects = range.getClientRects();
      for (const r of rects) {
        if (r.width > 0 && r.height > 0) {
          return r;
        }
      }
      const fallback = range.getBoundingClientRect();
      if (fallback && (fallback.width > 0 || fallback.height > 0)) {
        return fallback;
      }
    }
    if (fallbackEvent && typeof fallbackEvent.clientX === "number") {
      return {
        left: fallbackEvent.clientX,
        right: fallbackEvent.clientX,
        top: fallbackEvent.clientY - 10,
        bottom: fallbackEvent.clientY + 10,
        width: 1,
        height: 20
      };
    }
    return null;
  }

  // ---- Positioning ----

  function positionCard(card, rect, arrowEl) {
    const margin = 12;
    const gap = 10;

    // Make measurable without flashing
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = card.offsetWidth || 320;
    const cardH = card.offsetHeight || 140;

    const anchorCenterX = rect.left + rect.width / 2;

    // Prefer above the word (so reading downward stays unobstructed), else below
    const spaceAbove = rect.top - margin;
    const spaceBelow = vh - rect.bottom - margin;
    let placement = "above";
    let top;

    if (spaceAbove >= cardH + gap || spaceAbove >= spaceBelow) {
      placement = "above";
      top = Math.max(margin, rect.top - cardH - gap);
    } else {
      placement = "below";
      top = Math.min(vh - cardH - margin, rect.bottom + gap);
    }

    let left = anchorCenterX - cardW / 2;
    left = Math.max(margin, Math.min(vw - cardW - margin, left));

    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
    card.setAttribute("data-placement", placement);

    if (arrowEl) {
      const relativeArrowX = anchorCenterX - left - 5;
      const clampedArrowX = Math.max(16, Math.min(cardW - 26, relativeArrowX));
      arrowEl.style.left = `${Math.round(clampedArrowX)}px`;
    }
  }

  function positionTrigger(btn, rect) {
    const margin = 8;
    const vw = window.innerWidth;
    const btnW = btn.offsetWidth || 72;
    const btnH = btn.offsetHeight || 28;
    let left = rect.left + rect.width / 2 - btnW / 2;
    left = Math.max(margin, Math.min(vw - btnW - margin, left));
    let top = rect.top - btnH - 8;
    if (top < margin) {
      top = rect.bottom + 8;
    }
    btn.style.left = `${Math.round(left)}px`;
    btn.style.top = `${Math.round(top)}px`;
  }

  // ---- Audio playback ----

  function speakWord(word, audioUrl, buttonEl) {
    stopAudio();
    const clearSpeaking = () => {
      if (buttonEl) buttonEl.classList.remove("wp-speaking");
    };
    if (buttonEl) buttonEl.classList.add("wp-speaking");

    const fallbackSpeech = () => {
      if (!window.speechSynthesis) {
        clearSpeaking();
        return;
      }
      const utter = new SpeechSynthesisUtterance(word);
      utter.lang = "en-US";
      utter.rate = 0.94;
      utter.onend = clearSpeaking;
      utter.onerror = clearSpeaking;
      window.speechSynthesis.speak(utter);
    };

    if (audioUrl) {
      try {
        const audio = new Audio(audioUrl);
        activeAudio = audio;
        audio.onended = clearSpeaking;
        audio.onerror = fallbackSpeech;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(fallbackSpeech);
        }
        return;
      } catch {
        // Fall through to speechSynthesis
      }
    }
    fallbackSpeech();
  }

  // ---- Rendering ----

  function createBaseCard() {
    const root = ensureShadowRoot();
    dismissPopover();

    const card = document.createElement("div");
    card.className = "wp-surface wp-card";
    card.setAttribute("data-theme", resolvedTheme());
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "WordPeek definition");

    card.addEventListener("mouseenter", () => { isPointerInsideUI = true; });
    card.addEventListener("mouseleave", () => { isPointerInsideUI = false; });
    card.addEventListener("mousedown", (e) => e.stopPropagation());
    card.addEventListener("mouseup", (e) => e.stopPropagation());

    const arrow = document.createElement("div");
    arrow.className = "wp-arrow";
    card.appendChild(arrow);

    root.appendChild(card);
    popoverEl = card;
    return { card, arrow };
  }

  function appendHeader(card, title, subtitle, { audioUrl = "", showAudio = false, stemNote = "" } = {}) {
    const header = document.createElement("div");
    header.className = "wp-header";

    const titleGroup = document.createElement("div");
    titleGroup.className = "wp-title-group";

    const wordRow = document.createElement("div");
    wordRow.className = "wp-word-row";

    const h = document.createElement("h3");
    h.className = "wp-word";
    h.textContent = title;
    wordRow.appendChild(h);

    if (subtitle) {
      const phon = document.createElement("span");
      phon.className = "wp-phonetic";
      phon.textContent = subtitle;
      wordRow.appendChild(phon);
    }

    titleGroup.appendChild(wordRow);

    if (stemNote) {
      const note = document.createElement("div");
      note.className = "wp-stem-note";
      note.textContent = stemNote;
      titleGroup.appendChild(note);
    }

    header.appendChild(titleGroup);

    const actions = document.createElement("div");
    actions.className = "wp-actions";

    if (showAudio) {
      const speakBtn = document.createElement("button");
      speakBtn.type = "button";
      speakBtn.className = "wp-icon-btn";
      speakBtn.title = "Listen to pronunciation";
      speakBtn.setAttribute("aria-label", "Listen to pronunciation");
      speakBtn.appendChild(speakerIcon());
      speakBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        speakWord(title, audioUrl, speakBtn);
      });
      actions.appendChild(speakBtn);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "wp-icon-btn";
    closeBtn.title = "Close (Esc)";
    closeBtn.setAttribute("aria-label", "Close definition");
    closeBtn.appendChild(closeIcon());
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      dismissAll();
    });
    actions.appendChild(closeBtn);

    header.appendChild(actions);
    card.appendChild(header);
  }

  function showLoadingCard(word, rect) {
    const { card, arrow } = createBaseCard();

    appendHeader(card, word, "", { showAudio: false });

    const s1 = document.createElement("div");
    s1.className = "wp-skel wp-skel-line";
    const s2 = document.createElement("div");
    s2.className = "wp-skel wp-skel-short";
    const s3 = document.createElement("div");
    s3.className = "wp-skel wp-skel-box";
    card.append(s1, s2, s3);

    positionCard(card, rect, arrow);
    requestAnimationFrame(() => {
      if (card.isConnected) card.classList.add("wp-visible");
    });
  }

  function renderDefinitionContent(card, arrow, data, rect) {
    // Clear previous content except arrow
    while (card.childNodes.length > 1) {
      card.removeChild(card.lastChild);
    }

    const stemNote = data.isStemMatch
      ? `Showing base form for “${data.originalWord}”`
      : "";

    appendHeader(card, data.word, data.phonetic || "", {
      audioUrl: data.audio || "",
      showAudio: true,
      stemNote
    });

    const meanings = data.meanings || [];
    const safeIndex = Math.max(0, Math.min(currentPosIndex, meanings.length - 1));
    currentPosIndex = safeIndex;
    const activeMeaning = meanings[safeIndex];
    if (!activeMeaning) return;

    // Part of speech selector (tabs when multiple, subtle pill when one)
    const posBar = document.createElement("div");
    posBar.className = "wp-pos-bar";
    if (meanings.length > 1) {
      meanings.forEach((m, idx) => {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.className = "wp-pos-tab" + (idx === safeIndex ? " wp-active" : "");
        tab.textContent = m.partOfSpeech;
        tab.addEventListener("click", (e) => {
          e.stopPropagation();
          if (currentPosIndex !== idx) {
            currentPosIndex = idx;
            showMoreDefs = false;
            renderDefinitionContent(card, arrow, data, rect);
          }
        });
        posBar.appendChild(tab);
      });
    } else {
      const pill = document.createElement("span");
      pill.className = "wp-pos-static";
      pill.textContent = activeMeaning.partOfSpeech;
      posBar.appendChild(pill);
    }
    card.appendChild(posBar);

    // Primary definition
    const primaryDef = activeMeaning.definitions[0];
    const defEl = document.createElement("p");
    defEl.className = "wp-definition";
    defEl.textContent = primaryDef ? primaryDef.definition : "";
    card.appendChild(defEl);

    // Featured example sentence (first definition's example, or best available in this meaning / word)
    const exampleText =
      activeMeaning.featuredExample ||
      (primaryDef && primaryDef.example) ||
      data.fallbackExample ||
      "";

    if (exampleText) {
      const exBlock = document.createElement("div");
      exBlock.className = "wp-example-block";

      const exLabel = document.createElement("span");
      exLabel.className = "wp-example-label";
      exLabel.textContent = "Example";

      const exText = document.createElement("p");
      exText.className = "wp-example-text";
      exText.textContent = `“${exampleText.replace(/^[“"']+|[”"']+$/g, "")}”`;

      exBlock.append(exLabel, exText);
      card.appendChild(exBlock);
    }

    // Optional expanded definitions
    const extraDefs = activeMeaning.definitions.slice(1);
    if (showMoreDefs && extraDefs.length > 0) {
      const list = document.createElement("ol");
      list.className = "wp-extra-defs";
      list.start = 2;
      for (const d of extraDefs) {
        const li = document.createElement("li");
        li.textContent = d.definition;
        if (d.example) {
          const ex = document.createElement("span");
          ex.className = "wp-extra-ex";
          ex.textContent = `“${d.example.replace(/^[“"']+|[”"']+$/g, "")}”`;
          li.appendChild(ex);
        }
        list.appendChild(li);
      }
      card.appendChild(list);
    }

    // Optional synonyms (only when available)
    if (Array.isArray(activeMeaning.synonyms) && activeMeaning.synonyms.length > 0) {
      const syn = document.createElement("div");
      syn.className = "wp-synonyms";
      const label = document.createElement("strong");
      label.textContent = "Similar: ";
      syn.appendChild(label);
      syn.appendChild(document.createTextNode(activeMeaning.synonyms.join(", ")));
      card.appendChild(syn);
    }

    // Footer with "More meanings" toggle & quiet source label
    const footer = document.createElement("div");
    footer.className = "wp-footer";

    if (extraDefs.length > 0) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "wp-more-btn";
      moreBtn.textContent = showMoreDefs
        ? "Show less"
        : `+${extraDefs.length} more meaning${extraDefs.length > 1 ? "s" : ""}`;
      moreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        showMoreDefs = !showMoreDefs;
        renderDefinitionContent(card, arrow, data, rect);
      });
      footer.appendChild(moreBtn);
    }

    const src = document.createElement("span");
    src.className = "wp-source";
    src.textContent = data.source === "wiktionary" ? "Wiktionary" : "Free Dictionary";
    footer.appendChild(src);
    card.appendChild(footer);

    positionCard(card, rect, arrow);
  }

  function showResultCard(data, rect) {
    currentData = data;
    currentPosIndex = 0;
    showMoreDefs = false;

    // Reuse existing card smoothly if it's already mounted for this request
    if (popoverEl && popoverEl.isConnected) {
      const arrow = popoverEl.querySelector(".wp-arrow");
      renderDefinitionContent(popoverEl, arrow, data, rect);
      return;
    }

    const { card, arrow } = createBaseCard();
    renderDefinitionContent(card, arrow, data, rect);
    requestAnimationFrame(() => {
      if (card.isConnected) card.classList.add("wp-visible");
    });
  }

  function showMessageCard(word, message, rect, { isError = false, showSearchLink = false } = {}) {
    const isFresh = !(popoverEl && popoverEl.isConnected);
    const card = isFresh ? createBaseCard().card : popoverEl;
    const arrow = card.querySelector(".wp-arrow");

    while (card.childNodes.length > 1) {
      card.removeChild(card.lastChild);
    }

    appendHeader(card, word || "WordPeek", "", { showAudio: false });

    const p = document.createElement("p");
    p.className = "wp-message" + (isError ? " wp-error" : "");
    p.textContent = message;
    card.appendChild(p);

    if (showSearchLink && word) {
      const a = document.createElement("a");
      a.className = "wp-search-link";
      a.href = `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}`;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = `Check “${word}” on Wiktionary →`;
      card.appendChild(a);
    }

    positionCard(card, rect, arrow);
    if (isFresh) {
      requestAnimationFrame(() => {
        if (card.isConnected) card.classList.add("wp-visible");
      });
    }
  }

  function showTriggerPill(word, wordCount, rect) {
    const root = ensureShadowRoot();
    dismissTrigger();

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wp-surface wp-trigger-pill";
    btn.setAttribute("data-theme", resolvedTheme());
    btn.title = `Define “${word}”`;
    btn.appendChild(bookIcon());
    const label = document.createElement("span");
    label.textContent = "Define";
    btn.appendChild(label);

    btn.addEventListener("mouseenter", () => { isPointerInsideUI = true; });
    btn.addEventListener("mouseleave", () => { isPointerInsideUI = false; });
    btn.addEventListener("mousedown", (e) => e.stopPropagation());
    btn.addEventListener("mouseup", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      dismissTrigger();
      performLookup(word, rect, { silentOnMiss: false });
    });

    root.appendChild(btn);
    triggerBtnEl = btn;
    positionTrigger(btn, rect);
    requestAnimationFrame(() => {
      if (btn.isConnected) btn.classList.add("wp-visible");
    });
  }

  // ---- Lookup workflow ----

  function performLookup(word, rect, { silentOnMiss = false } = {}) {
    const reqId = ++activeRequestId;
    currentWord = word;
    currentRect = rect;
    openScrollX = window.scrollX;
    openScrollY = window.scrollY;

    if (!silentOnMiss) {
      showLoadingCard(word, rect);
    }

    try {
      chrome.runtime.sendMessage({ type: "LOOKUP_WORD", word, saveRecent: true }, (res) => {
        if (reqId !== activeRequestId) return;

        if (chrome.runtime.lastError) {
          if (!silentOnMiss) {
            showMessageCard(
              word,
              "Please refresh this page to reconnect WordPeek.",
              rect,
              { isError: true }
            );
          }
          return;
        }

        if (res && res.ok && res.data) {
          showResultCard(res.data, rect);
        } else if (!silentOnMiss) {
          const isNetErr = res && (res.error === "network" || res.error === "unknown");
          showMessageCard(
            word,
            (res && res.message) || `No definition found for “${word}”.`,
            rect,
            { isError: isNetErr, showSearchLink: !isNetErr }
          );
        }
      });
    } catch {
      if (!silentOnMiss) {
        showMessageCard(
          word,
          "Please refresh this page to reconnect WordPeek.",
          rect,
          { isError: true }
        );
      }
    }
  }

  // ---- Event listeners ----

  function handleSelectionEvent(e) {
    if (!isActiveHere()) return;
    if (e.button !== undefined && e.button !== 0) return; // left click only
    if (shadowHost && (e.target === shadowHost || shadowHost.contains(e.target))) return;
    if (isEditableTarget(e.target)) return;

    const usedAlt = e.altKey;

    clearTimeout(pendingSelectionTimer);
    pendingSelectionTimer = setTimeout(() => {
      if (!isActiveHere()) return;

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        return;
      }

      if (isEditableTarget(selection.anchorNode) || isEditableTarget(selection.focusNode)) {
        return;
      }

      const rawText = selection.toString();
      const cleaned = cleanSelectedWord(rawText);
      if (!cleaned) {
        dismissTrigger();
        return;
      }

      const rect = getSelectionRect(selection, e);
      if (!rect) return;

      // Skip if the exact same word's popover is already visible
      if (
        popoverEl &&
        currentWord &&
        currentWord.toLowerCase() === cleaned.text.toLowerCase()
      ) {
        return;
      }

      if (settings.triggerMode === "alt" && !usedAlt) {
        return;
      }

      if (settings.triggerMode === "icon") {
        dismissPopover();
        currentRect = rect;
        openScrollX = window.scrollX;
        openScrollY = window.scrollY;
        showTriggerPill(cleaned.text, cleaned.wordCount, rect);
        return;
      }

      // Default: instant meaning & example on highlight for words and short idioms
      dismissTrigger();
      performLookup(cleaned.text, rect, { silentOnMiss: false });
    }, 28);
  }

  document.addEventListener("mouseup", handleSelectionEvent, true);
  document.addEventListener("dblclick", handleSelectionEvent, true);

  document.addEventListener("mousedown", (e) => {
    if (isPointerInsideUI) return;
    if (shadowHost && e.target === shadowHost) return;
    if (popoverEl || triggerBtnEl) {
      dismissAll();
    }
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (popoverEl || triggerBtnEl)) {
      dismissAll();
    }
  }, true);

  window.addEventListener("scroll", () => {
    if (!popoverEl && !triggerBtnEl) return;
    const dx = Math.abs(window.scrollX - openScrollX);
    const dy = Math.abs(window.scrollY - openScrollY);
    if (dx > 60 || dy > 60) {
      dismissAll();
    }
  }, { passive: true });

  window.addEventListener("resize", () => {
    if (popoverEl || triggerBtnEl) dismissAll();
  }, { passive: true });

  // Initialize settings
  loadSettings();
})();
