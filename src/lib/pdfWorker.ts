/**
 * pdf.js worker entry wrapped with runtime polyfills.
 *
 * Built by Vite as a module worker (`?worker&url`) so old Android WebView
 * installs (Chromium < 140) get `Uint8Array.prototype.toHex` / base64 helpers /
 * `Math.sumPrecise` inside the worker too. Without this the worker crashes
 * with "a.toHex is not a function" while parsing fingerprints.
 */
import "./pdfPolyfills";
import "pdfjs-dist/build/pdf.worker.min.mjs";