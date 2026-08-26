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

const EXPLAIN_RESPONSE = {
  word: "deliberate",
  senses: [
    {
      partOfSpeech: "adjective",
      meaning: "Done on purpose, after thinking it over.",
      example: "Her answer was deliberate."
    },
    {
      partOfSpeech: "verb",
      meaning: "To think something over carefully.",
      example: "The jury deliberated for hours."
    }
  ]
};

let fetchImpl = () => jsonResponse(EXPLAIN_RESPONSE);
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
  runtime: {
    getManifest: () => ({ version: "0.5.0" }),
    requestUpdateCheck: async () => ({ status: "no_update" })
  },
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

const { DEFAULT_API_ORIGIN, getApiOrigin } = await import("../config.js");
const {
  NotConnectedError,
  UpdateRequiredError,
  checkForUpdate,
  connect,
  disconnect,
  explainWord,
  fetchSession,
  getStoredLanguage,
  getStoredLanguages,
  getStoredToken,
  setExplanationLanguage
} = await import("../api.js");

function reset({ token = null } = {}) {
  storage.clear();
  fetchCalls.length = 0;
  authFlowCalls.length = 0;
  fetchImpl = () => jsonResponse(EXPLAIN_RESPONSE);
  authFlowImpl = ({ url }) => {
    const state = new URL(url).searchParams.get("state");
    return `${REDIRECT_URI}#token=lue_token&state=${state}`;
  };

  if (token) storage.set("sessionToken", token);
}

test("sends the word and sentence to Library Universe, never to OpenAI", async () => {
  reset({ token: "lue_stored" });

  const { senses } = await explainWord({
    word: "deliberate",
    sentence: "Her answer was deliberate, each word carefully chosen."
  });

  assert.equal(senses.length, 2);
  // The first meaning is the one the word carries in the sentence that was sent.
  assert.equal(senses[0].meaning, "Done on purpose, after thinking it over.");
  assert.equal(fetchCalls.length, 1);

  const [url, request] = fetchCalls[0];
  assert.equal(url, `${DEFAULT_API_ORIGIN}/resources/extension/explain`);
  assert.equal(request.method, "POST");
  assert.equal(request.headers.Authorization, "Bearer lue_stored");
  assert.equal(request.headers["X-Extension-Version"], "0.5.0");

  const body = JSON.parse(request.body);
  assert.equal(body.word, "deliberate");
  assert.match(body.sentence, /Her answer was deliberate/);
  assert.ok(!("apiKey" in body));
  // Nothing here says what language the page is in: the sentence answers that,
  // and the server reads it off.
  assert.ok(!("pageLanguage" in body));
});

test("asks in the reader's language, and leaves the field out when it has none", async () => {
  reset({ token: "lue_stored" });

  await explainWord({ word: "deliberate", sentence: "Her answer was deliberate." });

  // Nothing cached yet: an omitted field means "answer from the account", which
  // is what a fresh install and an older build both rely on.
  assert.ok(!("language" in JSON.parse(fetchCalls[0][1].body)));

  storage.set("explanationLanguage", "tr");
  await explainWord({ word: "deliberate", sentence: "Her answer was deliberate." });
  assert.equal(JSON.parse(fetchCalls[1][1].body).language, "tr");

  // A card asking again in another language overrules the stored choice.
  await explainWord({
    word: "deliberate",
    sentence: "Her answer was deliberate.",
    language: "ar"
  });
  assert.equal(JSON.parse(fetchCalls[2][1].body).language, "ar");
});

test("reports both languages of a card, so it can be laid out and labelled", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () =>
    jsonResponse({ ...EXPLAIN_RESPONSE, language: "ar", sourceLanguage: "de" });

  const answer = await explainWord({
    word: "Verabredung",
    sentence: "eine feste Verabredung"
  });

  assert.equal(answer.language, "ar");
  assert.equal(answer.sourceLanguage, "de");
});

test("caches the language list the server sends, and never invents one", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () =>
    jsonResponse({
      user: { name: "Reader", username: "reader", email: "reader@example.com" },
      languages: {
        explanationLanguage: "tr",
        options: [
          { code: "en", label: "English", rtl: false },
          { code: "ar", label: "العربية", rtl: true },
          // Unusable rows are dropped rather than rendered as blanks.
          { code: "", label: "Nameless" },
          { code: "xx" }
        ]
      }
    });

  const session = await fetchSession();

  assert.deepEqual(
    session.languages.options.map((option) => option.code),
    ["en", "ar"]
  );
  assert.equal(session.languages.options[1].rtl, true);
  assert.equal(await getStoredLanguage(), "tr");
  assert.equal((await getStoredLanguages()).length, 2);
});

test("changes the language for the account, not just this browser", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () => jsonResponse({ explanationLanguage: "ar" });

  assert.equal(await setExplanationLanguage("ar"), "ar");

  const [url, request] = fetchCalls[0];
  assert.equal(url, `${DEFAULT_API_ORIGIN}/resources/extension/session`);
  assert.equal(request.method, "PATCH");
  assert.equal(JSON.parse(request.body).language, "ar");
  // Cached so the next lookup can be asked for without fetching the session.
  assert.equal(await getStoredLanguage(), "ar");
});

test("does not cache a language the server refused", async () => {
  reset({ token: "lue_stored" });
  storage.set("explanationLanguage", "tr");
  fetchImpl = () =>
    jsonResponse({ error: "That is not a language Library Universe offers." }, 400);

  await assert.rejects(setExplanationLanguage("klingon"), /not a language/);

  // The refusal must not disturb the choice that is actually stored.
  assert.equal(await getStoredLanguage(), "tr");
});

test("forgets the cached language when the account is disconnected", async () => {
  reset({ token: "lue_stored" });
  storage.set("explanationLanguage", "tr");
  fetchImpl = () => jsonResponse({ revoked: true });

  await disconnect();

  assert.equal(await getStoredLanguage(), null);
});

test("drops senses that carry no meaning, and keeps at most four", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () =>
    jsonResponse({
      senses: [
        { partOfSpeech: "adjective", meaning: "The first meaning.", example: "" },
        { meaning: "   " },
        { meaning: "Second." },
        { meaning: "Third.", example: 42 },
        { meaning: "Fourth." },
        { meaning: "Fifth." },
        { meaning: "Sixth." }
      ]
    });

  const { senses } = await explainWord({
    word: "deliberate",
    sentence: "Her answer was deliberate."
  });

  assert.equal(senses.length, 4);
  assert.deepEqual(
    senses.map((sense) => sense.meaning),
    ["The first meaning.", "Second.", "Third.", "Fourth."]
  );
  // A non-string field is dropped rather than rendered as "42".
  assert.equal(senses[2].example, "");
});

test("rejects an answer with no usable sense in it", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () => jsonResponse({ senses: [{ meaning: "  " }] });

  await assert.rejects(
    explainWord({ word: "deliberate", sentence: "Her answer was deliberate." }),
    /No explanation came back/
  );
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

test("identifies an update-required response", async () => {
  reset({ token: "lue_stored" });
  fetchImpl = () =>
    jsonResponse(
      {
        code: "extension_update_required",
        error: "Word in Context needs an update.",
        extension: { minimumSupportedVersion: "0.4.0" }
      },
      426
    );

  await assert.rejects(
    explainWord({ word: "deliberate", sentence: "Her answer was deliberate." }),
    (error) => {
      assert.ok(error instanceof UpdateRequiredError);
      assert.equal(error.extension.minimumSupportedVersion, "0.4.0");
      return true;
    }
  );
});

test("asks Chrome for an update only when explicitly requested", async () => {
  reset();
  assert.deepEqual(await checkForUpdate(), { status: "no_update" });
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
  assert.equal(request.headers["X-Extension-Version"], "0.5.0");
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

test("the production configuration cannot be redirected through local storage", async () => {
  reset({ token: "lue_stored" });
  storage.set("apiOrigin", "http://localhost:3000");

  await explainWord({ word: "deliberate", sentence: "Her answer was deliberate." });

  assert.equal(
    fetchCalls[0][0],
    `${DEFAULT_API_ORIGIN}/resources/extension/explain`
  );
  assert.equal(await getApiOrigin(), DEFAULT_API_ORIGIN);
});
