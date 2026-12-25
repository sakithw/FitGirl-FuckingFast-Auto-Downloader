import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, posix, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const { version } = manifest;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Unexpected manifest version ${version}`);
const files = [
  "manifest.json", "src/settings.js", "src/background/auto-close.js",
  "src/background/controller.js", "src/background/service-worker.js",
  "src/content/auto-click.js", "src/content/index.js", "src/content/observer.js",
  "src/hosts/fuckingfast.js", "src/popup/popup.css", "src/popup/popup.html", "src/popup/popup.js",
  "assets/icons/icon-16.png", "assets/icons/icon-32.png", "assets/icons/icon-48.png", "assets/icons/icon-128.png"
];
for (const file of files) if (!existsSync(join(root, file)) || !statSync(join(root, file)).isFile()) throw new Error(`Missing runtime file: ${file}`);

// Everything Chrome loads must be in the list above, or the ZIP would not run.
const worker = manifest.background.service_worker;
const popup = manifest.action.default_popup;
const relativeTo = (from, pattern) => [...readFileSync(join(root, from), "utf8").matchAll(pattern)]
  .map((match) => posix.join(posix.dirname(from), match[1]));
const referenced = [
  worker, popup, ...manifest.content_scripts.flatMap((entry) => entry.js),
  ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
  ...relativeTo(worker, /"([^"]+\.js)"/g), ...relativeTo(popup, /(?:src|href)="([^"]+)"/g)
];
for (const file of referenced) if (!files.includes(file)) throw new Error(`Runtime file is not packaged: ${file}`);

if (process.argv.includes("--check")) {
  console.log(`Validated ${files.length} runtime files for v${version} without creating a ZIP.`);
  process.exit(0);
}
const outDir = join(root, "dist");
mkdirSync(outDir, { recursive: true });
const name = `FitGirl-FuckingFast-Auto-Downloader-v${version}.zip`;
const zip = join(outDir, name);

// Compress-Archive in Windows PowerShell stores backslashes, which some macOS and
// Linux tools do not treat as folders. Name each entry explicitly instead.
const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
if (Test-Path -LiteralPath $env:FFAD_ZIP) { Remove-Item -LiteralPath $env:FFAD_ZIP -Force }
$archive = [IO.Compression.ZipFile]::Open($env:FFAD_ZIP, 'Create')
try {
  foreach ($file in $env:FFAD_FILES.Split('|')) {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $env:FFAD_ROOT $file), $file, 'Optimal')
  }
} finally { $archive.Dispose() }
$archive = [IO.Compression.ZipFile]::OpenRead($env:FFAD_ZIP)
try { $archive.Entries | ForEach-Object { $_.FullName } } finally { $archive.Dispose() }`;
const listing = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
  encoding: "utf8", env: { ...process.env, FFAD_ZIP: zip, FFAD_ROOT: root, FFAD_FILES: files.join("|") }
});
const entries = listing.trim().split(/\r?\n/);
if (entries.join("|") !== files.join("|")) throw new Error("ZIP entries differ from the runtime file list");

const sha256 = createHash("sha256").update(readFileSync(zip)).digest("hex");
const report = { version, status: "release-candidate", zip: `dist/${name}`, sha256, entries };
writeFileSync(join(outDir, `package-validation-v${version}.json`), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
