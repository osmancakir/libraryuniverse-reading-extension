/** Production server paths and local storage keys. */

export const DEFAULT_API_ORIGIN = "https://libraryuniverse.com";

export const PAIR_PATH = "/extension/pair";
/** HTTPS relay page used because Safari does not implement browser.identity. */
export const SAFARI_PAIR_CALLBACK_PATH = "/extension/pair/safari";
/** Where the words collected while reading can be reviewed. */
export const READER_PATH = "/reader";
export const EXPLAIN_PATH = "/resources/extension/explain";
export const SESSION_PATH = "/resources/extension/session";

export const TOKEN_KEY = "sessionToken";
export const ACCOUNT_KEY = "account";
export const PENDING_CONNECTION_KEY = "pendingConnection";

export async function getApiOrigin() {
  return DEFAULT_API_ORIGIN;
}

export async function apiUrl(path) {
  return new URL(path, DEFAULT_API_ORIGIN).toString();
}
