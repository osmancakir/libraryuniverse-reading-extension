(() => {
  // This file is included only by Safari builds and only on the exact relay
  // path. The background script independently validates this sender URL and
  // the one-time state before accepting a token.
  const callbackUrl = location.href;

  try {
    history.replaceState(null, "", `${location.pathname}${location.search}`);
  } catch {
    // Removing the token fragment from the address bar is best effort.
  }

  chrome.runtime.sendMessage(
    {
      type: "COMPLETE_SAFARI_CONNECTION",
      payload: { callbackUrl }
    },
    (response) => {
      const error = chrome.runtime.lastError;
      renderResult(
        !error && response?.ok,
        error
          ? "The extension was reloaded. Start the connection again."
          : response?.error
      );
    }
  );

  function renderResult(success, errorMessage) {
    const render = () => {
      document.title = success
        ? "Connected — Word in Context"
        : "Connection failed — Word in Context";

      const style = document.createElement("style");
      style.textContent = `
        :root { color-scheme: light dark; }
        * { box-sizing: border-box; }
        body {
          margin: 0;
          min-height: 100vh;
          display: grid;
          place-items: center;
          padding: 24px;
          background: #f5f3ed;
          color: #171715;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        main {
          width: min(100%, 480px);
          padding: 32px;
          border: 1px solid rgba(23, 23, 21, .16);
          background: #fffefa;
          box-shadow: 0 18px 50px rgba(23, 23, 21, .09);
        }
        .wordmark {
          margin: 0 0 28px;
          color: #876d31;
          font-size: 12px;
          font-weight: 700;
          letter-spacing: .2em;
          text-transform: uppercase;
        }
        h1 {
          margin: 0 0 12px;
          font-family: Georgia, serif;
          font-size: clamp(28px, 7vw, 40px);
          font-weight: 400;
          line-height: 1.1;
        }
        p { margin: 0; font-size: 16px; line-height: 1.6; }
      `;

      const main = document.createElement("main");
      const wordmark = document.createElement("p");
      const heading = document.createElement("h1");
      const detail = document.createElement("p");

      wordmark.className = "wordmark";
      wordmark.textContent = "Library Universe";
      heading.textContent = success
        ? "Your account is connected."
        : "The connection did not finish.";
      detail.textContent = success
        ? "You can close this tab and return to your reading."
        : errorMessage || "Return to the extension settings and try again.";

      main.append(wordmark, heading, detail);
      document.head.append(style);
      document.body.replaceChildren(main);
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", render, { once: true });
    } else {
      render();
    }
  }
})();
