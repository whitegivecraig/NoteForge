// Validate that a release tag matches the version recorded for its target platform.
// Supported tag formats:
//   Windows: vX.Y.Z  or  win-vX.Y.Z  (or windows-vX.Y.Z)
//   Android: android-vX.Y.Z
// Usage:
//   node scripts/check-release-tag.mjs v1.2.0
//   node scripts/check-release-tag.mjs --target windows v1.2.0
//   node scripts/check-release-tag.mjs --target android android-v1.2.0
// When GITHUB_OUTPUT is set (GitHub Actions), writes `version`, `tag`, `platform` outputs.
import fs from "node:fs";
import path from "node:path";

const fail = (message) => {
  console.error(`[release-version] ${message}`);
  process.exit(1);
};

const args = process.argv.slice(2);
let expectedTarget = "";
let rawTag = "";

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--target" || arg === "-t") {
    expectedTarget = (args[i + 1] ?? "").trim().toLowerCase();
    i += 1;
  } else if (arg.startsWith("--target=")) {
    expectedTarget = arg.slice("--target=".length).trim().toLowerCase();
  } else if (!arg.startsWith("-") && !rawTag) {
    rawTag = arg.trim();
  }
}

if (expectedTarget === "desktop" || expectedTarget === "win") expectedTarget = "windows";
if (expectedTarget && !["windows", "linux", "android"].includes(expectedTarget)) {
  fail(`不支持的 --target「${expectedTarget}」，仅支持 windows、linux 或 android`);
}

let platform = "";
let version = "";

const androidMatch = /^android-v(\d+\.\d+\.\d+)$/.exec(rawTag);
const linuxMatch = /^linux-v(\d+\.\d+\.\d+)$/.exec(rawTag);
const winMatch = /^(?:(?:win|windows)-)?v(\d+\.\d+\.\d+)$/.exec(rawTag);

if (androidMatch) {
  platform = "android";
  version = androidMatch[1];
} else if (linuxMatch) {
  platform = "linux";
  version = linuxMatch[1];
} else if (winMatch) {
  platform = "windows";
  version = winMatch[1];
} else {
  fail(
    `tag「${rawTag || "(空)"}」不是有效的发布 tag，应为 vX.Y.Z / win-vX.Y.Z（Windows）、linux-vX.Y.Z（Linux）或 android-vX.Y.Z（Android）`,
  );
}

// A generic `vX.Y.Z` tag is allowed to trigger Windows, Linux, and Android unified release pipelines.
const isGenericTag = /^v\d+\.\d+\.\d+$/.test(rawTag);
if (expectedTarget && platform !== expectedTarget && !isGenericTag) {
  fail(`tag「${rawTag}」属于 ${platform} 平台，与当前流水线目标 ${expectedTarget} 不匹配`);
}
if (expectedTarget === "android" && isGenericTag) {
  platform = "android";
}

const root = process.cwd();
const recorded = {};
const warnings = [];

if (platform === "windows" || platform === "linux") {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const cargo = fs.readFileSync(path.join(root, "src-tauri", "Cargo.toml"), "utf8");
  const cargoVersion = cargo.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m)?.[1];
  const tauri = JSON.parse(fs.readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));

  recorded["package.json"] = pkg.version;
  recorded["src-tauri/Cargo.toml"] = cargoVersion;
  recorded["src-tauri/tauri.conf.json"] = tauri.version;

  const lockPath = path.join(root, "package-lock.json");
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    if (lock.version !== version || lock.packages?.[""]?.version !== version) {
      warnings.push(`package-lock.json 版本为 ${lock.version} / ${lock.packages?.[""]?.version}`);
    }
  }
} else {
  const androidConfPath = path.join(root, "src-tauri", "tauri.android.conf.json");
  if (!fs.existsSync(androidConfPath)) {
    fail(`缺少 ${androidConfPath}，请先运行 \`npm run version:android -- ${version}\``);
  }
  const androidConf = JSON.parse(fs.readFileSync(androidConfPath, "utf8"));
  recorded["src-tauri/tauri.android.conf.json"] = androidConf.version;

  const androidProps = path.join(root, "src-tauri", "gen", "android", "app", "tauri.properties");
  if (fs.existsSync(androidProps)) {
    const content = fs.readFileSync(androidProps, "utf8");
    const versionName = content.match(/tauri\.android\.versionName=([^\s]+)/)?.[1];
    if (versionName !== version) {
      warnings.push(`Android tauri.properties versionName 为 ${versionName}`);
    }
  }
}

const mismatches = Object.entries(recorded).filter(([, value]) => value !== version);
if (mismatches.length > 0) {
  console.error(`[release-version] tag ${rawTag} 与 ${platform} 版本号不一致：`);
  for (const [file, value] of Object.entries(recorded)) {
    const mark = value === version ? "OK " : "BAD";
    console.error(`  ${mark} ${file}: ${value ?? "(未找到)"}（期望 ${version}）`);
  }
  const cmd = platform === "android" ? "version:android" : "version:windows";
  console.error(
    `[release-version] 请先运行 \`npm run ${cmd} -- ${version}\`，提交版本号改动后再打 tag ${rawTag}。`,
  );
  process.exit(1);
}

for (const warning of warnings) {
  const cmd = platform === "android" ? "version:android" : "version:windows";
  console.warn(`[release-version] 提示：${warning}（建议运行 npm run ${cmd} -- ${version} 对齐）`);
}

console.log(
  `[release-version] OK：${platform} tag ${rawTag} 与 ${Object.keys(recorded).join(" / ")} 版本一致（${version}）`,
);

const githubOutput = process.env.GITHUB_OUTPUT;
if (githubOutput) {
  fs.appendFileSync(githubOutput, `version=${version}\ntag=${rawTag}\nplatform=${platform}\n`);
}
