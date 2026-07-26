import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();

globalThis.chrome = {
  storage: {
    local: {
      async get(key) {
        return storage.has(key) ? { [key]: storage.get(key) } : {};
      },
      async set(items) {
        for (const [key, value] of Object.entries(items)) {
          storage.set(key, value);
        }
      },
      async remove(key) {
        storage.delete(key);
      }
    }
  }
};

const {
  DEFAULT_API_ORIGIN,
  getApiOrigin,
  setApiOrigin
} = await import("../config.dev.js");

test("development configuration normalises a custom server origin", async () => {
  storage.clear();

  assert.equal(
    await setApiOrigin("http://localhost:3000/some/path"),
    "http://localhost:3000"
  );
  assert.equal(await getApiOrigin(), "http://localhost:3000");
});

test("development configuration can return to the production server", async () => {
  storage.set("apiOrigin", "http://localhost:3000");

  assert.equal(await setApiOrigin("  "), DEFAULT_API_ORIGIN);
  assert.equal(await getApiOrigin(), DEFAULT_API_ORIGIN);
});

test("development configuration ignores an invalid stored origin", async () => {
  storage.set("apiOrigin", "not a url");

  assert.equal(await getApiOrigin(), DEFAULT_API_ORIGIN);
});
