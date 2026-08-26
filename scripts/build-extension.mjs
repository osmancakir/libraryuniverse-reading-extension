import { spawnSync } from "node:child_process";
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
const modes = new Set(["dev", "release"]);

if (!modes.has(mode)) {
  throw new Error("Usage: node scripts/build-extension.mjs <dev|release>");
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distRoot = path.join(root, "dist");
const outputDirectory = path.join(distRoot, mode);
const manifestPath = path.join(root, "manifest.json");
const packagePath = path.join(root, "package.json");
const commonFiles = [
  "api.js",
  "background.js",
  "content.js",
  "options.css",
  "options.js"
];

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

for (const file of commonFiles) {
  await cp(path.join(root, file), path.join(outputDirectory, file));
}

await cp(path.join(root, "icons"), path.join(outputDirectory, "icons"), {
  recursive: true
});

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const packageJson = JSON.parse(await readFile(packagePath, "utf8"));

if (manifest.version !== packageJson.version) {
  throw new Error(
    `Version mismatch: manifest.json is ${manifest.version}, package.json is ${packageJson.version}`
  );
}

if (mode === "dev") {
  manifest.version_name = `${manifest.version}-dev`;
  manifest.host_permissions = [
    ...new Set([
      ...(manifest.host_permissions ?? []),
      "http://localhost:3000/*"
    ])
  ];
}

await writeFile(
  path.join(outputDirectory, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`
);

let optionsHtml = await readFile(path.join(root, "options.html"), "utf8");

if (mode === "release") {
  optionsHtml = optionsHtml.replace(
    /\s*<!-- build:dev:start -->[\s\S]*?<!-- build:dev:end -->/g,
    ""
  );
}

await writeFile(path.join(outputDirectory, "options.html"), optionsHtml);

if (mode === "dev") {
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
  await assertSafeRelease(outputDirectory);
  await createReleaseArchive(manifest.version);
}

console.log(
  mode === "dev"
    ? `Development extension: ${path.relative(root, outputDirectory)}`
    : `Release extension: ${path.relative(root, outputDirectory)}`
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

async function createReleaseArchive(version) {
  const archive = path.join(distRoot, `word-in-context-${version}.zip`);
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
