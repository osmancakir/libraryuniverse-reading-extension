/**
 * Where the extension talks to and what it keeps in local storage.
 *
 * There is no OpenAI key here, and there never should be. The extension only
 * ever holds a scoped bearer token issued by Library Universe.
 */

export const DEFAULT_API_ORIGIN = "https://libraryuniverse.com";

export const PAIR_PATH = "/extension/pair";
/** Where the words collected while reading can be reviewed. */
export const READER_PATH = "/reader";
export const EXPLAIN_PATH = "/resources/extension/explain";
export const SESSION_PATH = "/resources/extension/session";

export const TOKEN_KEY = "sessionToken";
export const ACCOUNT_KEY = "account";
export const API_ORIGIN_KEY = "apiOrigin";

/**
 * The origin can be overridden from the options page so the extension can be
 * pointed at a local server during development.
 */
export async function getApiOrigin() {
  const stored = await chrome.storage.local.get(API_ORIGIN_KEY);
  const origin = stored?.[API_ORIGIN_KEY];

  if (typeof origin !== "string" || !origin.trim()) {
    return DEFAULT_API_ORIGIN;
  }

  try {
    return new URL(origin).origin;
  } catch {
    return DEFAULT_API_ORIGIN;
  }
}

export async function setApiOrigin(origin) {
  const trimmed = typeof origin === "string" ? origin.trim() : "";

  if (!trimmed) {
    await chrome.storage.local.remove(API_ORIGIN_KEY);
    return DEFAULT_API_ORIGIN;
  }

  const { origin: normalized } = new URL(trimmed);
  await chrome.storage.local.set({ [API_ORIGIN_KEY]: normalized });
  return normalized;
}

export async function apiUrl(path) {
  return new URL(path, await getApiOrigin()).toString();
}
