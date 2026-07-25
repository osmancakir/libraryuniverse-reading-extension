(() => {
  const HOST_ID = "wic-extension-root";
  const MAX_WORD_LENGTH = 80;
  const MAX_SENTENCE_LENGTH = 600;
  const SELECTION_DELAY = 320;

  let selectionTimer;
  let requestId = 0;
  let host;
  let shadow;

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

    showLoadingCard(word, rect);
    explain(word, sentence);
  }

  function explain(word, sentence) {
    const currentRequest = ++requestId;

    chrome.runtime.sendMessage(
      {
        type: "EXPLAIN_WORD",
        payload: { word, sentence }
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

        showExplanation(response.explanation);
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
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          color-scheme: light;
        }

        .card {
          box-sizing: border-box;
          position: fixed;
          width: min(340px, calc(100vw - 24px));
          overflow: hidden;
          border: 1px solid rgba(42, 37, 32, 0.12);
          border-radius: 15px;
          background: #fffdf9;
          box-shadow:
            0 18px 50px rgba(41, 35, 29, 0.18),
            0 2px 8px rgba(41, 35, 29, 0.08);
          color: #27231f;
          font-family:
            Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI",
            sans-serif;
          font-size: 14px;
          line-height: 1.5;
          animation: enter 140ms ease-out;
        }

        .top {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 13px 13px 8px 15px;
        }

        .mark {
          display: grid;
          width: 26px;
          height: 26px;
          flex: 0 0 auto;
          place-items: center;
          border-radius: 8px;
          background: #eae4ff;
          color: #5b42c2;
          font-family: Georgia, serif;
          font-size: 16px;
          font-weight: 700;
        }

        .word {
          min-width: 0;
          flex: 1;
          overflow: hidden;
          font-family: Georgia, "Times New Roman", serif;
          font-size: 19px;
          font-weight: 700;
          letter-spacing: -0.01em;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .close {
          display: grid;
          width: 28px;
          height: 28px;
          padding: 0;
          place-items: center;
          border: 0;
          border-radius: 8px;
          background: transparent;
          color: #77716b;
          cursor: pointer;
          font: 18px/1 ui-sans-serif, sans-serif;
        }

        .close:hover {
          background: #f2eee8;
          color: #27231f;
        }

        .body {
          padding: 2px 15px 15px;
          color: #4c4741;
        }

        .loading {
          display: flex;
          align-items: center;
          gap: 9px;
          color: #77716b;
        }

        .dots {
          display: inline-flex;
          gap: 3px;
        }

        .dots i {
          width: 5px;
          height: 5px;
          border-radius: 50%;
          background: #7862d2;
          animation: pulse 900ms infinite ease-in-out;
        }

        .dots i:nth-child(2) {
          animation-delay: 120ms;
        }

        .dots i:nth-child(3) {
          animation-delay: 240ms;
        }

        .error {
          color: #8b332b;
        }

        .settings {
          margin-top: 10px;
          padding: 7px 10px;
          border: 0;
          border-radius: 8px;
          background: #5b42c2;
          color: white;
          cursor: pointer;
          font: 600 12px/1.2 ui-sans-serif, sans-serif;
        }

        @keyframes enter {
          from {
            opacity: 0;
            transform: translateY(4px) scale(0.985);
          }
        }

        @keyframes pulse {
          0%, 70%, 100% {
            opacity: 0.28;
            transform: translateY(0);
          }
          35% {
            opacity: 1;
            transform: translateY(-2px);
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .card, .dots i {
            animation: none;
          }
        }
      </style>
      <aside class="card" role="status" aria-live="polite">
        <div class="top">
          <span class="mark" aria-hidden="true">a</span>
          <strong class="word"></strong>
          <button class="close" type="button" aria-label="Close">×</button>
        </div>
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

  function showExplanation(explanation) {
    if (!host?.isConnected) {
      return;
    }

    const body = shadow.querySelector(".body");
    body.textContent = explanation;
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
  }
})();
