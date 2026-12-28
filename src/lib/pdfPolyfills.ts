/**
 * Runtime polyfills required by pdf.js 6.x on older WebViews.
 *
 * pdf.js 6.5 calls `Uint8Array.prototype.toHex()` (fingerprints),
 * `Uint8Array.prototype.toBase64()` / `Uint8Array.fromBase64()` (font data
 * URLs, base64 images) and `Math.sumPrecise()` (layout measurements). Those
 * landed in Chromium 140, while Android WebView / older WebView2 installs may
 * still be on Chromium 138 and below — without these shims every PDF open on
 * Android throws "a.toHex is not a function" and the reader falls back to an
 * empty placeholder stage.
 *
 * This module is imported both on the window thread (main.tsx) and inside the
 * pdf.js worker (pdfWorker.ts), so it must not touch DOM APIs.
 */

type AnyRecord = Record<string, unknown>;

function defineMethod(target: object, name: string, value: (...args: never[]) => unknown): void {
  const record = target as AnyRecord;
  if (typeof record[name] === "function") return;
  Object.defineProperty(target, name, {
    value,
    configurable: true,
    writable: true,
    enumerable: false,
  });
}

const U8 = Uint8Array as unknown as {
  prototype: Uint8Array & {
    toHex?: () => string;
    toBase64?: () => string;
  };
  fromHex?: (input: string) => Uint8Array;
  fromBase64?: (input: string) => Uint8Array;
};

const HEX = "0123456789abcdef";

function bytesToHex(this: Uint8Array): string {
  let out = "";
  for (let i = 0; i < this.length; i += 1) {
    const byte = this[i];
    out += HEX[(byte >> 4) & 0x0f] + HEX[byte & 0x0f];
  }
  return out;
}

function bytesToBase64(this: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < this.length; i += chunk) {
    const slice = this.subarray(i, Math.min(this.length, i + chunk));
    binary += String.fromCharCode.apply(null, slice as unknown as number[]);
  }
  return btoa(binary);
}

function hexToBytes(input: string): Uint8Array {
  const clean = String(input).replace(/\s+/g, "");
  if (clean.length % 2 !== 0) throw new SyntaxError("Invalid hex string length");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const pair = clean.slice(i * 2, i * 2 + 2);
    if (!/^[0-9a-fA-F]{2}$/.test(pair)) throw new SyntaxError("Invalid hex character");
    out[i] = Number.parseInt(pair, 16);
  }
  return out;
}

function base64ToBytes(input: string): Uint8Array {
  const binary = atob(String(input).replace(/\s+/g, ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** Neumaier compensated sum — same accuracy goal as Math.sumPrecise for layout widths. */
function sumPrecise(values: Iterable<number>): number {
  let sum = 0;
  let compensation = 0;
  for (const raw of values) {
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      throw new RangeError("Math.sumPrecise: iterable contains a non-finite value");
    }
    const next = sum + value;
    if (Math.abs(sum) >= Math.abs(value)) {
      compensation += sum - next + value;
    } else {
      compensation += value - next + sum;
    }
    sum = next;
  }
  return sum + compensation;
}

/** TC39 upsert helpers (`Map.prototype.getOrInsert[Computed]`) — Chromium 140+. */
function getOrInsert(this: Map<unknown, unknown>, key: unknown, value: unknown): unknown {
  if (this.has(key)) return this.get(key);
  this.set(key, value);
  return value;
}

function getOrInsertComputed(
  this: Map<unknown, unknown>,
  key: unknown,
  callback: (key: unknown) => unknown,
): unknown {
  if (this.has(key)) return this.get(key);
  const value = callback(key);
  this.set(key, value);
  return value;
}

export function installPdfRuntimePolyfills(): void {
  defineMethod(U8.prototype, "toHex", bytesToHex);
  defineMethod(U8.prototype, "toBase64", bytesToBase64);
  defineMethod(U8, "fromHex", hexToBytes);
  defineMethod(U8, "fromBase64", base64ToBytes);
  defineMethod(Math, "sumPrecise", sumPrecise);
  defineMethod(Map.prototype, "getOrInsert", getOrInsert);
  defineMethod(Map.prototype, "getOrInsertComputed", getOrInsertComputed);
  defineMethod(WeakMap.prototype, "getOrInsert", getOrInsert);
  defineMethod(WeakMap.prototype, "getOrInsertComputed", getOrInsertComputed);
}

installPdfRuntimePolyfills();