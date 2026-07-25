const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const backgroundSource = fs.readFileSync(
  path.join(__dirname, "..", "background.js"),
  "utf8"
);

function loadBackground({ apiKey = "sk-test", fetchImpl } = {}) {
  const listeners = {};
  const fetchCalls = [];

  const context = {
    chrome: {
      action: {
        onClicked: {
          addListener(listener) {
            listeners.clicked = listener;
          }
        }
      },
      runtime: {
        onInstalled: {
          addListener(listener) {
            listeners.installed = listener;
          }
        },
        onMessage: {
          addListener(listener) {
            listeners.message = listener;
          }
        },
        openOptionsPage() {}
      },
      storage: {
        local: {
          async get() {
            return apiKey ? { openaiApiKey: apiKey } : {};
          }
        }
      }
    },
    fetch: async (...args) => {
      fetchCalls.push(args);
      return fetchImpl
        ? fetchImpl(...args)
        : {
            ok: true,
            async json() {
              return {
                output: [
                  {
                    type: "message",
                    content: [
                      {
                        type: "output_text",
                        text: "Intentional and carefully considered."
                      }
                    ]
                  }
                ]
              };
            }
          };
    }
  };

  vm.runInNewContext(backgroundSource, context, {
    filename: "background.js"
  });

  return { context, fetchCalls, listeners };
}

test("builds a minimal, non-stored Responses API request", async () => {
  const { context, fetchCalls } = loadBackground();

  const explanation = await context.explainWord({
    word: "deliberate",
    sentence: "Her answer was deliberate, each word carefully chosen."
  });

  assert.equal(explanation, "Intentional and carefully considered.");
  assert.equal(fetchCalls.length, 1);

  const [url, request] = fetchCalls[0];
  const body = JSON.parse(request.body);

  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(request.headers.Authorization, "Bearer sk-test");
  assert.equal(body.model, "gpt-5.4-nano");
  assert.equal(body.reasoning.effort, "none");
  assert.equal(body.store, false);
  assert.equal(body.max_output_tokens, 120);
  assert.match(body.input, /Selected word: deliberate/);
  assert.match(body.input, /Her answer was deliberate/);
});

test("requires an API key before making a request", async () => {
  const { context, fetchCalls } = loadBackground({ apiKey: "" });

  await assert.rejects(
    context.explainWord({
      word: "deliberate",
      sentence: "Her answer was deliberate."
    }),
    /Add your OpenAI API key/
  );

  assert.equal(fetchCalls.length, 0);
});

test("surfaces the API error message", async () => {
  const { context } = loadBackground({
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      async json() {
        return { error: { message: "Incorrect API key provided." } };
      }
    })
  });

  await assert.rejects(
    context.explainWord({
      word: "deliberate",
      sentence: "Her answer was deliberate."
    }),
    /Incorrect API key provided/
  );
});
