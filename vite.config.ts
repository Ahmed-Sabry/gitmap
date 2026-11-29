/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
// `vite --mode e2e` (the Playwright suite in e2e/) loads a stand-in for the Tauri runtime ahead
// of the app, so the UI runs in a plain browser against the e2e engine server.
const e2eShim: Plugin = {
  name: "gitmap-e2e-shim",
  transformIndexHtml: (html) =>
    html.replace(
      '<script type="module" src="/src/main.tsx"></script>',
      '<script type="module" src="/src/e2e/tauriShim.ts"></script>\n    $&',
    ),
};

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === "e2e" ? [e2eShim] : [])],

  test: {
    // Vitest runs unit tests only; the Playwright suite lives in e2e/.
    include: ["src/**/*.test.{ts,tsx}"],
    // Vitest blanks CSS imports by default; the theme parity test reads tokens.css?raw.
    css: { include: [/tokens\.css/] },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
