/**
 * Development server configuration.
 *
 * The dev build copies this file to `config.js`. It is deliberately excluded
 * from the Chrome Web Store package.
 */

export const DEFAULT_API_ORIGIN = "https://libraryuniverse.com";

export const PAIR_PATH = "/extension/pair";
export const READER_PATH = "/reader";
export const EXPLAIN_PATH = "/resources/extension/explain";
export const SESSION_PATH = "/resources/extension/session";

export const TOKEN_KEY = "sessionToken";
export const ACCOUNT_KEY = "account";
/**
 * The language cards are written in, and the list of languages on offer. Both
 * are the server's, cached here only so a card can be asked for without a round
 * trip first and so the settings page has something to draw before it answers.
 * The account is the source of truth; the Reader page reads the same value.
 */
export const LANGUAGE_KEY = "explanationLanguage";
export const LANGUAGES_KEY = "languageOptions";
export const API_ORIGIN_KEY = "apiOrigin";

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
