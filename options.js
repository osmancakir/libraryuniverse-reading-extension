import { READER_PATH, getApiOrigin } from "./config.js";

const connection = document.querySelector("#connection");
const readerLink = document.querySelector("#reader-link");
const connectButton = document.querySelector("#connect");
const disconnectButton = document.querySelector("#disconnect");
const updateButton = document.querySelector("#update");
const extensionVersion = document.querySelector("#extension-version");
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
    render("Not connected yet.");
    return;
  }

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
