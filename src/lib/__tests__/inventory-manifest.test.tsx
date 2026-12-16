import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import fs from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("node:fs/promises", () => ({ default: { readFile: vi.fn(), stat: vi.fn(), readdir: vi.fn() } }));
vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_noStore: vi.fn() }));
vi.mock("@/app/agents/HomeClient", () => ({ default: ({ agents }: { agents: { id: string }[] }) => <div>{agents.map(a => a.id).join(",")}</div> }));
vi.mock("@/app/recipes/recipes-client", () => ({ default: ({ installedAgentIds }: { installedAgentIds: string[] }) => <div>{installedAgentIds.join(",")}</div> }));
vi.mock("@/app/chat/chat-client", () => ({ default: ({ agents }: { agents: { id: string }[] }) => <div>{agents.map(a => a.id).join(",")}</div> }));
import { runOpenClaw } from "@/lib/openclaw";
import { readInventoryManifest, resetInventoryRefreshForTests, invalidateInventoryManifest } from "@/lib/inventory-manifest";
import { invalidateOpenClawCache } from "@/lib/openclaw-cache";
import AgentsPage from "@/app/agents/page";
import RecipesPage from "@/app/recipes/page";
import ChatPage from "@/app/chat/page";
import { GET as agentsGET } from "@/app/api/agents/route";
import { GET as recipesGET } from "@/app/api/recipes/route";
import { GET as manifestGET } from "@/app/api/manifest/route";

const now = Date.parse("2026-12-16T00:00:00Z");
const makeManifest = () => ({ version: 1, generatedAt: new Date(now).toISOString(), teams: {}, agents: [{ id: "main", isDefault: true }, { id: "keep" }], recipes: [{ id: "custom", name: "Custom", kind: "team", source: "workspace" }] });
let snapshot: ReturnType<typeof makeManifest> | null;
let configMtime: number;
let directoryMtime: number;
let recipeMtime: number;
const ok = { ok: true, exitCode: 0, stdout: "{}", stderr: "" };
const fail = { ok: false, exitCode: 1, stdout: "", stderr: "unavailable" };

beforeEach(() => {
  resetInventoryRefreshForTests();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  snapshot = makeManifest();
  configMtime = directoryMtime = recipeMtime = now - 1000;
  vi.mocked(fs.readFile).mockReset().mockImplementation(async (p) => {
    if (String(p).endsWith("openclaw.json")) return JSON.stringify({ agents: { defaults: { workspace: "/fixture" } } });
    if (!snapshot) throw Object.assign(new Error("missing"), { code: "ENOENT" });
    return JSON.stringify(snapshot);
  });
  vi.mocked(fs.stat).mockReset().mockImplementation(async (p) => ({ mtimeMs: String(p).endsWith("openclaw.json") ? configMtime : String(p).endsWith(".md") ? recipeMtime : directoryMtime }) as Awaited<ReturnType<typeof fs.stat>>);
  vi.mocked(fs.readdir).mockReset().mockResolvedValue(["custom.md"] as never);
  vi.mocked(runOpenClaw).mockReset().mockResolvedValue(fail);
});
afterEach(() => vi.useRealTimers());

async function renderPages() {
  const agents = renderToStaticMarkup(await AgentsPage());
  const recipes = renderToStaticMarkup(await RecipesPage({ searchParams: Promise.resolve({}) }));
  const chat = renderToStaticMarkup(await ChatPage({ searchParams: Promise.resolve({}) }));
  return [agents, recipes, chat];
}

describe("shared inventory discovery", () => {
  it("keeps all three pages and APIs available beyond 10s while one refresh is pending", async () => {
    for (const html of await renderPages()) expect(html).toContain("main,keep");
    expect(runOpenClaw).not.toHaveBeenCalled();
    let release!: (value: typeof ok) => void;
    vi.mocked(runOpenClaw).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    for (const age of [10_001, 35_000, 65_000]) {
      vi.setSystemTime(now + age);
      for (const html of await renderPages()) expect(html).toContain("main,keep");
      expect((await (await agentsGET()).json()).agents).toHaveLength(2);
      expect((await (await recipesGET()).json()).recipes).toHaveLength(1);
      expect((await manifestGET()).status).toBe(200);
    }
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
    expect(runOpenClaw).toHaveBeenCalledWith(["recipes", "kitchen-manifest"]);
    release(ok);
  });

  it("coalesces cold page requests and reads the newly generated snapshot", async () => {
    snapshot = null;
    let release!: () => void;
    let started!: () => void;
    const began = new Promise<void>(resolve => { started = resolve; });
    vi.mocked(runOpenClaw).mockImplementation(async () => {
      started();
      await new Promise<void>(resolve => { release = resolve; });
      snapshot = makeManifest();
      return ok;
    });
    const results = Promise.all([AgentsPage(), RecipesPage({ searchParams: Promise.resolve({}) }), ChatPage({ searchParams: Promise.resolve({}) })]);
    await began;
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
    release();
    for (const element of await results) expect(renderToStaticMarkup(element)).toContain("main,keep");
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
  });

  it.each(["config", "recipe", "directory", "mutation"])("rejects changed %s inventory even when regeneration fails", async (source) => {
    vi.setSystemTime(now + 1000);
    if (source === "config") configMtime = now + 1;
    if (source === "recipe") recipeMtime = now + 1;
    if (source === "directory") directoryMtime = now + 1;
    if (source === "mutation") invalidateOpenClawCache(["recipes", "list"]);
    expect(await readInventoryManifest()).toBeNull();
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
  });

  it("does not republish a snapshot invalidated during pending generation", async () => {
    snapshot = null;
    let release!: () => void;
    let started!: () => void;
    const began = new Promise<void>(resolve => { started = resolve; });
    vi.mocked(runOpenClaw).mockImplementation(async () => {
      started();
      await new Promise<void>(resolve => { release = resolve; });
      snapshot = makeManifest();
      return ok;
    });
    const pending = readInventoryManifest();
    await began;
    vi.setSystemTime(now + 1000);
    invalidateInventoryManifest();
    release();
    expect(await pending).toBeNull();
  });

  it("allows a newer post-deletion snapshot but never the old roster", async () => {
    configMtime = now + 1;
    vi.setSystemTime(now + 2000);
    vi.mocked(runOpenClaw).mockImplementation(async () => {
      snapshot = { ...makeManifest(), generatedAt: new Date(now + 2000).toISOString(), agents: [{ id: "main", isDefault: true }] };
      return ok;
    });
    expect((await readInventoryManifest())?.agents.map(a => a.id)).toEqual(["main"]);
  });

  it("backs off failed background refresh without caching failure as an empty inventory", async () => {
    vi.setSystemTime(now + 10_001);
    expect((await readInventoryManifest())?.agents).toHaveLength(2);
    await Promise.resolve();
    vi.setSystemTime(now + 30_000);
    expect((await readInventoryManifest())?.agents).toHaveLength(2);
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
  });

  it("fails closed when source validation is unreadable", async () => {
    vi.mocked(fs.readdir).mockRejectedValue(Object.assign(new Error("denied"), { code: "EACCES" }));
    expect(await readInventoryManifest()).toBeNull();
  });

  it.each(["entries", "list"])("rejects a deleted agent in %s even when mtime is unchanged", async (shape) => {
    vi.mocked(fs.readFile).mockImplementation(async (p) => {
      if (String(p).endsWith("openclaw.json")) return JSON.stringify({ agents: { defaults: { workspace: "/fixture" }, ...(shape === "entries" ? { entries: { main: {} } } : { list: [{ id: "main" }] }) } });
      return JSON.stringify(snapshot);
    });
    expect(await readInventoryManifest()).toBeNull();
  });

  it("does not equate an empty derived roster with authoritative absence", async () => {
    snapshot = { ...makeManifest(), agents: [] };
    expect(await readInventoryManifest()).toBeNull();
  });
});
