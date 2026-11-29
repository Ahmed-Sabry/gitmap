// Fails when an interaction in e2e/interactions.ts has no test tagged with it, or a test uses a
// tag that is not in the registry. Run with `npm run e2e:coverage` (no browser or server needed).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const registry = readFileSync(new URL("./interactions.ts", import.meta.url), "utf8");
const block = registry.slice(registry.indexOf("INTERACTIONS = {"), registry.indexOf("} as const"));
const ids = [...block.matchAll(/^\s*"([a-z0-9.-]+)":/gm)].map((m) => m[1]);

const out = execFileSync(
  "npx",
  ["playwright", "test", "--list", "--reporter=json", "--project=chromium"],
  { encoding: "utf8", env: { ...process.env, GITMAP_E2E_LIST: "1" }, maxBuffer: 64 << 20 },
);
const report = JSON.parse(out);
const tags = new Set();
const walk = (suite) => {
  for (const spec of suite.specs ?? []) for (const t of spec.tags ?? []) tags.add(t.replace(/^@/, ""));
  for (const s of suite.suites ?? []) walk(s);
};
for (const s of report.suites) walk(s);

const missing = ids.filter((id) => !tags.has(id));
const unknown = [...tags].filter((t) => !ids.includes(t));
console.log(`${ids.length - missing.length}/${ids.length} interactions covered by e2e tests.`);
if (missing.length) console.error(`Not covered:\n  ${missing.join("\n  ")}`);
if (unknown.length) console.error(`Tags not in e2e/interactions.ts:\n  ${unknown.join("\n  ")}`);
process.exit(missing.length || unknown.length ? 1 : 0);
