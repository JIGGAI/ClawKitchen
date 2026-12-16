import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("node:fs/promises", () => ({ default: { readFile: vi.fn(), stat: vi.fn(), readdir: vi.fn() } }));
vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_noStore: vi.fn() }));
vi.mock("@/app/chat/chat-client", () => ({
  default: ({ agents }: { agents: Array<{ id: string }> }) => <div data-roster={agents.map((a) => a.id).join(",")} />,
}));

import { runOpenClaw } from "@/lib/openclaw";
import { loadChatAgents } from "@/lib/chat/agents";
import ChatPage from "@/app/chat/page";
import { resetInventoryRefreshForTests } from "@/lib/inventory-manifest";

const now = Date.parse("2026-12-16T00:00:00Z");
const live = [{ id: "main", identityName: "Primary", isDefault: true }, { id: "lead", workspace: "/test/workspace-example" }];
const snapshot = () => ({ version: 1, generatedAt: new Date(now).toISOString(), agents: live, recipes: [], teams: {} });

beforeEach(() => {
  resetInventoryRefreshForTests();
  vi.mocked(fs.readdir).mockResolvedValue([]);
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.mocked(fs.readFile).mockReset().mockImplementation(async (p) => String(p).endsWith("openclaw.json") ? JSON.stringify({ agents: { defaults: { workspace: "/test" } } }) : JSON.stringify(snapshot()));
  vi.mocked(fs.stat).mockReset().mockResolvedValue({ mtimeMs: now - 1000 } as Awaited<ReturnType<typeof fs.stat>>);
  vi.mocked(runOpenClaw).mockReset().mockResolvedValue({ ok: true, exitCode: 0, stdout: JSON.stringify(live), stderr: "" });
});
afterEach(() => vi.useRealTimers());

describe("chat agent discovery", () => {
  it("uses the fresh manifest without spawning a command", async () => {
    expect(await loadChatAgents()).toEqual([
      { id: "main", name: "Primary", isDefault: true, team: null, teamName: null },
      { id: "lead", name: "lead", isDefault: false, team: "example", teamName: "example" },
    ]);
    expect(runOpenClaw).not.toHaveBeenCalled();
  });

  it("still renders the roster after the 10-second freshness boundary", async () => {
    const render = async () => renderToStaticMarkup(await ChatPage({ searchParams: Promise.resolve({}) }));
    expect(await render()).toContain('data-roster="main,lead"');
    vi.setSystemTime(now + 10_001);
    expect(await render()).toContain('data-roster="main,lead"');
    expect(runOpenClaw).toHaveBeenCalledWith(["recipes", "kitchen-manifest"]);
  });

  it("does not replay removed agents when config is newer than a recent manifest", async () => {
    vi.mocked(fs.stat).mockResolvedValue({ mtimeMs: now + 1 } as Awaited<ReturnType<typeof fs.stat>>);
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stdout: JSON.stringify([live[0]]), stderr: "" });
    expect((await loadChatAgents()).map((a) => a.id)).toEqual(["main"]);
  });

  it("falls back when the manifest file is missing", async () => {
    vi.mocked(fs.readFile).mockRejectedValue(new Error("ENOENT"));
    expect(await loadChatAgents()).toHaveLength(2);
  });

  it("falls back when the manifest is unparseable", async () => {
    vi.mocked(fs.readFile).mockResolvedValue("{");
    expect(await loadChatAgents()).toHaveLength(2);
  });

  it("confirms an empty derived roster against the authoritative inventory", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify({ ...snapshot(), agents: [] }));
    expect(await loadChatAgents()).toHaveLength(2);
  });

  it("permits a genuinely empty authoritative inventory", async () => {
    vi.mocked(fs.readFile).mockRejectedValue(new Error("ENOENT"));
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stdout: "[]", stderr: "" });
    expect(await loadChatAgents()).toEqual([]);
  });

  it.each(["{", "{}", "null", '[{"id":1}]', '[{"id":"a","workspace":5}]'])("rejects malformed live inventory %s", async (stdout) => {
    vi.mocked(fs.readFile).mockRejectedValue(new Error("ENOENT"));
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stdout, stderr: "" });
    await expect(loadChatAgents()).rejects.toThrow();
  });

  it("renders a retryable unavailable state, not an empty roster, on command failure", async () => {
    vi.mocked(fs.readFile).mockRejectedValue(new Error("ENOENT"));
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: false, exitCode: 1, stdout: "", stderr: "private runtime diagnostic" });
    const html = renderToStaticMarkup(await ChatPage({ searchParams: Promise.resolve({ agent: "main", thread: "agent:main:main" }) }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("temporarily unavailable");
    expect(html).toContain("Retry agent discovery");
    expect(html).toContain('value="agent:main:main"');
    expect(html).not.toContain("data-roster");
    expect(html).not.toContain("No agents");
    expect(html).not.toContain("private runtime diagnostic");
  });
});
