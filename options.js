import {
  DEFAULT_API_ORIGIN,
  READER_PATH,
  getApiOrigin,
  setApiOrigin
} from "./config.js";

const connection = document.querySelector("#connection");
const readerLink = document.querySelector("#reader-link");
const connectButton = document.querySelector("#connect");
const disconnectButton = document.querySelector("#disconnect");
const status = document.querySelector("#status");
const originForm = document.querySelector("#origin-form");
const originInput = document.querySelector("#api-origin");

void restore();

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

originForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  try {
    // The token belongs to one server, so it cannot follow us to another.
    await send({ type: "DISCONNECT_ACCOUNT" });
    const origin = await setApiOrigin(originInput.value);
    originInput.value = origin === DEFAULT_API_ORIGIN ? "" : origin;
    setStatus(`Now using ${origin}. Connect your account again.`);
    await refreshConnection();
  } catch {
    setStatus("Enter a full address, for example http://localhost:3000.", true);
  }
});

async function restore() {
  const origin = await getApiOrigin();
  originInput.value = origin === DEFAULT_API_ORIGIN ? "" : origin;
  await refreshConnection();
}

async function refreshConnection() {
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

function send(message) {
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

function setStatus(message, isError = false) {
  status.textContent = message ?? "";
  status.classList.toggle("error", Boolean(isError));
}
