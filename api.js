import {
  ACCOUNT_KEY,
  EXPLAIN_PATH,
  PAIR_PATH,
  SESSION_PATH,
  TOKEN_KEY,
  apiUrl,
  getApiOrigin
} from "./config.js";

/**
 * Pairing with Library Universe and calling its API on the user's behalf.
 *
 * Pairing uses `chrome.identity.launchWebAuthFlow`: Chrome opens the normal
 * website in a window that shares the user's cookies, the user approves there,
 * and the site redirects to `https://<extension-id>.chromiumapp.org/` with a
 * token in the URL fragment. No password ever reaches the extension.
 */

/** Thrown when the user needs to (re)connect their account. */
export class NotConnectedError extends Error {
  constructor(message = "Connect your Library Universe account to explain words.") {
    super(message);
    this.name = "NotConnectedError";
  }
}

/** Thrown when the server no longer supports this installed extension build. */
export class UpdateRequiredError extends Error {
  constructor(message, extension = null) {
    super(message);
    this.name = "UpdateRequiredError";
    this.extension = extension;
  }
}

export function getExtensionVersion() {
  return chrome.runtime.getManifest().version;
}

/**
 * Ask Chrome for an update only in response to the server or an explicit user
 * action. Chrome already checks periodically, so this must not run on a timer.
 */
export async function checkForUpdate() {
  if (typeof chrome.runtime.requestUpdateCheck !== "function") {
    return { status: "unavailable" };
  }
  return chrome.runtime.requestUpdateCheck();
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
  const redirectUri = chrome.identity.getRedirectURL();
  // Round-tripped through the website so a stray redirect cannot hand us a
  // token we never asked for.
  const state = crypto.randomUUID();

  const authUrl = new URL(PAIR_PATH, await getApiOrigin());
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);

  const resultUrl = await chrome.identity.launchWebAuthFlow({
    url: authUrl.toString(),
    interactive: true
  });

  if (!resultUrl) {
    throw new Error("Connecting was cancelled.");
  }

  const result = new URLSearchParams(new URL(resultUrl).hash.slice(1));

  if (result.get("state") !== state) {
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

  // Confirm the token works and cache who it belongs to for the options page.
  const session = await fetchSession();
  return session.user;
}

/** Revokes the token server-side, then forgets it locally either way. */
export async function disconnect() {
  const token = await getStoredToken();

  if (token) {
    try {
      await fetch(await apiUrl(SESSION_PATH), {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Extension-Version": getExtensionVersion()
        }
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
        Authorization: `Bearer ${token}`,
        "X-Extension-Version": getExtensionVersion()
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
    if (response.status === 426 && data?.code === "extension_update_required") {
      throw new UpdateRequiredError(
        data.error || "Word in Context needs an update.",
        data.extension ?? null
      );
    }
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

/** The most meanings a card shows, however many the server sends. */
const MAX_SENSES = 4;

function readLine(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** The senses as the server sends them, with anything unusable dropped. */
function readSenses(rawSenses) {
  if (!Array.isArray(rawSenses)) {
    return [];
  }

  return rawSenses
    .map((sense) => ({
      partOfSpeech: readLine(sense?.partOfSpeech),
      meaning: readLine(sense?.meaning),
      example: readLine(sense?.example)
    }))
    .filter((sense) => sense.meaning)
    .slice(0, MAX_SENSES);
}

/**
 * Looks one word up in the sentence it was selected in.
 *
 * The answer is the word's meanings, numbered, in the same shape the Reader
 * page in Library Universe shows. Sending the sentence is what puts the meaning
 * the word carries *there* first; the rest are its other common meanings.
 *
 * `pageUrl` and `pageTitle` are what the word is filed under on the Reader
 * page. They are optional: the lookup still works without them, it just cannot
 * be traced back to what was being read.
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

  const senses = readSenses(data?.senses);

  if (senses.length === 0) {
    throw new Error("No explanation came back. Please try again.");
  }

  return senses;
}
