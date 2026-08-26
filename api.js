import {
  ACCOUNT_KEY,
  EXPLAIN_PATH,
  LANGUAGE_KEY,
  LANGUAGES_KEY,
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
  await chrome.storage.local.remove([TOKEN_KEY, ACCOUNT_KEY, LANGUAGE_KEY]);
}

/**
 * What language cards should be written in.
 *
 * A cached copy of an account setting, so the very first lookup after a browser
 * restart does not have to fetch the session before it can ask. Missing means
 * "we do not know yet": the request then leaves the field out and the server
 * answers from the account, which is the right answer anyway.
 */
export async function getStoredLanguage() {
  const stored = await chrome.storage.local.get(LANGUAGE_KEY);
  const language = stored?.[LANGUAGE_KEY];
  return typeof language === "string" && language ? language : null;
}

/**
 * The languages on offer, as the server last listed them.
 *
 * The list is never hardcoded here. Library Universe decides which languages it
 * writes well enough to offer, so adding one is a deploy rather than a Chrome
 * Web Store review, and this build renders whatever arrives.
 */
export async function getStoredLanguages() {
  const stored = await chrome.storage.local.get(LANGUAGES_KEY);
  const options = stored?.[LANGUAGES_KEY];
  return Array.isArray(options) ? options : [];
}

/** The languages and the choice, as they came back from the server. */
function readLanguages(data) {
  const options = Array.isArray(data?.options)
    ? data.options
        .map((option) => ({
          code: typeof option?.code === "string" ? option.code : "",
          label: typeof option?.label === "string" ? option.label : "",
          rtl: option?.rtl === true
        }))
        .filter((option) => option.code && option.label)
    : [];

  const explanationLanguage =
    typeof data?.explanationLanguage === "string" && data.explanationLanguage
      ? data.explanationLanguage
      : null;

  return { options, explanationLanguage };
}

/**
 * Changes the language for the whole account, not just this browser: the words
 * collected here and the ones looked up on the Reader page are one list, and
 * one list should not come back in two languages.
 */
export async function setExplanationLanguage(language) {
  const data = await request(SESSION_PATH, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language })
  });

  const stored = data?.explanationLanguage ?? language;
  await chrome.storage.local.set({ [LANGUAGE_KEY]: stored });
  return stored;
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

  const languages = readLanguages(data?.languages);
  const cached = {};
  if (languages.options.length) {
    cached[LANGUAGES_KEY] = languages.options;
  }
  if (languages.explanationLanguage) {
    cached[LANGUAGE_KEY] = languages.explanationLanguage;
  }
  if (Object.keys(cached).length) {
    await chrome.storage.local.set(cached);
  }

  return { ...data, languages };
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
 * Nothing here says what language the page is in — the sentence already does,
 * and the server reads it off. `language` is the other direction: what the
 * meanings should come back in. It is the reader's standing choice unless a
 * card asked for something else, and leaving it out is a valid request that the
 * server answers from the account.
 *
 * `pageUrl` and `pageTitle` are what the word is filed under on the Reader
 * page. They are optional: the lookup still works without them, it just cannot
 * be traced back to what was being read.
 */
export async function explainWord({
  word,
  sentence,
  pageUrl,
  pageTitle,
  language
}) {
  const trimmedWord = typeof word === "string" ? word.trim() : "";
  const trimmedSentence = typeof sentence === "string" ? sentence.trim() : "";

  if (!trimmedWord || !trimmedSentence) {
    throw new Error("Select one word in a sentence first.");
  }

  const asked =
    typeof language === "string" && language
      ? language
      : await getStoredLanguage();

  const data = await request(EXPLAIN_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      word: trimmedWord,
      sentence: trimmedSentence,
      ...(typeof pageUrl === "string" && pageUrl ? { pageUrl } : {}),
      ...(typeof pageTitle === "string" && pageTitle ? { pageTitle } : {}),
      ...(asked ? { language: asked } : {})
    })
  });

  const senses = readSenses(data?.senses);

  if (senses.length === 0) {
    throw new Error("No explanation came back. Please try again.");
  }

  // What the card is actually showing. A monolingual lookup only resolves to a
  // real language on the server, so this is the first place it is known.
  return {
    senses,
    language: readLine(data?.language) || null,
    sourceLanguage: readLine(data?.sourceLanguage) || null
  };
}
