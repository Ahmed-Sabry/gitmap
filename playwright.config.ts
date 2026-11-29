import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests for the GitMap UI. The app runs from `vite --mode e2e` with a stand-in for the
 * Tauri runtime (src/e2e/tauriShim.ts) that forwards commands to the real engine, served by
 * `cargo run --example e2e_server` over deterministic fixture repositories.
 *
 * Chromium matches the Windows webview (WebView2) and WebKit is the closest match to the macOS
 * webview (WKWebView).
 */
const ENGINE_PORT = 1430;
const APP_PORT = 1425;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  // Tests share one engine server, whose sessions every test resets.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  expect: {
    // Small tolerance for anti-aliasing differences between machines.
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, threshold: 0.25, animations: "disabled" },
  },
  // Screenshot baselines are taken on Linux (CI); other platforms render text differently.
  snapshotPathTemplate: "{testDir}/__screenshots__/{projectName}/{testFilePath}/{arg}{ext}",
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    colorScheme: "dark",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      command: `cargo run --quiet --manifest-path src-tauri/Cargo.toml --example e2e_server -- ${ENGINE_PORT}`,
      url: `http://127.0.0.1:${ENGINE_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
      stdout: "pipe",
    },
    {
      command: `npx vite --mode e2e --host 127.0.0.1 --port ${APP_PORT} --strictPort`,
      url: `http://127.0.0.1:${APP_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
