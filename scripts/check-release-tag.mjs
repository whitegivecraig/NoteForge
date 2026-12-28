// Validate that a release tag (vX.Y.Z) matches the version recorded in every
// place Tauri / JS / CI read it from.
// Usage: node scripts/check-release-tag.mjs v1.1.6
// When GITHUB_OUTPUT is set (GitHub Actions), also writes `version` / `tag` outputs.
import fs from "node:fs";
import path from "node:path";

const fail = (message) => {
  console.error(`[release-version] ${message}`);
  process.exit(1);
};

const rawTag = (process.argv[2] ?? "").trim();
const match = /^v(\d+\.\d+\.\d+)$/.exec(rawTag);
if (!match) {
  fail(`tag「${rawTag || "(空)"}」不是有效的发布 tag，应为 vX.Y.Z（例如 v1.1.6）`);
}
const version = match[1];
const root = process.cwd();

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const cargo = fs.readFileSync(path.join(root, "src-tauri", "Cargo.toml"), "utf8");
const cargoVersion = cargo.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m)?.[1];
const tauri = JSON.parse(fs.readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));

const recorded = {
  "package.json": pkg.version,
  "src-tauri/Cargo.toml": cargoVersion,
  "src-tauri/tauri.conf.json": tauri.version,
};

const mismatches = Object.entries(recorded).filter(([, value]) => value !== version);
if (mismatches.length > 0) {
  console.error(`[release-version] tag ${rawTag} 与仓库版本号不一致：`);
  for (const [file, value] of Object.entries(recorded)) {
    const mark = value === version ? "OK " : "BAD";
    console.error(`  ${mark} ${file}: ${value ?? "(未找到)"}（期望 ${version}）`);
  }
  console.error(
    `[release-version] 请先运行 \`npm run version:set -- ${version}\`，提交版本号改动后再打 tag ${rawTag}。`,
  );
  process.exit(1);
}

// Optional companions: warn (do not fail) so drift is visible in workflow logs.
const warnings = [];
const lockPath = path.join(root, "package-lock.json");
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  if (lock.version !== version || lock.packages?.[""]?.version !== version) {
    warnings.push(`package-lock.json 版本为 ${lock.version} / ${lock.packages?.[""]?.version}`);
  }
}
const androidProps = path.join(root, "src-tauri", "gen", "android", "app", "tauri.properties");
if (fs.existsSync(androidProps)) {
  const content = fs.readFileSync(androidProps, "utf8");
  const versionName = content.match(/tauri\.android\.versionName=([^\s]+)/)?.[1];
  if (versionName !== version) warnings.push(`Android tauri.properties versionName 为 ${versionName}`);
}
for (const warning of warnings) {
  console.warn(`[release-version] 提示：${warning}（建议运行 npm run version:set -- ${version} 对齐）`);
}

console.log(
  `[release-version] OK：tag ${rawTag} 与 package.json / src-tauri/Cargo.toml / src-tauri/tauri.conf.json 版本一致（${version}）`,
);

const githubOutput = process.env.GITHUB_OUTPUT;
if (githubOutput) {
  fs.appendFileSync(githubOutput, `version=${version}\ntag=${rawTag}\n`);
}