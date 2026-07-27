import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

test("Safari release excludes identity and includes the HTTPS callback", async () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/build-extension.mjs", "safari"],
    { cwd: root, encoding: "utf8" }
  );

  assert.equal(result.status, 0, result.stderr || result.stdout);

  const manifest = JSON.parse(
    await readFile(path.join(root, "dist/safari/manifest.json"), "utf8")
  );

  assert.ok(!manifest.permissions.includes("identity"));
  assert.ok(!Object.hasOwn(manifest.background, "type"));
  assert.ok(
    manifest.content_scripts.some(
      (entry) =>
        entry.js.includes("auth-callback.js") &&
        entry.matches.includes(
          "https://libraryuniverse.com/extension/pair/safari*"
        )
    )
  );
  assert.deepEqual(manifest.host_permissions, [
    "https://libraryuniverse.com/*"
  ]);

  const background = await readFile(
    path.join(root, "dist/safari/background.js"),
    "utf8"
  );
  assert.doesNotMatch(background, /^\s*import\s/m);
});

test("Safari development refreshes Xcode resources with localhost support", async () => {
  const development = spawnSync(
    process.execPath,
    ["scripts/build-extension.mjs", "safari-dev"],
    { cwd: root, encoding: "utf8" }
  );

  assert.equal(development.status, 0, development.stderr || development.stdout);

  const manifest = JSON.parse(
    await readFile(path.join(root, "dist/safari/manifest.json"), "utf8")
  );
  assert.ok(
    manifest.host_permissions.includes("http://localhost:3000/*")
  );
  assert.ok(
    manifest.content_scripts.some((entry) =>
      entry.matches.includes(
        "http://localhost:3000/extension/pair/safari*"
      )
    )
  );

  // Leave dist/safari safe for packaging and for the checked-in Xcode project.
  const release = spawnSync(
    process.execPath,
    ["scripts/build-extension.mjs", "safari"],
    { cwd: root, encoding: "utf8" }
  );
  assert.equal(release.status, 0, release.stderr || release.stdout);
});
