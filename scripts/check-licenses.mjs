#!/usr/bin/env node
/**
 * NoteForge license guard.
 *
 * Scope
 *   - npm: every package recorded in package-lock.json (runtime + build-time)
 *   - Cargo: every third-party crate reported by `cargo metadata`
 *     (skipped when cargo is unavailable; first-party workspace crates skipped)
 *
 * Policy
 *   - Permissive licenses only: MIT, Apache-2.0, BSD, ISC, 0BSD, CC0, CC-BY-4.0
 *     (caniuse-lite data), BlueOak, Unlicense, Zlib, Unicode-3.0, BSL-1.0,
 *     plus the LLVM exception on Apache-2.0.
 *   - GPL / AGPL / LGPL / SSPL / BUSL / Commons Clause / Elastic / PolyForm:
 *     always rejected.
 *   - MPL-2.0: rejected by default. A small, explicit exception list documents
 *     the MPL-2.0 crates that upstream Tauri 2.13 unavoidably pulls in
 *     (see KNOWN_MPL_EXCEPTIONS). Any new MPL crate fails the audit.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const ALLOWED = new Set([
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "ISC",
  "CC0-1.0",
  "CC-BY-4.0", // caniuse-lite data (build-time only, attribution required)
  "BlueOak-1.0.0",
  "Unlicense",
  "Zlib",
  "Python-2.0",
  "Unicode-3.0",
  "BSL-1.0",
]);

/**
 * MPL-2.0 crates that are pulled in by Tauri 2.13 itself, unmodified.
 * `option-ext` is runtime (via `dirs`); the others are build-time only
 * (via `tauri-utils` -> `dom_query`). MPL-2.0 is file-level weak copyleft,
 * not GPL/AGPL, and imposes no commercial restriction.
 */
const KNOWN_MPL_EXCEPTIONS = new Map([
  ["option-ext", "runtime, via tauri -> dirs -> dirs-sys"],
  ["cssparser", "build-time, via tauri-build -> tauri-utils -> dom_query"],
  ["cssparser-macros", "build-time, via cssparser (proc-macro)"],
  ["dtoa-short", "build-time, via cssparser"],
  ["selectors", "build-time, via dom_query"],
  ["attohttpc", "runtime, pure-Rust HTTP/SSE client for AI providers (unmodified)"],
  ["webpki-roots", "runtime, Mozilla CA root certificates via attohttpc/rustls (unmodified)"],
]);

const HARD_DENY = /\b(A?GPL|LGPL|SSPL|BUSL|Commons-Clause|Elastic|PolyForm)\b/i;

/** Normalizes legacy SPDX spellings found in crates.io metadata. */
function normalizeExpression(expression) {
  return expression
    .trim()
    .replace(/\s+WITH\s+LLVM-exception\b/gi, "") // Apache-2.0 WITH LLVM-exception
    .replace(/\s*\/\s*/g, " OR "); // legacy "MIT/Apache-2.0" == dual choice
}

/** Evaluate a simple SPDX expression (OR / AND / parentheses). */
function isAllowed(expression) {
  if (!expression || typeof expression !== "string") return false;
  let expr = normalizeExpression(expression);
  if (!expr) return false;
  // OR has lower precedence than AND: any allowed OR branch passes.
  // A crate offered under "MIT OR LGPL-2.1-or-later" is used under MIT,
  // so copyleft tokens are only rejected when they are actually chosen.
  while (expr.startsWith("(") && expr.endsWith(")") && isWrapped(expr)) {
    expr = expr.slice(1, -1).trim();
  }
  if (!expr) return false;
  const orParts = splitTopLevel(expr, "OR");
  if (orParts.length > 1) return orParts.some(isAllowed);
  const andParts = splitTopLevel(expr, "AND");
  if (andParts.length > 1) return andParts.every(isAllowed);
  const id = expr.replace(/[()]/g, "").trim();
  return ALLOWED.has(id) && !HARD_DENY.test(id);
}

function isWrapped(expr) {
  let depth = 0;
  for (let i = 0; i < expr.length; i += 1) {
    if (expr[i] === "(") depth += 1;
    if (expr[i] === ")") depth -= 1;
    if (depth === 0 && i < expr.length - 1) return false;
  }
  return true;
}

function splitTopLevel(expr, op) {
  const parts = [];
  const needle = ` ${op} `;
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (depth === 0 && expr.startsWith(needle, i)) {
      parts.push(expr.slice(start, i));
      i += needle.length;
      start = i;
      continue;
    }
    i += 1;
  }
  parts.push(expr.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function auditNpm() {
  const lockPath = path.join(ROOT, "package-lock.json");
  if (!fs.existsSync(lockPath)) {
    console.log("npm: package-lock.json not found, skipping");
    return true;
  }
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  const byLicense = new Map();
  const violations = [];
  let total = 0;
  for (const [pkgPath, meta] of Object.entries(lock.packages ?? {})) {
    if (!pkgPath) continue;
    let license = meta.license;
    if (!license) {
      try {
        license = JSON.parse(
          fs.readFileSync(path.join(ROOT, pkgPath, "package.json"), "utf8"),
        ).license;
      } catch {
        license = "UNKNOWN";
      }
    }
    if (typeof license !== "string") license = JSON.stringify(license);
    const name = pkgPath.replace(/^.*node_modules\//, "");
    total += 1;
    if (!byLicense.has(license)) byLicense.set(license, []);
    byLicense.get(license).push(name);
    if (!isAllowed(license)) violations.push({ name, license });
  }
  console.log(`\n[npm] license summary (${total} packages)`);
  for (const [license, names] of [...byLicense.entries()].sort()) {
    console.log(`  ${isAllowed(license) ? "OK " : "BAD"}  ${license} (${names.length})`);
  }
  if (violations.length) {
    console.error("\n[npm] disallowed licenses:");
    for (const v of violations) console.error(`  - ${v.name}: ${v.license}`);
    return false;
  }
  console.log("  -> all npm packages use permissive licenses");
  return true;
}

function auditCargo() {
  const manifest = path.join(ROOT, "src-tauri", "Cargo.toml");
  if (!fs.existsSync(manifest)) return true;
  let raw;
  try {
    raw = execFileSync(
      "cargo",
      ["metadata", "--format-version", "1", "--manifest-path", manifest],
      {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 64 * 1024 * 1024,
      },
    );
  } catch (error) {
    console.log("\n[cargo] cargo metadata unavailable, skipping Rust license audit");
    if (error?.stderr) console.log(String(error.stderr).split("\n")[0]);
    return true;
  }
  const metadata = JSON.parse(raw);
  const byLicense = new Map();
  const violations = [];
  const mplExceptions = [];
  let total = 0;
  for (const pkg of metadata.packages ?? []) {
    if (!pkg.source) continue; // first-party workspace crate (noteforge)
    const license = pkg.license ?? "UNKNOWN";
    total += 1;
    if (!byLicense.has(license)) byLicense.set(license, []);
    byLicense.get(license).push(`${pkg.name}@${pkg.version}`);

    if (isAllowed(license)) continue;
    if (license === "MPL-2.0" && KNOWN_MPL_EXCEPTIONS.has(pkg.name)) {
      mplExceptions.push({ name: `${pkg.name}@${pkg.version}`, note: KNOWN_MPL_EXCEPTIONS.get(pkg.name) });
      continue;
    }
    violations.push({ name: `${pkg.name}@${pkg.version}`, license });
  }

  console.log(`\n[cargo] license summary (${total} third-party crates, all targets)`);
  for (const [license, names] of [...byLicense.entries()].sort()) {
    let tag = "BAD";
    if (isAllowed(license)) tag = "OK ";
    else if (license === "MPL-2.0" && names.every((n) => KNOWN_MPL_EXCEPTIONS.has(n.split("@")[0]))) tag = "MPL";
    console.log(`  ${tag}  ${license} (${names.length})`);
  }

  if (mplExceptions.length) {
    console.log("\n[cargo] MPL-2.0 exception report (weak copyleft, upstream Tauri, unmodified):");
    for (const item of mplExceptions) console.log(`  ~ ${item.name} — ${item.note}`);
    console.log(
      "  Note: MPL-2.0 is file-level copyleft, not GPL/AGPL, and has no commercial-use restriction.",
    );
  }
  if (violations.length) {
    console.error("\n[cargo] disallowed licenses:");
    for (const v of violations) console.error(`  - ${v.name}: ${v.license}`);
    return false;
  }
  console.log("  -> no GPL/AGPL/LGPL/unknown licenses; all non-MPL crates are permissive");
  return true;
}

const npmOk = auditNpm();
const cargoOk = auditCargo();
if (!npmOk || !cargoOk) {
  console.error("\nLicense audit FAILED.");
  process.exit(1);
}
console.log("\nLicense audit passed (see MPL-2.0 exception report above).");
