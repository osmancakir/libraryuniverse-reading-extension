(() => {
  const HOST_ID = "wic-extension-root";
  const MAX_WORD_LENGTH = 80;
  const MAX_SENTENCE_LENGTH = 600;
  const MAX_PAGE_TITLE_LENGTH = 300;
  const SELECTION_DELAY = 320;

  let selectionTimer;
  let requestId = 0;
  let host;
  let shadow;
  /** The word the card is currently about, so it can be asked again. */
  let current = null;
  /** The language list, fetched once per page and only when a card is open. */
  let languages = null;

  document.addEventListener("selectionchange", scheduleSelectionCheck);
  document.addEventListener("keyup", (event) => {
    if (event.key === "Escape") {
      hideCard();
    }
  });
  document.addEventListener("pointerdown", handleOutsidePointerDown, true);
  window.addEventListener("scroll", hideCard, true);
  window.addEventListener("resize", hideCard);

  function scheduleSelectionCheck() {
    window.clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(handleSelection, SELECTION_DELAY);
  }

  function handleSelection() {
    const selection = window.getSelection();

    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return;
    }

    if (host && selection.anchorNode && host.contains(selection.anchorNode)) {
      return;
    }

    const word = cleanSelectedWord(selection.toString());

    if (!word) {
      hideCard();
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = getVisibleSelectionRect(range);

    if (!rect) {
      return;
    }

    const sentence = findContainingSentence(range, word);

    current = { word, sentence };
    showLoadingCard(word, rect);
    explain(word, sentence);
  }

  /**
   * Where this word is being read.
   *
   * Library Universe keeps it so the reader can find the word again on its
   * Reader page and return to the text. The fragment is dropped here as well
   * as on the server: it says nothing about which page was read.
   */
  function getPageContext() {
    let pageUrl = "";

    try {
      const url = new URL(location.href);

      if (url.protocol === "http:" || url.protocol === "https:") {
        url.username = "";
        url.password = "";
        url.hash = "";
        pageUrl = url.toString();
      }
    } catch {
      // A page we cannot make sense of is simply reported without a URL.
    }

    return {
      pageUrl,
      pageTitle: (document.title || "").trim().slice(0, MAX_PAGE_TITLE_LENGTH)
    };
  }

  /**
   * Asks for the word's meanings.
   *
   * `language` is only passed when a card asked for something other than the
   * usual; left out, the service worker sends the reader's standing choice, and
   * if it does not know one the server answers from the account.
   */
  function explain(word, sentence, language) {
    const currentRequest = ++requestId;

    chrome.runtime.sendMessage(
      {
        type: "EXPLAIN_WORD",
        payload: { word, sentence, language, ...getPageContext() }
      },
      (response) => {
        if (currentRequest !== requestId) {
          return;
        }

        if (chrome.runtime.lastError) {
          showError("The extension was reloaded. Refresh this page and try again.");
          return;
        }

        if (!response?.ok) {
          showError(
            response?.error || "Could not explain this word.",
            response?.needsConnect ? () => connectThenRetry(word, sentence) : null
          );
          return;
        }

        showSenses(response.senses, response.language, response.sourceLanguage);
      }
    );
  }

  /**
   * The languages on offer, as the service worker last heard them. Fetched
   * lazily — a page where nobody looks a word up should cost nothing — and kept
   * for the life of the page.
   */
  function loadLanguages(onLoaded) {
    if (languages) {
      onLoaded(languages);
      return;
    }

    chrome.runtime.sendMessage({ type: "GET_LANGUAGES" }, (response) => {
      if (chrome.runtime.lastError || !response?.ok) {
        return;
      }

      languages = response;
      onLoaded(languages);
    });
  }

  /**
   * Asks for this word again in another language, and makes that the reader's
   * choice from now on.
   *
   * Changing it here changes it everywhere rather than for this page alone. A
   * per-page memory would be invisible: nothing on the card could show which
   * pages had their own language, and a reader would have no way to find the
   * one they set by accident. Doing it in the open — one setting, changed from
   * wherever you happen to be — is the honest version, and it is undone the
   * same way it was done.
   */
  function askAgainIn(language) {
    if (!current) {
      return;
    }

    const { word, sentence } = current;
    showLoadingMessage("Reading the sentence…");

    chrome.runtime.sendMessage(
      { type: "SET_LANGUAGE", payload: { language } },
      (response) => {
        if (chrome.runtime.lastError) {
          showError("The extension was reloaded. Refresh this page and try again.");
          return;
        }

        if (!response?.ok) {
          showError(response?.error || "Could not change the language.");
          return;
        }

        const saved = response.language ?? language;
        if (languages) {
          languages.language = saved;
        }

        explain(word, sentence, saved);
      }
    );
  }

  function connectThenRetry(word, sentence) {
    showLoadingMessage("Opening Library Universe…");

    chrome.runtime.sendMessage({ type: "CONNECT_ACCOUNT" }, (response) => {
      if (chrome.runtime.lastError) {
        showError("The extension was reloaded. Refresh this page and try again.");
        return;
      }

      if (!response?.ok) {
        showError(response?.error || "Could not connect your account.");
        return;
      }

      showLoadingMessage("Reading the sentence…");
      explain(word, sentence);
    });
  }


  function cleanSelectedWord(rawSelection) {
    const text = rawSelection.trim();

    if (!text || text.length > MAX_WORD_LENGTH || /\s/u.test(text)) {
      return "";
    }

    const word = text
      .replace(/^[^\p{L}\p{M}]+/u, "")
      .replace(/[^\p{L}\p{M}]+$/u, "");

    const oneWordPattern =
      /^[\p{L}\p{M}]+(?:['’\u2010-\u2015-][\p{L}\p{M}]+)*$/u;

    return oneWordPattern.test(word) ? word : "";
  }

  function getVisibleSelectionRect(range) {
    const rects = [...range.getClientRects()].filter(
      (rect) => rect.width > 0 && rect.height > 0
    );

    return rects.at(-1) || null;
  }

  function findContainingSentence(range, word) {
    const block = getReadableBlock(range.commonAncestorContainer);
    const fullText = normalizeText(block?.innerText || block?.textContent || word);
    let approximateOffset = 0;

    if (block) {
      try {
        const prefixRange = document.createRange();
        prefixRange.selectNodeContents(block);
        prefixRange.setEnd(range.startContainer, range.startOffset);
        approximateOffset = normalizeText(prefixRange.toString()).length;
      } catch {
        approximateOffset = fullText.toLocaleLowerCase().indexOf(
          word.toLocaleLowerCase()
        );
      }
    }

    if (approximateOffset < 0 || approximateOffset > fullText.length) {
      approximateOffset = 0;
    }

    const startBoundary = findBoundaryBefore(fullText, approximateOffset);
    const wordEnd = Math.min(
      fullText.length,
      approximateOffset + Math.max(word.length, 1)
    );
    const endBoundary = findBoundaryAfter(fullText, wordEnd);
    let sentence = fullText.slice(startBoundary, endBoundary).trim();

    if (!sentence.toLocaleLowerCase().includes(word.toLocaleLowerCase())) {
      const wordIndex = fullText
        .toLocaleLowerCase()
        .indexOf(word.toLocaleLowerCase());

      if (wordIndex >= 0) {
        sentence = fullText
          .slice(
            findBoundaryBefore(fullText, wordIndex),
            findBoundaryAfter(fullText, wordIndex + word.length)
          )
          .trim();
      }
    }

    return truncateAroundWord(sentence || fullText || word, word);
  }

  function getReadableBlock(node) {
    const element =
      node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;

    return (
      element?.closest(
        "p, li, blockquote, figcaption, td, th, dt, dd, h1, h2, h3, h4, h5, h6"
      ) ||
      element?.closest("article, section, main, div") ||
      element
    );
  }

  function normalizeText(text) {
    return text.replace(/\s+/gu, " ").trim();
  }

  function findBoundaryBefore(text, offset) {
    for (let index = Math.min(offset - 1, text.length - 1); index >= 0; index -= 1) {
      if (/[.!?。！？]/u.test(text[index])) {
        return index + 1;
      }
    }
    return 0;
  }

  function findBoundaryAfter(text, offset) {
    for (let index = Math.max(offset, 0); index < text.length; index += 1) {
      if (/[.!?。！？]/u.test(text[index])) {
        return index + 1;
      }
    }
    return text.length;
  }

  function truncateAroundWord(text, word) {
    if (text.length <= MAX_SENTENCE_LENGTH) {
      return text;
    }

    const wordIndex = Math.max(
      0,
      text.toLocaleLowerCase().indexOf(word.toLocaleLowerCase())
    );
    const start = Math.max(0, wordIndex - Math.floor(MAX_SENTENCE_LENGTH / 2));
    const end = Math.min(text.length, start + MAX_SENTENCE_LENGTH);
    const excerpt = text.slice(start, end).trim();

    return `${start > 0 ? "…" : ""}${excerpt}${end < text.length ? "…" : ""}`;
  }

  function ensureCard() {
    if (host?.isConnected) {
      return;
    }

    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.position = "fixed";
    host.style.zIndex = "2147483647";
    host.style.inset = "0 auto auto 0";
    host.style.width = "0";
    host.style.height = "0";

    shadow = host.attachShadow({ mode: "closed" });
    // The card is a catalog card: paper stock, a brass head-band, square
    // corners, no ornament that the brand system would not print.
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          color-scheme: light;

          --library-black: #111111;
          --paper-white: #f7f6f2;
          --ink-blue: #2e3a59;
          --warm-brass: #bfa76a;
          --muted-brick: #8c3a2b;
          --ink-muted: #6f6a63;
          --ink-body: #2b2926;
          --hairline: rgba(17, 17, 17, 0.13);

          /* System stacks only — the card must not fetch a font onto
             someone else's page. */
          --serif:
            "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua",
            Georgia, serif;
          --sans:
            system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
            "Helvetica Neue", Arial, sans-serif;
        }

        .card {
          box-sizing: border-box;
          position: fixed;
          width: min(340px, calc(100vw - 24px));
          overflow: hidden;
          border: 1px solid var(--hairline);
          border-radius: 3px;
          background: var(--paper-white);
          box-shadow:
            0 12px 34px rgba(17, 17, 17, 0.13),
            0 1px 3px rgba(17, 17, 17, 0.07);
          color: var(--library-black);
          font-family: var(--sans);
          font-size: 13.5px;
          line-height: 1.65;
          animation: enter 140ms ease-out;
        }

        .band {
          height: 2px;
          background: var(--warm-brass);
        }

        .top {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          padding: 12px 12px 0 15px;
        }

        .imprint {
          min-width: 0;
          flex: 1;
        }

        .eyebrow {
          display: block;
          color: var(--ink-muted);
          font-size: 9px;
          font-weight: 600;
          letter-spacing: 0.18em;
          text-transform: uppercase;
        }

        .word {
          display: block;
          margin-top: 4px;
          overflow: hidden;
          font-family: var(--serif);
          font-size: 18px;
          font-weight: 400;
          line-height: 1.3;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .close {
          display: grid;
          width: 22px;
          height: 22px;
          padding: 0;
          place-items: center;
          border: 0;
          border-radius: 2px;
          background: transparent;
          color: var(--ink-muted);
          cursor: pointer;
          font: 15px/1 var(--sans);
        }

        .close:hover {
          background: rgba(17, 17, 17, 0.06);
          color: var(--library-black);
        }

        .rule {
          height: 1px;
          margin: 11px 15px 0;
          background: var(--hairline);
        }

        .body {
          padding: 11px 15px 15px;
          max-height: min(46vh, 340px);
          overflow-y: auto;
          color: var(--ink-body);
        }

        /* A numbered entry, as the Reader page in Library Universe sets it. */
        .senses {
          margin: 0;
          padding: 0;
          counter-reset: sense;
          list-style: none;
        }

        .senses li {
          display: flex;
          gap: 9px;
          counter-increment: sense;
        }

        .senses li + li {
          margin-top: 11px;
          padding-top: 11px;
          border-top: 1px solid var(--hairline);
        }

        .senses li::before {
          content: counter(sense) ".";
          flex: none;
          color: var(--ink-muted);
          font-variant-numeric: tabular-nums;
        }

        .sense {
          min-width: 0;
        }

        .meaning {
          margin: 2px 0 0;
        }

        .example {
          margin: 3px 0 0;
          color: var(--ink-muted);
          font-family: var(--serif);
          font-style: italic;
        }

        .loading {
          display: flex;
          align-items: center;
          gap: 9px;
          color: var(--ink-muted);
          font-size: 12.5px;
        }

        /* Constellation spacing, not a bouncing spinner. */
        .dots {
          display: inline-flex;
          gap: 4px;
        }

        .dots i {
          width: 3px;
          height: 3px;
          border-radius: 50%;
          background: var(--warm-brass);
          animation: fade 1400ms infinite ease-in-out;
        }

        .dots i:nth-child(2) {
          animation-delay: 180ms;
        }

        .dots i:nth-child(3) {
          animation-delay: 360ms;
        }

        .error {
          color: var(--muted-brick);
        }

        /* The language this card is written in, and the way to change it. It
           sits under the rule at the foot of the card: available, never the
           first thing read. */
        .footer {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          margin-top: 12px;
          padding-top: 9px;
          border-top: 1px solid var(--hairline);
        }

        .footer select {
          max-width: 100%;
          padding: 3px 4px;
          border: 1px solid transparent;
          border-radius: 2px;
          background: transparent;
          color: var(--ink-muted);
          cursor: pointer;
          font: 9px/1.2 var(--sans);
          font-weight: 600;
          letter-spacing: 0.14em;
          text-transform: uppercase;
        }

        .footer select:hover,
        .footer select:focus {
          border-color: var(--hairline);
          color: var(--library-black);
          outline: none;
        }

        .settings {
          margin-top: 12px;
          padding: 8px 12px;
          border: 0;
          border-radius: 2px;
          background: var(--ink-blue);
          color: var(--paper-white);
          cursor: pointer;
          font: 600 10px/1.2 var(--sans);
          letter-spacing: 0.1em;
          text-transform: uppercase;
        }

        @keyframes enter {
          from {
            opacity: 0;
            transform: translateY(3px);
          }
        }

        @keyframes fade {
          0%, 70%, 100% {
            opacity: 0.25;
          }
          35% {
            opacity: 1;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .card, .dots i {
            animation: none;
          }
        }
      </style>
      <aside class="card" role="status" aria-live="polite">
        <div class="band" aria-hidden="true"></div>
        <div class="top">
          <span class="imprint">
            <span class="eyebrow">Library Universe</span>
            <strong class="word"></strong>
          </span>
          <button class="close" type="button" aria-label="Close">×</button>
        </div>
        <div class="rule" aria-hidden="true"></div>
        <div class="body"></div>
      </aside>
    `;

    shadow.querySelector(".close").addEventListener("click", hideCard);
    document.documentElement.append(host);
  }

  function showLoadingCard(word, rect) {
    ensureCard();
    shadow.querySelector(".word").textContent = word;
    showLoadingMessage("Reading the sentence…");
    positionCard(rect);
  }

  function showLoadingMessage(message) {
    if (!host?.isConnected) {
      return;
    }

    const body = shadow.querySelector(".body");
    const loading = document.createElement("div");
    loading.className = "loading";

    const dots = document.createElement("span");
    dots.className = "dots";
    dots.setAttribute("aria-hidden", "true");
    dots.append(
      document.createElement("i"),
      document.createElement("i"),
      document.createElement("i")
    );

    loading.append(dots, document.createTextNode(message));
    body.replaceChildren(loading);
  }

  /**
   * The word's meanings, numbered, the way the Reader page in Library Universe
   * lists them. The first is the meaning it carries in the sentence that was
   * selected.
   *
   * A card carries two languages and they need not agree — Arabic meanings for
   * a German word are the ordinary case for a reader who chose Arabic — so the
   * direction is set per element. The example sentence follows the word;
   * everything else follows the meanings.
   */
  function showSenses(senses, language, sourceLanguage) {
    if (!host?.isConnected) {
      return;
    }

    const meaningsDir = directionOf(language);
    const wordDir = directionOf(sourceLanguage);

    const word = shadow.querySelector(".word");
    if (wordDir) {
      word.setAttribute("dir", wordDir);
    } else {
      word.removeAttribute("dir");
    }

    const body = shadow.querySelector(".body");
    const list = document.createElement("ol");
    list.className = "senses";

    for (const sense of senses) {
      const item = document.createElement("li");

      const text = document.createElement("div");
      text.className = "sense";

      if (sense.partOfSpeech) {
        const partOfSpeech = document.createElement("span");
        partOfSpeech.className = "eyebrow";
        partOfSpeech.textContent = sense.partOfSpeech;
        text.append(partOfSpeech);
      }

      const meaning = document.createElement("p");
      meaning.className = "meaning";
      meaning.textContent = sense.meaning;
      if (meaningsDir) {
        meaning.setAttribute("dir", meaningsDir);
      }
      text.append(meaning);

      if (sense.example) {
        const example = document.createElement("p");
        example.className = "example";
        example.textContent = sense.example;
        if (wordDir) {
          example.setAttribute("dir", wordDir);
        }
        text.append(example);
      }

      item.append(text);
      list.append(item);
    }

    body.replaceChildren(list);
    showLanguagePicker(body, language);
  }

  /** `rtl` when this language needs it, per the list the server sent. */
  function directionOf(code) {
    if (!code || !languages) {
      return null;
    }

    const option = languages.options?.find((entry) => entry.code === code);
    return option?.rtl ? "rtl" : null;
  }

  /**
   * The language the card is written in, and the way to ask again in another.
   *
   * It is drawn only once the list is known, and never blocks the meanings: a
   * reader who does not care about the language sees the card land exactly as
   * before, and the row appears underneath a moment later.
   */
  function showLanguagePicker(body, language) {
    // Only the very first call has to wait for the list; every later one is
    // answered from memory. That first wait is long enough for a reader to
    // select another word, so the answer is discarded if they did.
    const pickerRequest = requestId;

    loadLanguages((known) => {
      // The card may have been closed, or moved on to another word, while the
      // list was being fetched.
      if (
        pickerRequest !== requestId ||
        !host?.isConnected ||
        !body.isConnected ||
        !known.options?.length
      ) {
        return;
      }

      const footer = document.createElement("div");
      footer.className = "footer";

      const select = document.createElement("select");
      select.setAttribute("aria-label", "Explain in");

      for (const option of known.options) {
        const element = document.createElement("option");
        element.value = option.code;
        element.textContent = option.label;
        select.append(element);
      }

      // What this card is written in, which for a monolingual lookup is a real
      // language rather than the `source` that was asked for. Falling back to
      // the standing choice keeps the row honest on an older answer.
      const shown = known.options.some((option) => option.code === language)
        ? language
        : known.language;
      if (shown) {
        select.value = shown;
      }

      select.addEventListener("change", () => askAgainIn(select.value));

      footer.append(select);
      body.append(footer);
    });
  }

  function showError(message, onConnect = null) {
    if (!host?.isConnected) {
      return;
    }

    const body = shadow.querySelector(".body");
    const error = document.createElement("div");
    error.className = "error";
    error.textContent = message;
    body.replaceChildren(error);

    if (onConnect) {
      const button = document.createElement("button");
      button.className = "settings";
      button.type = "button";
      button.textContent = "Connect account";
      button.addEventListener("click", onConnect);
      body.append(button);
    }
  }

  function positionCard(rect) {
    const card = shadow.querySelector(".card");
    const gap = 10;
    const edge = 12;
    const cardWidth = Math.min(340, window.innerWidth - edge * 2);
    let left = rect.left + rect.width / 2 - cardWidth / 2;

    left = Math.max(edge, Math.min(left, window.innerWidth - cardWidth - edge));
    card.style.left = `${left}px`;
    card.style.top = `${Math.min(rect.bottom + gap, window.innerHeight - edge)}px`;

    window.requestAnimationFrame(() => {
      const cardRect = card.getBoundingClientRect();

      if (cardRect.bottom > window.innerHeight - edge) {
        card.style.top = `${Math.max(edge, rect.top - cardRect.height - gap)}px`;
      }
    });
  }

  function handleOutsidePointerDown(event) {
    if (!host?.isConnected) {
      return;
    }

    if (event.composedPath().includes(host)) {
      return;
    }

    hideCard();
  }

  function hideCard() {
    requestId += 1;
    host?.remove();
    host = null;
    shadow = null;
    // Nothing left to ask again about. The language list is kept: it belongs to
    // the page, not to any one card.
    current = null;
  }
})();
