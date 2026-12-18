import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("node:fs/promises", () => ({ default: { readFile: vi.fn(), stat: vi.fn(), readdir: vi.fn() } }));
vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_noStore: vi.fn() }));
vi.mock("@/lib/kitchen-plugins", () => ({ discoverKitchenPlugins: () => new Map() }));
vi.mock("@/lib/workflows/overview", () => ({
  resolveTeamIds: vi.fn(async () => ["alpha", "beta", "main"]),
  listRunGraphs: vi.fn(async () => ({ runs: [] })),
  listInstalledWorkflows: vi.fn(async () => []),
  readJsonOrNull: vi.fn(async () => null),
}));
vi.mock("@/app/dashboard/select-team-link", () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
import { runOpenClaw } from "@/lib/openclaw";
import { resetInventoryRefreshForTests } from "@/lib/inventory-manifest";
import { readManifest } from "@/lib/manifest";
import { loadDashboardInventory } from "../inventory";
import { listLocalTeamIds } from "@/lib/teams";
import DashboardPage from "@/app/dashboard/page";

const now = Date.parse("2026-12-18T20:00:15.461Z");
const agents = Array.from({ length: 12 }, (_, i) => ({ id: i ? "alpha-agent-" + i : "main", workspace: i ? "/fixture/workspace-alpha" : "/fixture/workspace" }));
const team = (teamId: string) => ({ teamId, displayName: null, roles: [], ticketCounts: { backlog: 3, "in-progress": 0, testing: 0, done: 0, total: 3 }, activeRunCount: 0 });
const makeManifest = () => ({ version: 1, generatedAt: new Date(now).toISOString(), agents,
  teams: { alpha: team("alpha"), beta: team("beta"), main: team("main"), attestations: team("attestations") }, recipes: [] });
let snapshot: unknown;
let configMtime: number;
const failure = { ok: false, exitCode: 1, stdout: "", stderr: "private diagnostic" };
const success = (value: unknown) => ({ ok: true, exitCode: 0, stdout: JSON.stringify(value), stderr: "" });
const dir = (name: string) => ({ name, isDirectory: () => true });

beforeEach(() => {
  resetInventoryRefreshForTests();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  snapshot = makeManifest();
  configMtime = now - 1000;
  vi.mocked(fs.readFile).mockReset().mockImplementation(async (p) => {
    if (String(p).endsWith("openclaw.json")) return JSON.stringify({ agents: { defaults: { workspace: "/fixture/workspace" } } });
    if (snapshot === null) throw Object.assign(new Error("missing"), { code: "ENOENT" });
    return typeof snapshot === "string" ? snapshot : JSON.stringify(snapshot);
  });
  vi.mocked(fs.stat).mockReset().mockImplementation(async (p) => ({ mtimeMs: String(p).endsWith("openclaw.json") ? configMtime : now - 1000 }) as Awaited<ReturnType<typeof fs.stat>>);
  vi.mocked(fs.readdir).mockReset().mockImplementation(async (p) => String(p).endsWith(".openclaw")
    ? [dir("workspace-alpha"), dir("workspace-beta"), dir("workspace-main"), dir("workspace-attestations")] as never : []);
  vi.mocked(runOpenClaw).mockReset().mockImplementation(async (args) => args[0] === "agents" ? success(agents) : failure);
});
afterEach(() => vi.useRealTimers());
const render = async () => renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));
function expectCounts(html: string) {
  expect(html).toMatch(new RegExp("Teams</div><div[^>]*>2</div>"));
  expect(html).toMatch(new RegExp("Agents</div><div[^>]*>12</div>"));
}

describe("dashboard inventory", () => {
  it("keeps two teams and twelve agents beyond the strict reader's 10-second boundary", async () => {
    for (const age of [0, 10_000, 10_001, 65_000]) {
      vi.setSystemTime(now + age);
      if (age > 10_000) expect(await readManifest()).toBeNull();
      const html = await render();
      expectCounts(html);
      expect(html).not.toContain("manifest is unavailable");
      expect(html).toContain("11 agents"); // root workspace without trailing slash
    }
    expect(vi.mocked(runOpenClaw).mock.calls.filter(([args]) => args[0] === "agents")).toHaveLength(0);
  });

  it.each(["missing", "corrupt", "future", "invalid-time", "wrong-version", "config-newer", "malformed-agents", "malformed-teams"])("falls back for %s without inventing ticket counts", async (reason) => {
    if (reason === "missing") snapshot = null;
    if (reason === "corrupt") snapshot = "not JSON";
    if (reason === "future") snapshot = { ...makeManifest(), generatedAt: new Date(now + 1000).toISOString() };
    if (reason === "invalid-time") snapshot = { ...makeManifest(), generatedAt: "invalid" };
    if (reason === "wrong-version") snapshot = { ...makeManifest(), version: 2 };
    if (reason === "config-newer") configMtime = now + 1;
    if (reason === "malformed-agents") snapshot = { ...makeManifest(), agents: [null] };
    if (reason === "malformed-teams") snapshot = { ...makeManifest(), teams: { alpha: null } };
    const html = await render();
    expectCounts(html);
    expect(html).toContain("Kitchen manifest is unavailable");
    expect(html).toContain("Unavailable"); // unknown tickets, not fabricated zeroes
    expect(html).not.toContain("No teams yet");
    expect(runOpenClaw).toHaveBeenCalledWith(["agents", "list", "--json"]);
  });

  it("does not resurrect a removed agent when the config changes and regeneration fails", async () => {
    configMtime = now + 1;
    vi.mocked(runOpenClaw).mockImplementation(async (args) => args[0] === "agents" ? success([{ id: "main" }]) : failure);
    const data = await loadDashboardInventory();
    expect(data.manifest).toBeNull();
    expect(data.agents).toEqual([{ id: "main" }]);
    expect(data.teams?.every((t) => t.agents.length === 0)).toBe(true);
  });

  it.each(["command", "invalid-json", "invalid-shape", "throw"])("renders unavailable, not zero/empty success, on %s failure", async (mode) => {
    snapshot = null;
    vi.mocked(runOpenClaw).mockImplementation(async (args) => {
      if (args[0] !== "agents" || mode === "command") return failure;
      if (mode === "throw") throw new Error("private diagnostic");
      return mode === "invalid-json" ? { ...failure, ok: true, stdout: "bad" } : success({ agents: [] });
    });
    const html = await render();
    expect(html).toMatch(new RegExp("Agents</div><div[^>]*>Unavailable</div>"));
    expect(html).toContain("Retry discovery");
    expect(html).not.toContain("No teams yet");
    expect(html).not.toContain("private diagnostic");
  });

  it("surfaces filesystem failure instead of claiming there are no teams", async () => {
    snapshot = null;
    vi.mocked(fs.readdir).mockRejectedValue(new Error("EACCES"));
    await expect(listLocalTeamIds({ strict: true })).rejects.toThrow("EACCES");
    expect(await listLocalTeamIds()).toEqual([]); // preserve older callers
    const html = await render();
    expect(html).toMatch(new RegExp("Teams</div><div[^>]*>Unavailable</div>"));
    expect(html).toMatch(new RegExp("Agents</div><div[^>]*>12</div>"));
    expect(html).toContain("Retry discovery");
  });

  it("retains a genuine empty-inventory state after successful discovery", async () => {
    snapshot = null;
    vi.mocked(fs.readdir).mockResolvedValue([]);
    vi.mocked(runOpenClaw).mockImplementation(async (args) => args[0] === "agents" ? success([]) : failure);
    const html = await render();
    expect(html).toMatch(new RegExp("Teams</div><div[^>]*>0</div>"));
    expect(html).toMatch(new RegExp("Agents</div><div[^>]*>0</div>"));
    expect(html).toContain("No teams yet");
    expect(html).not.toContain("Retry discovery");
  });
});
