import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

// Only disposable fixture data; never start a Gateway or invoke the real CLI.
const home = await fs.mkdtemp(path.join(os.tmpdir(), "kitchen-inventory-smoke-"));
process.env.HOME = home;
const root = path.resolve(import.meta.dirname, "..");
const state = path.join(home, ".openclaw");
const workspace = path.join(state, "workspace");
await fs.mkdir(path.join(workspace, "recipes"), { recursive: true });
await fs.writeFile(path.join(workspace, "recipes", "custom.md"), "fixture");
await fs.writeFile(path.join(state, "openclaw.json"), JSON.stringify({ agents: { defaults: { workspace } } }));
const agents = [{ id: "main", identityName: "Primary", isDefault: true }, { id: "fixture-keep", identityName: "Keep" }];
const recipes = [{ id: "custom", name: "Custom", kind: "team", source: "workspace" }];
let refreshes = 0;
let fallbackCalls = 0;
let running = Promise.resolve();
globalThis.__clawkitchen_api = {
 config: {}, runtime: { system: { runCommandWithTimeout: async (argv) => {
   if (argv.join(" ") === "openclaw recipes kitchen-manifest") {
     refreshes++;
     const slow = refreshes > 1;
     running = (async () => {
       await new Promise(resolve => setTimeout(resolve, slow ? 15_000 : 350));
       const manifest = { version: 1, generatedAt: new Date().toISOString(), agents, recipes, teams: {} };
       await fs.writeFile(path.join(state, "kitchen-manifest.json"), JSON.stringify(manifest));
     })();
     await running;
     return { code: 0, stdout: "{}", stderr: "" };
   }
   fallbackCalls++;
   throw new Error("Unexpected CLI fallback: " + argv.join(" "));
 } } }
};
const { default: next } = await import("next");
const app = next({ dev: false, dir: root, hostname: "127.0.0.1" });
let server;
const results = [];
try {
 await app.prepare();
 server = http.createServer(app.getRequestHandler());
 await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
 const address = server.address();
 const base = "http://127.0.0.1:" + address.port;
 async function pages(phase) {
   for (const route of ["/agents", "/recipes", "/chat"]) {
     const start = performance.now();
     const response = await fetch(base + route, { signal: AbortSignal.timeout(5000) });
     const body = await response.text();
     const ms = Math.round(performance.now() - start);
     assert.equal(response.status, 200);
     assert.ok(body.includes("fixture-keep"), phase + " " + route + " lost inventory");
     assert.ok(!body.includes("No agents found"));
     if (phase !== "cold") assert.ok(ms < 1000, phase + " " + route + " blocked behind refresh");
     results.push({ phase, route, ms });
   }
 }
 await pages("cold");
 assert.equal(refreshes, 1);
 await pages("warm");
 await new Promise(resolve => setTimeout(resolve, 11_000));
 await pages("aged-11s");
 // A second freshness window must not restart a cold CLI for each page.
 await new Promise(resolve => setTimeout(resolve, 11_000));
 await pages("aged-22s");
 for (const route of ["/api/agents", "/api/recipes", "/api/manifest"]) assert.equal((await fetch(base + route)).status, 200);
 assert.equal(refreshes, 1, "SSR/API bundles launched duplicate refreshes");
 assert.equal(fallbackCalls, 0);
 await running;
 console.log(JSON.stringify({ ok: true, refreshes, fallbackCalls, results }, null, 2));
} finally {
 await running;
 if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
 await app.close();
 await fs.rm(home, { recursive: true, force: true });
}
