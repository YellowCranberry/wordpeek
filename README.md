# WordPeek

Highlight any word while reading in **Brave** (or any Chromium browser) to see its meaning, pronunciation, and an example sentence right next to the text — no extra tabs needed.

## Install in Brave (Developer Mode)

1. Download this repo (**Code → Download ZIP**, then unzip) or run `git clone https://github.com/YellowCranberry/wordpeek.git`
2. Open Brave and navigate to `brave://extensions`
3. Turn **Developer mode** on (top-right toggle)
4. Click **Load unpacked**
5. Select the unzipped `wordpeek` folder (the one containing `manifest.json`)
6. Pin **WordPeek** to the toolbar (puzzle-piece icon → pin) for quick on/off toggling

> **Try it right away:** Open `demo/test-page.html` in Brave. For local `file://` pages, enable **Allow access to file URLs** under `brave://extensions` → WordPeek → Details.

## Features

- **Instant highlight lookup**: Select any word with your cursor while WordPeek is on to view its definition and an example sentence right on the page.
- **Audio pronunciation**: Click the speaker icon in the popover (uses dictionary audio with browser speech synthesis fallback).
- **Multiple parts of speech & extra meanings**: Switch tabs between `noun`, `verb`, `adjective`, etc., or expand additional definitions when available.
- **Smart word matching**: Handles surrounding punctuation, capitalization, and common inflections (e.g., plurals, `-ing`, `-ed`, `-ly`).
- **Two dictionary sources**: Uses [Free Dictionary API](https://dictionaryapi.dev/) with [Wiktionary REST API](https://en.wiktionary.org/api/rest_v1/) fallback, plus in-memory caching for instant repeat lookups.
- **Master ON/OFF & per-site pause**: Toggle globally or pause on a specific website from the toolbar popup. Toolbar icon grays out with an `OFF` badge when paused.
- **Trigger & theme options**: Choose **On select** (default), **Show icon**, or **Alt + select**, and pick **Auto**, **Light**, or **Dark** appearance.
- **Style-isolated popover**: Rendered inside a Shadow DOM so website CSS never breaks the card, and runs dictionary fetches from the background service worker to work cleanly with page CSPs.
- **Quick popup search & recent words**: Look up words directly from the toolbar popup even on restricted pages (`brave://`, built-in PDF viewer).

## Privacy

WordPeek collects no analytics or personal data. Selected words are sent only to Free Dictionary API (and Wiktionary if needed) to retrieve definitions.
