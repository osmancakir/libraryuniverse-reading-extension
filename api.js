import {
  ACCOUNT_KEY,
  EXPLAIN_PATH,
  PAIR_PATH,
  PENDING_CONNECTION_KEY,
  SAFARI_PAIR_CALLBACK_PATH,
  SESSION_PATH,
  TOKEN_KEY,
  apiUrl,
  getApiOrigin
} from "./config.js";

/**
 * Pairing with Library Universe and calling its API on the user's behalf.
 *
 * Chrome uses `identity.launchWebAuthFlow`. Safari does not implement that API,
 * so it opens the same consent screen in a tab and returns through a pinned
 * HTTPS callback page that only the Safari build injects a script into.
 */

const PENDING_CONNECTION_MAX_AGE = 15 * 60 * 1000;

/** Thrown when the user needs to (re)connect their account. */
export class NotConnectedError extends Error {
  constructor(message = "Connect your Library Universe account to explain words.") {
    super(message);
    this.name = "NotConnectedError";
  }
}

export async function getStoredToken() {
  const stored = await chrome.storage.local.get(TOKEN_KEY);
  const token = stored?.[TOKEN_KEY];
  return typeof token === "string" && token ? token : null;
}

export async function getStoredAccount() {
  const stored = await chrome.storage.local.get(ACCOUNT_KEY);
  return stored?.[ACCOUNT_KEY] ?? null;
}

async function storeToken(token) {
  await chrome.storage.local.set({ [TOKEN_KEY]: token });
}

async function forgetConnection() {
  await chrome.storage.local.remove([TOKEN_KEY, ACCOUNT_KEY]);
}

/**
 * Opens the pairing page and stores the token it returns.
 * Resolves with the connected account.
 */
export async function connect() {
  // Round-tripped through the website so a stray redirect cannot hand us a
  // token we never asked for.
  const state = crypto.randomUUID();
  const apiOrigin = await getApiOrigin();
  const authUrl = new URL(PAIR_PATH, apiOrigin);

  if (typeof chrome.identity?.launchWebAuthFlow === "function") {
    const redirectUri = chrome.identity.getRedirectURL();
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("state", state);

    const resultUrl = await chrome.identity.launchWebAuthFlow({
      url: authUrl.toString(),
      interactive: true
    });

    if (!resultUrl) {
      throw new Error("Connecting was cancelled.");
    }

    await acceptPairingResult(resultUrl, state);
    const session = await fetchSession();
    return session.user;
  }

  // Safari's identity API is unsupported. Apple recommends starting OAuth in
  // a new tab; the HTTPS callback is picked up by auth-callback.js.
  const redirectUri = new URL(SAFARI_PAIR_CALLBACK_PATH, apiOrigin).toString();
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);

  await chrome.storage.local.set({
    [PENDING_CONNECTION_KEY]: {
      state,
      apiOrigin: new URL(apiOrigin).origin,
      createdAt: Date.now()
    }
  });

  try {
    await chrome.tabs.create({ url: authUrl.toString() });
  } catch (error) {
    await chrome.storage.local.remove(PENDING_CONNECTION_KEY);
    throw error;
  }

  // The consent screen is now responsible for completing the connection. The
  // options page notices the token through storage.onChanged.
  return null;
}

/**
 * Completes Safari's new-tab pairing flow.
 *
 * The callback's location is checked against runtime.MessageSender, and the
 * result is protected by the stored one-time state.
 */
export async function completeSafariConnection(callbackUrl, senderUrl) {
  const expectedUrl = new URL(
    SAFARI_PAIR_CALLBACK_PATH,
    await getApiOrigin()
  );
  let resultUrl;
  let sourceUrl;

  try {
    resultUrl = new URL(callbackUrl);
    sourceUrl = new URL(senderUrl);
  } catch {
    throw new Error("Library Universe returned an invalid connection response.");
  }

  if (
    resultUrl.origin !== expectedUrl.origin ||
    resultUrl.pathname !== expectedUrl.pathname ||
    sourceUrl.origin !== expectedUrl.origin ||
    sourceUrl.pathname !== expectedUrl.pathname
  ) {
    throw new Error("Library Universe returned an invalid connection response.");
  }

  const stored = await chrome.storage.local.get(PENDING_CONNECTION_KEY);
  const pending = stored?.[PENDING_CONNECTION_KEY];

  if (
    !pending ||
    typeof pending.state !== "string" ||
    pending.apiOrigin !== expectedUrl.origin ||
    typeof pending.createdAt !== "number"
  ) {
    throw new Error("This connection request is no longer active. Start again.");
  }

  if (Date.now() - pending.createdAt > PENDING_CONNECTION_MAX_AGE) {
    await chrome.storage.local.remove(PENDING_CONNECTION_KEY);
    throw new Error("This connection request expired. Start again.");
  }

  await acceptPairingResult(resultUrl.toString(), pending.state);
  await chrome.storage.local.remove(PENDING_CONNECTION_KEY);
  const session = await fetchSession();
  return session.user;
}

async function acceptPairingResult(resultUrl, expectedState) {
  const result = new URLSearchParams(new URL(resultUrl).hash.slice(1));

  if (result.get("state") !== expectedState) {
    throw new Error("The response did not match this request. Please try again.");
  }

  const error = result.get("error");
  if (error) {
    throw new Error(
      error === "access_denied"
        ? "Connecting was cancelled."
        : "Library Universe could not connect this extension."
    );
  }

  const token = result.get("token");
  if (!token) {
    throw new Error("Library Universe did not return a token. Please try again.");
  }

  await storeToken(token);
}

/** Revokes the token server-side, then forgets it locally either way. */
export async function disconnect() {
  const token = await getStoredToken();

  if (token) {
    try {
      await fetch(await apiUrl(SESSION_PATH), {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch {
      // The local token is cleared regardless; it expires server-side anyway.
    }
  }

  await forgetConnection();
}

async function request(path, init = {}) {
  const token = await getStoredToken();

  if (!token) {
    throw new NotConnectedError();
  }

  let response;
  try {
    response = await fetch(await apiUrl(path), {
      ...init,
      headers: {
        ...init.headers,
        Authorization: `Bearer ${token}`
      }
    });
  } catch {
    throw new Error("Library Universe could not be reached. Check your connection.");
  }

  if (response.status === 401) {
    // The token was revoked or expired: stop pretending we are connected.
    await forgetConnection();
    throw new NotConnectedError("Your connection expired. Connect your account again.");
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(data?.error || `Library Universe request failed (${response.status}).`);
  }

  return data;
}

/** The account this extension is paired with, plus today's usage. */
export async function fetchSession() {
  const data = await request(SESSION_PATH);

  if (data?.user) {
    await chrome.storage.local.set({ [ACCOUNT_KEY]: data.user });
  }

  return data;
}

/**
 * Explains one word in its sentence.
 *
 * `pageUrl` and `pageTitle` are what the word is filed under on the Reader
 * page in Library Universe. They are optional: an explanation still works
 * without them, it just cannot be traced back to what was being read.
 */
export async function explainWord({ word, sentence, pageUrl, pageTitle }) {
  const trimmedWord = typeof word === "string" ? word.trim() : "";
  const trimmedSentence = typeof sentence === "string" ? sentence.trim() : "";

  if (!trimmedWord || !trimmedSentence) {
    throw new Error("Select one word in a sentence first.");
  }

  const data = await request(EXPLAIN_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      word: trimmedWord,
      sentence: trimmedSentence,
      ...(typeof pageUrl === "string" && pageUrl ? { pageUrl } : {}),
      ...(typeof pageTitle === "string" && pageTitle ? { pageTitle } : {})
    })
  });

  const explanation = data?.explanation;

  if (typeof explanation !== "string" || !explanation.trim()) {
    throw new Error("No explanation came back. Please try again.");
  }

  return explanation.trim();
}
