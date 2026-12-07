import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fail(msg) {
  console.error(`[INVARIANT FAIL] ${msg}`);
  process.exitCode = 1;
}

function toSnakeCase(camel) {
  return camel.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function readUtf8(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function parseRustEnumVariants(src, enumName) {
  const re = new RegExp(`pub\\s+enum\\s+${enumName}\\s*\\{([\\s\\S]*?)\\}`, "m");
  const m = re.exec(src);
  if (!m) throw new Error(`Enum ${enumName} not found in models.rs`);
  return m[1]
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter((line) => Boolean(line) && !line.startsWith("#["))
    .map((line) => toSnakeCase(line.replace(/,$/, "")));
}

function parseTsUnion(src, typeName) {
  const re = new RegExp(`export\\s+type\\s+${typeName}\\s*=([\\s\\S]*?);`, "m");
  const m = re.exec(src);
  if (!m) throw new Error(`Type ${typeName} not found in ui/src/types.ts`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

function assertSameSet(label, expected, actual) {
  const expSet = new Set(expected);
  const actSet = new Set(actual);
  const missing = [...expSet].filter((x) => !actSet.has(x));
  const extra = [...actSet].filter((x) => !expSet.has(x));
  if (missing.length || extra.length) {
    fail(`${label} mismatch: missing=[${missing.join(", ")}], extra=[${extra.join(", ")}]`);
  }
}

function walkFiles(dir, extFilter) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, extFilter));
    } else if (!extFilter || full.endsWith(extFilter)) {
      out.push(full);
    }
  }
  return out;
}

// 1. Cross-language enum parity: Rust models.rs <-> TS ui/src/types.ts
const modelsRs = readUtf8("crates/booru-core/src/models.rs");
const typesTs = readUtf8("ui/src/types.ts");

const PARITY_ENUMS = [
  "SiteId",
  "Rating",
  "TagCategory",
  "MediaKind",
  "SortOrder",
  "DownloadStatus",
  "FavoriteActionStatus",
  "PreferredCdnLocation",
  "AccountSyncState",
];

for (const name of PARITY_ENUMS) {
  const rustVars = parseRustEnumVariants(modelsRs, name);
  const tsVars = parseTsUnion(typesTs, name);
  assertSameSet(`${name} (Rust vs TS)`, rustVars, tsVars);
}

// 2. Tauri security & custom protocol config invariants
const tauriConf = JSON.parse(readUtf8("src-tauri/tauri.conf.json"));
if (!tauriConf.app?.security?.csp || typeof tauriConf.app.security.csp !== "object") {
  fail("src-tauri/tauri.conf.json must define a non-null CSP object");
} else {
  const csp = tauriConf.app.security.csp;
  if (csp["object-src"] !== "'none'") fail("CSP must enforce object-src 'none'");
  if (csp["base-uri"] !== "'none'") fail("CSP must enforce base-uri 'none'");
  if (!String(csp["img-src"] ?? "").includes("booru-media")) {
    fail("CSP img-src must allow booru-media custom protocol");
  }
  if (!String(csp["media-src"] ?? "").includes("booru-media")) {
    fail("CSP media-src must allow booru-media custom protocol");
  }
}
if (tauriConf.build?.frontendDist !== "../ui/dist") {
  fail(`Unexpected build.frontendDist: ${tauriConf.build?.frontendDist}`);
}
if (tauriConf.app?.windows?.[0]?.decorations !== false) {
  fail("Main Tauri window must keep decorations: false (borderless custom titlebar)");
}

// 3. Capabilities invariants (login window must NOT receive main IPC capabilities)
const capDefault = JSON.parse(readUtf8("src-tauri/capabilities/default.json"));
const capWindows = capDefault.windows ?? [];
if (capWindows.length !== 1 || capWindows[0] !== "main") {
  fail(`capabilities/default.json windows must be strictly ["main"], got ${JSON.stringify(capWindows)}`);
}
const perms = capDefault.permissions ?? [];
if (perms.includes("opener:default")) {
  fail("capabilities/default.json must not grant broad opener:default");
}
const hasScopedOpener = perms.some(
  (p) => typeof p === "object" && p !== null && p.identifier === "opener:allow-open-url"
);
if (!hasScopedOpener) {
  fail("capabilities/default.json must scope URLs via opener:allow-open-url");
}

// 3b. Mobile platform overlays & capabilities invariants
for (const overlayPath of ["src-tauri/tauri.android.conf.json", "src-tauri/tauri.ios.conf.json"]) {
  const overlay = JSON.parse(readUtf8(overlayPath));
  const csp = overlay.app?.security?.csp;
  if (!csp || typeof csp !== "object") {
    fail(`${overlayPath} must define a non-null CSP object`);
  } else {
    if (csp["object-src"] !== "'none'") fail(`${overlayPath} CSP must enforce object-src 'none'`);
    if (csp["base-uri"] !== "'none'") fail(`${overlayPath} CSP must enforce base-uri 'none'`);
    if (!String(csp["img-src"] ?? "").includes("127.0.0.1")) {
      fail(`${overlayPath} CSP img-src must allow local loopback media proxy`);
    }
    if (!String(csp["media-src"] ?? "").includes("127.0.0.1")) {
      fail(`${overlayPath} CSP media-src must allow local loopback media proxy`);
    }
  }
}

const capMobile = JSON.parse(readUtf8("src-tauri/capabilities/mobile.json"));
const capMobileWindows = capMobile.windows ?? [];
if (capMobileWindows.length !== 1 || capMobileWindows[0] !== "main") {
  fail(`capabilities/mobile.json windows must be strictly ["main"], got ${JSON.stringify(capMobileWindows)}`);
}
const capMobilePlatforms = capMobile.platforms ?? [];
if (!capMobilePlatforms.includes("android") || !capMobilePlatforms.includes("iOS")) {
  fail(`capabilities/mobile.json platforms must include android and iOS, got ${JSON.stringify(capMobilePlatforms)}`);
}
const mobilePerms = capMobile.permissions ?? [];
if (mobilePerms.includes("opener:default")) {
  fail("capabilities/mobile.json must not grant broad opener:default");
}
if (!mobilePerms.some((p) => typeof p === "object" && p !== null && p.identifier === "opener:allow-open-url")) {
  fail("capabilities/mobile.json must scope URLs via opener:allow-open-url");
}

// 4. UI safety & anti-slop checks
const uiSrcFiles = [
  ...walkFiles(path.join(ROOT, "ui/src"), ".ts"),
  ...walkFiles(path.join(ROOT, "ui/src"), ".tsx"),
];
for (const absFile of uiSrcFiles) {
  const rel = path.relative(ROOT, absFile).replace(/\\/g, "/");
  const content = fs.readFileSync(absFile, "utf8");
  if (content.includes("dangerouslySetInnerHTML")) {
    fail(`${rel}: dangerouslySetInnerHTML is forbidden`);
  }
  if (/\bwindow\.open\s*\(/.test(content)) {
    fail(`${rel}: direct window.open() is forbidden (use api.openExternalUrl)`);
  }
  if (/target="_blank"/.test(content) && !content.includes("noopener")) {
    fail(`${rel}: target="_blank" must include rel="noopener noreferrer"`);
  }
  if (content.includes("JSON.stringify(") && /<pre[\s>]/.test(content)) {
    fail(`${rel}: unexpected raw JSON <pre> dump in UI component`);
  }
}

// 5. Credential hygiene check (no accidental live API keys or pass_hash in source)
const allSrcFiles = [
  ...walkFiles(path.join(ROOT, "crates/booru-core/src"), ".rs"),
  ...walkFiles(path.join(ROOT, "crates/tauri-plugin-booru-mobile/src"), ".rs"),
  ...walkFiles(path.join(ROOT, "src-tauri/src"), ".rs"),
  ...uiSrcFiles,
];
for (const absFile of allSrcFiles) {
  const rel = path.relative(ROOT, absFile).replace(/\\/g, "/");
  const content = fs.readFileSync(absFile, "utf8");
  if (/api_key=[a-f0-9]{40,}/i.test(content)) {
    fail(`${rel}: potential hardcoded Rule34 API key detected`);
  }
  if (/pass_hash=[a-f0-9]{32,}/i.test(content)) {
    fail(`${rel}: potential hardcoded session pass_hash detected`);
  }
}

if (!process.exitCode) {
  console.log(
    `[INVARIANTS OK] enums=${PARITY_ENUMS.length}, uiFiles=${uiSrcFiles.length}, scannedSrc=${allSrcFiles.length}`
  );
}
