import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri sets TAURI_DEV_HOST when developing against a physical Android device.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // pdf.js spins up `new Worker(url, { type: "module" })`; keep the Vite-built
  // worker shim (pdfWorker.ts) as an ES module so the polyfills load first.
  worker: {
    format: "es",
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || "127.0.0.1",
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    // 清空 dist，防止历史内容哈希 bundle 堆积被 Tauri 一并打进 EXE / APK 导致体积膨胀。
    emptyOutDir: true,
    // Tauri 2 supported WebView targets: Windows WebView2, macOS WKWebView, Linux WebKitGTK, Android WebView.
    target: ["es2021", "chrome105", "safari13"],
    sourcemap: false,
    // vendor-pdfjs is ~500 kB, isolated in its own async chunk loaded on demand.
    chunkSizeWarningLimit: 560,
    rollupOptions: {
      output: {
        // Keep heavyweight, rarely-changing libraries in their own cacheable chunks
        // instead of one ~1.3 MB main bundle.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("pdfjs-dist")) return "vendor-pdfjs";
          if (id.includes("katex")) return "vendor-katex";
          if (id.includes("jszip")) return "vendor-jszip";
          if (id.includes("@tauri-apps")) return "vendor-tauri";
          if (id.includes("react-dom") || id.includes("/react/") || id.includes("scheduler"))
            return "vendor-react";
          return undefined;
        },
      },
    },
  },
});
