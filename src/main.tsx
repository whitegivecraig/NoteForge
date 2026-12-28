import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";
import { applyThemeMode, readThemeMode } from "./lib/theme";
import "katex/dist/katex.min.css";

// Apply the saved theme before the first paint so dark mode never flashes light.
applyThemeMode(readThemeMode());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
