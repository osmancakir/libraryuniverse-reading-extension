import {
  NotConnectedError,
  UpdateRequiredError,
  checkForUpdate,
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
    return { senses: await explainWord(payload ?? {}) };
  },

  async CONNECT_ACCOUNT() {
    return { user: await connect() };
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
      return {
        connected: true,
        user: session.user,
        quota: session.quota,
        extension: session.extension
      };
    } catch (error) {
      if (error instanceof NotConnectedError) {
        return { connected: false, user: null };
      }
      // Offline or server trouble: report the account we already knew about.
      return { connected: true, user: await getStoredAccount(), error: error.message };
    }
  },

  async CHECK_FOR_UPDATE() {
    return { updateCheck: await checkForUpdate() };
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

  handler(message.payload)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch(async (error) => {
      let updateCheck = null;
      if (error instanceof UpdateRequiredError) {
        try {
          updateCheck = await checkForUpdate();
        } catch {
          // The server's useful update instruction still reaches the user.
        }
      }

      sendResponse({
        ok: false,
        error: error.message,
        // Lets the page offer the right recovery instead of a dead end.
        needsConnect: error instanceof NotConnectedError,
        updateRequired: error instanceof UpdateRequiredError,
        updateCheck
      });
    });

  return true;
});
