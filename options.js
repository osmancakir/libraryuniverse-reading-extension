import { READER_PATH, TOKEN_KEY, getApiOrigin } from "./config.js";

const connection = document.querySelector("#connection");
const readerLink = document.querySelector("#reader-link");
const connectButton = document.querySelector("#connect");
const disconnectButton = document.querySelector("#disconnect");
const status = document.querySelector("#status");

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

  if (response.pending) {
    setStatus("Finish connecting in the Safari tab that just opened.");
    connectButton.disabled = false;
    connectButton.textContent = "Open connection again";
    return;
  }

  setStatus("Connected. Select a word on any page to try it.");
  await refreshConnection();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && Object.hasOwn(changes, TOKEN_KEY)) {
    void refreshConnection();
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    void refreshConnection();
  }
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

  // Where the words collected while reading can be reviewed.
  readerLink.hidden = !isConnected;
  readerLink.href = new URL(READER_PATH, await getApiOrigin()).toString();

  if (!isConnected) {
    render("Not connected yet.");
    return;
  }

  const name = account.name || account.username;
  const quota = response.quota;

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
