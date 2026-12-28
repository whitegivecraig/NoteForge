import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";
import "./lib/pdfPolyfills";
import { applyThemeMode, readThemeMode } from "./lib/theme";
import { applyFontScale, readFontScale } from "./lib/fontScale";
import "katex/dist/katex.min.css";

// Apply the saved theme and font scale before the first paint so neither
// dark mode nor a larger text tier ever flashes the defaults.
applyThemeMode(readThemeMode());
applyFontScale(readFontScale());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
