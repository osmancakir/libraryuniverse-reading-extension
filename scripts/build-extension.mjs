import { spawnSync } from "node:child_process";
import { build as bundle } from "esbuild";
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
const modes = new Set(["dev", "release", "safari-dev", "safari"]);

if (!modes.has(mode)) {
  throw new Error(
    "Usage: node scripts/build-extension.mjs <dev|release|safari-dev|safari>"
  );
}

const isSafari = mode.startsWith("safari");
const isDevelopment = mode === "dev" || mode === "safari-dev";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distRoot = path.join(root, "dist");
// Both Safari modes feed the generated Xcode project's fixed resource
// references. Running either command intentionally replaces the other mode;
// always run build:safari again before packaging a release.
const outputDirectory = path.join(distRoot, isSafari ? "safari" : mode);
const manifestPath = path.join(root, "manifest.json");
const commonFiles = [
  "api.js",
  "background.js",
  "content.js",
  "options.css",
  "options.js"
];

if (isSafari) {
  commonFiles.push("auth-callback.js");
}

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

for (const file of commonFiles) {
  await cp(path.join(root, file), path.join(outputDirectory, file));
}

await cp(path.join(root, "icons"), path.join(outputDirectory, "icons"), {
  recursive: true
});

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));

if (isDevelopment) {
  manifest.version_name = `${manifest.version}-dev`;
  manifest.host_permissions = [
    ...new Set([
      ...(manifest.host_permissions ?? []),
      "http://localhost:3000/*"
    ])
  ];
}

if (isSafari) {
  // Safari Web Extensions do not implement browser.identity. api.js detects
  // that absence and uses a new-tab flow through this pinned callback instead.
  manifest.permissions = (manifest.permissions ?? []).filter(
    (permission) => permission !== "identity"
  );
  delete manifest.background.type;
  manifest.content_scripts.push({
    matches: [
      "https://libraryuniverse.com/extension/pair/safari*",
      ...(isDevelopment
        ? ["http://localhost:3000/extension/pair/safari*"]
        : [])
    ],
    js: ["auth-callback.js"],
    run_at: "document_start"
  });
}

await writeFile(
  path.join(outputDirectory, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`
);

let optionsHtml = await readFile(path.join(root, "options.html"), "utf8");

if (!isDevelopment) {
  optionsHtml = optionsHtml.replace(
    /\s*<!-- build:dev:start -->[\s\S]*?<!-- build:dev:end -->/g,
    ""
  );
}

await writeFile(path.join(outputDirectory, "options.html"), optionsHtml);

if (isDevelopment) {
  await cp(
    path.join(root, "config.dev.js"),
    path.join(outputDirectory, "config.js")
  );
  await cp(
    path.join(root, "options-dev.js"),
    path.join(outputDirectory, "options-dev.js")
  );
} else {
  await cp(path.join(root, "config.js"), path.join(outputDirectory, "config.js"));
}

if (isSafari) {
  await bundleSafariBackground(outputDirectory, isDevelopment);
}

if (!isDevelopment) {
  await assertSafeRelease(outputDirectory);
  await createReleaseArchive(manifest.version, isSafari);
}

console.log(
  isDevelopment
    ? `Development ${isSafari ? "Safari " : ""}extension: ${path.relative(root, outputDirectory)}`
    : `${isSafari ? "Safari" : "Chrome"} release extension: ${path.relative(root, outputDirectory)}`
);

async function assertSafeRelease(directory) {
  const manifest = JSON.parse(
    await readFile(path.join(directory, "manifest.json"), "utf8")
  );
  const forbiddenHosts = (manifest.host_permissions ?? []).filter((host) =>
    /localhost|127\.0\.0\.1|\[::1\]/i.test(host)
  );

  if (forbiddenHosts.length > 0) {
    throw new Error(
      `Release manifest contains development hosts: ${forbiddenHosts.join(", ")}`
    );
  }

  const textExtensions = new Set([".html", ".js", ".json"]);
  const forbiddenText = /localhost|Developer settings|options-dev\.js/i;

  for (const file of await listFiles(directory)) {
    if (!textExtensions.has(path.extname(file))) continue;

    const contents = await readFile(file, "utf8");
    if (forbiddenText.test(contents)) {
      throw new Error(
        `Release package contains development-only content in ${path.relative(directory, file)}`
      );
    }
  }
}

async function bundleSafariBackground(directory, development) {
  const configPath = path.join(
    root,
    development ? "config.dev.js" : "config.js"
  );

  await bundle({
    entryPoints: [path.join(root, "background.js")],
    outfile: path.join(directory, "background.js"),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "safari15.4",
    plugins: [
      {
        name: "target-config",
        setup(build) {
          build.onResolve({ filter: /^\.\/config\.js$/ }, () => ({
            path: configPath
          }));
        }
      }
    ]
  });
}

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(entryPath)));
    } else {
      files.push(entryPath);
    }
  }

  return files;
}

async function createReleaseArchive(version, safari) {
  const target = safari ? "safari-" : "";
  const archive = path.join(
    distRoot,
    `word-in-context-${target}${version}.zip`
  );
  await rm(archive, { force: true });

  const result = spawnSync("zip", ["-qr", archive, "."], {
    cwd: outputDirectory,
    encoding: "utf8"
  });

  if (result.error) {
    throw new Error(`Could not run zip: ${result.error.message}`);
  }

  if (result.status !== 0) {
    throw new Error(result.stderr || `zip exited with status ${result.status}`);
  }

  console.log(`Release archive: ${path.relative(root, archive)}`);
}
