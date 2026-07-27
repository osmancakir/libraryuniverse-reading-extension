import {
  NotConnectedError,
  completeSafariConnection,
  connect,
  disconnect,
  explainWord,
  fetchSession,
  getStoredAccount,
  getStoredToken
} from "./api.js";

/**
 * Message broker between the page (content.js), the settings page, and the
 * Library Universe API. All network calls happen here, in the service worker.
 */

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") {
    chrome.runtime.openOptionsPage();
  }
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

const handlers = {
  async EXPLAIN_WORD(payload) {
    return { explanation: await explainWord(payload ?? {}) };
  },

  async CONNECT_ACCOUNT() {
    const user = await connect();
    return { user, pending: !user };
  },

  async COMPLETE_SAFARI_CONNECTION(payload, sender) {
    const senderUrl = sender?.url || sender?.tab?.url;
    return {
      user: await completeSafariConnection(payload?.callbackUrl, senderUrl)
    };
  },

  async DISCONNECT_ACCOUNT() {
    await disconnect();
    return { connected: false };
  },

  async GET_STATUS() {
    const token = await getStoredToken();

    if (!token) {
      return { connected: false, user: null };
    }

    try {
      const session = await fetchSession();
      return { connected: true, user: session.user, quota: session.quota };
    } catch (error) {
      if (error instanceof NotConnectedError) {
        return { connected: false, user: null };
      }
      // Offline or server trouble: report the account we already knew about.
      return { connected: true, user: await getStoredAccount(), error: error.message };
    }
  }
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const type = message?.type;

  // Own properties only, so a message type like "constructor" cannot reach
  // something inherited from Object.prototype.
  if (typeof type !== "string" || !Object.hasOwn(handlers, type)) {
    return false;
  }

  const handler = handlers[type];

  handler(message.payload, _sender)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) =>
      sendResponse({
        ok: false,
        error: error.message,
        // Lets the page offer a "Connect account" button instead of a dead end.
        needsConnect: error instanceof NotConnectedError
      })
    );

  return true;
});
