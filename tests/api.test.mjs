import assert from "node:assert/strict";
import test from "node:test";

/**
 * The chrome and fetch stubs have to exist before api.js is imported, because
 * the module reads them from the global scope the moment it is used.
 */

const EXTENSION_ID = "abcdefghijklmnopabcdefghijklmnop";
const REDIRECT_URI = `https://${EXTENSION_ID}.chromiumapp.org/`;

const storage = new Map();
const fetchCalls = [];
const authFlowCalls = [];

let fetchImpl = () => jsonResponse({ explanation: "A short explanation." });
let authFlowImpl = ({ url }) => {
  const state = new URL(url).searchParams.get("state");
  return `${REDIRECT_URI}#token=lue_token&state=${state}`;
};

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

globalThis.chrome = {
  storage: {
    local: {
      async get(keys) {
        const wanted = Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(
          wanted.filter((key) => storage.has(key)).map((key) => [key, storage.get(key)])
        );
      },
      async set(items) {
        for (const [key, value] of Object.entries(items)) {
          storage.set(key, value);
        }
      },
      async remove(keys) {
        for (const key of Array.isArray(keys) ? keys : [keys]) {
          storage.delete(key);
        }
      }
    }
  },
  identity: {
    getRedirectURL: () => REDIRECT_URI,
    launchWebAuthFlow: async (options) => {
      authFlowCalls.push(options);
      return authFlowImpl(options);
    }
  }
};

globalThis.fetch = async (...args) => {
  fetchCalls.push(args);
  return fetchImpl(...args);
};

const { DEFAULT_API_ORIGIN, getApiOrigin, setApiOrigin } = await import("../config.js");
const {
  NotConnectedError,
  connect,
  disconnect,
  explainWord,
  getStoredToken
} = await import("../api.js");

function reset({ token = null, apiOrigin = null } = {}) {
  storage.clear();
  fetchCalls.length = 0;
  authFlowCalls.length = 0;
  fetchImpl = () => jsonResponse({ explanation: "A short explanation." });
  authFlowImpl = ({ url }) => {
    const state = new URL(url).searchParams.get("state");
    return `${REDIRECT_URI}#token=lue_token&state=${state}`;
  };

  if (token) storage.set("sessionToken", token);
  if (apiOrigin) storage.set("apiOrigin", apiOrigin);
}

test("sends the word and sentence to Library Universe, never to OpenAI", async () => {
  reset({ token: "lue_stored" });

  const explanation = await explainWord({
    word: "deliberate",
    sentence: "Her answer was deliberate, each word carefully chosen."
  });

  assert.equal(explanation, "A short explanation.");
  assert.equal(fetchCalls.length, 1);

  const [url, request] = fetchCalls[0];
  assert.equal(url, `${DEFAULT_API_ORIGIN}/resources/extension/explain`);
  assert.equal(request.method, "POST");
  assert.equal(request.headers.Authorization, "Bearer lue_stored");

  const body = JSON.parse(request.body);
  assert.equal(body.word, "deliberate");
  assert.match(body.sentence, /Her answer was deliberate/);
  assert.ok(!("apiKey" in body));
});

test("sends the page a word was read on so it can be filed in the reader", async () => {
  reset({ token: "lue_stored" });

  await explainWord({
    word: "deliberate",
    sentence: "Her answer was deliberate.",
    pageUrl: "https://example.com/essay",
    pageTitle: "An essay"
  });

  const body = JSON.parse(fetchCalls[0][1].body);
  assert.equal(body.pageUrl, "https://example.com/essay");
  assert.equal(body.pageTitle, "An essay");
});

test("omits the page entirely when the caller has none", async () => {
  reset({ token: "lue_stored" });

  await explainWord({
    word: "deliberate",
    sentence: "Her answer was deliberate.",
    pageUrl: "",
    pageTitle: ""
  });

  const body = JSON.parse(fetchCalls[0][1].body);
  assert.ok(!("pageUrl" in body));
  assert.ok(!("pageTitle" in body));
});

test("refuses to call the API when no account is connected", async () => {
  reset();

  await assert.rejects(
    explainWord({ word: "deliberate", sentence: "Her answer was deliberate." }),
    NotConnectedError
  );
  assert.equal(fetchCalls.length, 0);
});

test("requires both a word and its sentence", async () => {
  reset({ token: "lue_stored" });

  await assert.rejects(
    explainWord({ word: "deliberate", sentence: "  " }),
    /Select one word/
  );
  assert.equal(fetchCalls.length, 0);
});

test("forgets a token the server has rejected", async () => {
  reset({ token: "lue_revoked" });
  fetchImpl = () => jsonResponse({ error: "Not connected." }, 401);

  await assert.rejects(
    explainWord({ word: "deliberate", sentence: "Her answer was deliberate." }),
    NotConnectedError
  );
  assert.equal(await getStoredToken(), null);
});

test("surfaces the server's error message", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () =>
    jsonResponse({ error: "You have used today's 300 lookups." }, 429);

  await assert.rejects(
    explainWord({ word: "deliberate", sentence: "Her answer was deliberate." }),
    /today's 300 lookups/
  );
});

test("pairs through launchWebAuthFlow and stores the returned token", async () => {
  reset();
  fetchImpl = () => jsonResponse({ user: { username: "osman" }, quota: {} });

  const user = await connect();

  assert.equal(user.username, "osman");
  assert.equal(await getStoredToken(), "lue_token");

  const [options] = authFlowCalls;
  assert.equal(options.interactive, true);

  const authUrl = new URL(options.url);
  assert.equal(authUrl.origin, DEFAULT_API_ORIGIN);
  assert.equal(authUrl.pathname, "/extension/pair");
  assert.equal(authUrl.searchParams.get("redirect_uri"), REDIRECT_URI);
  assert.ok(authUrl.searchParams.get("state"));
});

test("rejects a pairing response whose state does not match the request", async () => {
  reset();
  authFlowImpl = () => `${REDIRECT_URI}#token=lue_attacker&state=not-our-state`;

  await assert.rejects(connect(), /did not match this request/);
  assert.equal(await getStoredToken(), null);
});

test("reports a cancelled pairing without storing anything", async () => {
  reset();
  authFlowImpl = ({ url }) => {
    const state = new URL(url).searchParams.get("state");
    return `${REDIRECT_URI}#error=access_denied&state=${state}`;
  };

  await assert.rejects(connect(), /cancelled/);
  assert.equal(await getStoredToken(), null);
});

test("disconnect revokes the token server-side and clears it locally", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () => jsonResponse({ revoked: true });

  await disconnect();

  const [url, request] = fetchCalls[0];
  assert.equal(url, `${DEFAULT_API_ORIGIN}/resources/extension/session`);
  assert.equal(request.method, "DELETE");
  assert.equal(await getStoredToken(), null);
});

test("disconnect still clears the token when the server cannot be reached", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () => {
    throw new Error("offline");
  };

  await disconnect();

  assert.equal(await getStoredToken(), null);
});

test("a configured origin overrides the default for every call", async () => {
  reset({ token: "lue_stored", apiOrigin: "http://localhost:3000" });

  await explainWord({ word: "deliberate", sentence: "Her answer was deliberate." });

  assert.equal(fetchCalls[0][0], "http://localhost:3000/resources/extension/explain");
});

test("falls back to the default origin when the stored one is unusable", async () => {
  reset({ apiOrigin: "not a url" });

  assert.equal(await getApiOrigin(), DEFAULT_API_ORIGIN);
});

test("normalises a saved origin and clears it when emptied", async () => {
  reset();

  assert.equal(await setApiOrigin("http://localhost:3000/some/path"), "http://localhost:3000");
  assert.equal(await getApiOrigin(), "http://localhost:3000");

  assert.equal(await setApiOrigin("  "), DEFAULT_API_ORIGIN);
  assert.equal(await getApiOrigin(), DEFAULT_API_ORIGIN);
});
