import { READER_PATH, getApiOrigin } from "./config.js";

const connection = document.querySelector("#connection");
const readerLink = document.querySelector("#reader-link");
const connectButton = document.querySelector("#connect");
const disconnectButton = document.querySelector("#disconnect");
const updateButton = document.querySelector("#update");
const extensionVersion = document.querySelector("#extension-version");
const languagePanel = document.querySelector("#language-panel");
const languageSelect = document.querySelector("#explanation-language");
const status = document.querySelector("#status");

extensionVersion.textContent = chrome.runtime.getManifest().version;

void refreshConnection();

connectButton.addEventListener("click", async () => {
  setBusy(connectButton, "Opening Library Universe…");
  setStatus("");

  const response = await send({ type: "CONNECT_ACCOUNT" });

  if (!response.ok) {
    setStatus(response.error, true);
    await refreshConnection();
    return;
  }

  setStatus("Connected. Select a word on any page to try it.");
  await refreshConnection();
});

disconnectButton.addEventListener("click", async () => {
  setBusy(disconnectButton, "Disconnecting…");
  setStatus("");

  const response = await send({ type: "DISCONNECT_ACCOUNT" });

  setStatus(
    response.ok ? "Disconnected." : response.error,
    !response.ok
  );
  await refreshConnection();
});

updateButton.addEventListener("click", async () => {
  setBusy(updateButton, "Checking…");
  setStatus("");

  const response = await send({ type: "CHECK_FOR_UPDATE" });
  updateButton.disabled = false;
  updateButton.textContent = "Check for update";

  if (!response.ok) {
    setStatus(response.error || "Chrome could not check for an update.", true);
    return;
  }

  const result = response.updateCheck;
  if (result?.status === "update_available") {
    setStatus(
      `Version ${result.version || "the latest release"} is ready. Close this page so Chrome can install it.`
    );
  } else if (result?.status === "no_update") {
    setStatus("Chrome reports that this is the newest available version.");
  } else if (result?.status === "throttled") {
    setStatus("Chrome checked recently. It will check again automatically.");
  } else {
    setStatus("Chrome will check for the update automatically.");
  }
});

/**
 * Changing the picker saves immediately.
 *
 * There is no Save button because there is nothing to review: the setting only
 * shows up on the next word looked up, and a picker that had to be confirmed
 * would leave people believing they had changed something when they had not.
 */
languageSelect.addEventListener("change", async () => {
  const language = languageSelect.value;
  languageSelect.disabled = true;
  setStatus("");

  const response = await send({ type: "SET_LANGUAGE", payload: { language } });
  languageSelect.disabled = false;

  if (!response.ok) {
    setStatus(response.error, true);
    // Put the picker back on whatever is actually stored, rather than leaving
    // it showing a choice the server never accepted.
    await refreshConnection();
    return;
  }

  languageSelect.value = response.language ?? language;
  setStatus("Saved. Your next lookup will use it.");
});

/**
 * Draws the picker from the list the server sent. The list is never hardcoded
 * here: Library Universe decides which languages it offers, so a new one
 * arrives without this build changing.
 */
function renderLanguages(languages) {
  const options = languages?.options ?? [];

  languagePanel.hidden = options.length === 0;
  if (options.length === 0) return;

  languageSelect.replaceChildren(
    ...options.map((option) => {
      const element = document.createElement("option");
      element.value = option.code;
      element.textContent = option.label;
      return element;
    })
  );

  if (languages.explanationLanguage) {
    languageSelect.value = languages.explanationLanguage;
  }
}

export async function refreshConnection() {
  const response = await send({ type: "GET_STATUS" });
  const account = response.ok ? response.user : null;
  const isConnected = Boolean(response.ok && response.connected && account);

  connectButton.hidden = isConnected;
  connectButton.disabled = false;
  connectButton.textContent = "Connect Library Universe";

  disconnectButton.hidden = !isConnected;
  disconnectButton.disabled = false;
  disconnectButton.textContent = "Disconnect";

  updateButton.hidden = true;
  updateButton.disabled = false;
  updateButton.textContent = "Check for update";

  // Where the words collected while reading can be reviewed.
  readerLink.hidden = !isConnected;
  readerLink.href = new URL(READER_PATH, await getApiOrigin()).toString();

  if (!isConnected) {
    // Nothing to set a language for yet, and no list to set it from.
    languagePanel.hidden = true;
    render("Not connected yet.");
    return;
  }

  renderLanguages(response.languages);

  const name = account.name || account.username;
  const quota = response.quota;
  const compatibility = response.extension;

  if (compatibility?.updateAvailable) {
    updateButton.hidden = false;
    setStatus(
      compatibility.updateRequired
        ? `Version ${compatibility.latestVersion} is required to continue.`
        : `Version ${compatibility.latestVersion} is available. Chrome normally installs it automatically.`,
      Boolean(compatibility.updateRequired)
    );
  }

  render(
    `Connected as ${name}`,
    account.email,
    quota ? `${quota.remaining} of ${quota.limit} lookups left today` : null
  );
}

function render(title, ...lines) {
  const heading = document.createElement("p");
  heading.className = "connection-title";
  heading.textContent = title;

  const details = lines.filter(Boolean).map((line) => {
    const paragraph = document.createElement("p");
    paragraph.className = "connection-detail";
    paragraph.textContent = line;
    return paragraph;
  });

  connection.replaceChildren(heading, ...details);
}

export function send(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          error: "The extension was reloaded. Reopen this page and try again."
        });
        return;
      }

      resolve(response ?? { ok: false, error: "No response from the extension." });
    });
  });
}

function setBusy(button, label) {
  button.disabled = true;
  button.textContent = label;
}

export function setStatus(message, isError = false) {
  status.textContent = message ?? "";
  status.classList.toggle("error", Boolean(isError));
}
