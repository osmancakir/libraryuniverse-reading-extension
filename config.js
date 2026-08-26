/** Production server paths and local storage keys. */

export const DEFAULT_API_ORIGIN = "https://libraryuniverse.com";

export const PAIR_PATH = "/extension/pair";
/** Where the words collected while reading can be reviewed. */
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

export async function getApiOrigin() {
  return DEFAULT_API_ORIGIN;
}

export async function apiUrl(path) {
  return new URL(path, DEFAULT_API_ORIGIN).toString();
}
