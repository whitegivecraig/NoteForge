import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";
import "./lib/pdfPolyfills";
import { applyThemeMode, readThemeMode } from "./lib/theme";
import { applyFontScale, readFontScale } from "./lib/fontScale";
import { applyBackdropBlurMode } from "./lib/visualEffects";
import "katex/dist/katex.min.css";

// Apply the saved theme and font scale before the first paint so neither
// dark mode nor a larger text tier ever flashes the defaults.
applyThemeMode(readThemeMode());
applyFontScale(readFontScale());
// Frosted scrims are painted by the webview; decide before the first dialog can
// open whether this runtime can actually blur. The user agent hides the
// WebKitGTK version, so ask Rust and re-apply once it answers (2.52+ blurs).
applyBackdropBlurMode();
if ("__TAURI_INTERNALS__" in window || "__TAURI__" in window) {
  invoke<string | null>("webview_engine_version")
    .then((version) => {
      applyBackdropBlurMode(version);
    })
    .catch(() => {
      // Older engines without the command keep the conservative default.
    });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
