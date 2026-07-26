/** Production server paths and local storage keys. */

export const DEFAULT_API_ORIGIN = "https://libraryuniverse.com";

export const PAIR_PATH = "/extension/pair";
/** Where the words collected while reading can be reviewed. */
export const READER_PATH = "/reader";
export const EXPLAIN_PATH = "/resources/extension/explain";
export const SESSION_PATH = "/resources/extension/session";

export const TOKEN_KEY = "sessionToken";
export const ACCOUNT_KEY = "account";

export async function getApiOrigin() {
  return DEFAULT_API_ORIGIN;
}

export async function apiUrl(path) {
  return new URL(path, DEFAULT_API_ORIGIN).toString();
}
