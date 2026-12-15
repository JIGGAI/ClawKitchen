import { describe, expect, it, vi, beforeEach } from "vitest";
import { POST } from "../scaffold/route";
import path from "node:path";

vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("@/lib/paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/paths")>();
  return { ...actual, readOpenClawConfig: vi.fn() };
});
vi.mock("node:fs/promises", () => ({
  default: { mkdir: vi.fn(), writeFile: vi.fn(), stat: vi.fn() },
}));

import { runOpenClaw } from "@/lib/openclaw";
import { readOpenClawConfig } from "@/lib/paths";
import fs from "node:fs/promises";

describe("api scaffold route", () => {
  beforeEach(() => {
    vi.mocked(runOpenClaw).mockReset();
    vi.mocked(readOpenClawConfig).mockReset().mockResolvedValue({ agents: { defaults: { workspace: "/mock-workspace" } } });
    vi.mocked(fs.mkdir).mockReset();
    vi.mocked(fs.writeFile).mockReset();
    vi.mocked(fs.stat).mockReset().mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
  });

  it("returns ok on agent scaffold success", async () => {
    vi.mocked(runOpenClaw).mockResolvedValue({
      ok: true,
      exitCode: 0,
      stdout: "[]",
      stderr: "",
    });

    const res = await POST(
      new Request("https://test", {
        method: "POST",
        body: JSON.stringify({ kind: "agent", recipeId: "my-agent" }),
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.args).toEqual(["recipes", "scaffold", "my-agent"]);
    expect(runOpenClaw).toHaveBeenCalledWith(["recipes", "scaffold", "my-agent"], { signal: expect.any(AbortSignal) });
  });

  it("returns ok on team scaffold success", async () => {
    vi.mocked(runOpenClaw).mockResolvedValue({
      ok: true,
      exitCode: 0,
      stdout: "[]",
      stderr: "",
    });

    const res = await POST(
      new Request("https://test", {
        method: "POST",
        body: JSON.stringify({
          kind: "team",
          recipeId: "my-team",
          teamId: "my-team",
        }),
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.args).toContain("scaffold-team");
    expect(json.args).toContain("--team-id");
  });

  it("returns 500 when scaffold execution throws", async () => {
    vi.mocked(runOpenClaw).mockImplementation(async args => {
      if (args[1] === "scaffold") throw new Error("Command failed");
      return { ok: true, exitCode: 0, stdout: "[]", stderr: "" };
    });

    const res = await POST(
      new Request("https://test", {
        method: "POST",
        body: JSON.stringify({ kind: "agent", recipeId: "my-agent" }),
      })
    );
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.ok).toBe(false);
    expect(json.error).toBe("Command failed");
  });

  it.each([["yes", "on"], ["no", "off"]])("passes request-scoped cron choice %s without config writes", async (choice, mode) => {
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stdout: "[]", stderr: "" });
    const res = await POST(new Request("https://test", { method: "POST", body: JSON.stringify({
      kind: "team", recipeId: "customer-support-team", teamId: "new-team", cronInstallChoice: choice,
    }) }));
    expect(res.status).toBe(200);
    expect(runOpenClaw).toHaveBeenCalledWith(["recipes", "scaffold-team", "customer-support-team", "--team-id", "new-team", "--cron-installation", mode], { signal: expect.any(AbortSignal) });
    expect(vi.mocked(runOpenClaw).mock.calls.some(([args]) => args[0] === "config")).toBe(false);
  });

  describe.each(["team", "agent"])("%s discovery preflight", (kind) => {
    const malformed = ["not json", "{}", "null", '"inventory"', "[null]", "[{}]", "[17]", '["bad"]', '[{"id":null}]', '[{"id":""}]', '[{"id":"   "}]', '[{"id":17}]', '[{"id":"valid"},{}]', '[{"id":"new-id"},{}]'];
    it.each(["recipes", "agents"])("blocks malformed %s inventory before writes", async (inventory) => {
      for (const stdout of malformed) {
        vi.mocked(runOpenClaw).mockClear().mockImplementation(async args => ({
          ok: true, exitCode: 0, stdout: args[0] === inventory && args[1] === "list" ? stdout : "[]", stderr: "",
        }));
        const res = await POST(new Request("https://test", { method: "POST", body: JSON.stringify({
          kind, recipeId: "source", teamId: "new-id", agentId: "new-id",
        }) }));
        expect(res.status, stdout).toBe(503);
        expect(await res.json()).toMatchObject({ ok: false, error: expect.stringContaining("Restore discovery") });
        expect(vi.mocked(runOpenClaw).mock.calls.every(([args]) => ["list", "show"].includes(args[1]))).toBe(true);
        expect(fs.mkdir).not.toHaveBeenCalled();
        expect(fs.writeFile).not.toHaveBeenCalled();
      }
    });
    it.each(["failed", "thrown"])("blocks %s recipe discovery before writes", async (failure) => {
      vi.mocked(runOpenClaw).mockImplementation(async args => {
        if (args[0] === "recipes" && args[1] === "list") {
          if (failure === "thrown") throw new Error("offline");
          return { ok: false, exitCode: 1, stdout: "[]", stderr: "offline" };
        }
        return { ok: true, exitCode: 0, stdout: "[]", stderr: "" };
      });
      const res = await POST(new Request("https://test", { method: "POST", body: JSON.stringify({
        kind, recipeId: "source", teamId: "new-id", agentId: "new-id",
      }) }));
      expect(res.status).toBe(503);
      expect(vi.mocked(runOpenClaw).mock.calls.every(([args]) => ["list", "show"].includes(args[1]))).toBe(true);
      expect(fs.mkdir).not.toHaveBeenCalled();
      expect(fs.writeFile).not.toHaveBeenCalled();
    });
    it("rejects a valid recipe collision", async () => {
      vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stdout: '[{"id":"new-id"}]', stderr: "" });
      const res = await POST(new Request("https://test", { method: "POST", body: JSON.stringify({
        kind, recipeId: "source", teamId: "new-id", agentId: "new-id",
      }) }));
      expect(res.status).toBe(409);
      expect(fs.writeFile).not.toHaveBeenCalled();
      expect(vi.mocked(runOpenClaw).mock.calls.every(([args]) => ["list", "show"].includes(args[1]))).toBe(true);
    });
  });

  it("persists team provenance on team scaffold", async () => {
    vi.mocked(runOpenClaw).mockResolvedValue({
      ok: true,
      exitCode: 0,
      stdout: "[]",
      stderr: "",
    });
    vi.mocked(readOpenClawConfig).mockResolvedValue({
      agents: { defaults: { workspace: "/mock-workspace" } },
    });
    vi.mocked(fs.mkdir).mockResolvedValue(undefined);
    vi.mocked(fs.writeFile).mockResolvedValue(undefined);

    const res = await POST(
      new Request("https://test", {
        method: "POST",
        body: JSON.stringify({
          kind: "team",
          recipeId: "my-team",
          teamId: "my-team",
        }),
      })
    );
    expect(res.status).toBe(200);
    expect(fs.mkdir).toHaveBeenCalledWith(
      path.resolve("/mock-workspace", "..", "workspace-my-team"),
      { recursive: true }
    );
    expect(fs.writeFile).toHaveBeenCalledWith(
      path.join(path.resolve("/mock-workspace", "..", "workspace-my-team"), "team.json"),
      expect.stringContaining("my-team"),
      "utf8"
    );
  });

  it("does not persist provenance for a structured failure with exit zero", async () => {
    vi.mocked(runOpenClaw).mockImplementation(async args => ({ ok: true, exitCode: 0, stdout: args[1] === "scaffold-team" ? '{"ok":false}' : "[]", stderr: "" }));
    const res = await POST(new Request("https://test", { method: "POST", body: JSON.stringify({ kind: "team", recipeId: "source", teamId: "new-team" }) }));
    expect(res.status).toBe(500);
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it.each(["team", "agent"])("reports resolved failure without fabricating %s provenance", async (kind) => {
    vi.mocked(readOpenClawConfig).mockResolvedValue({ agents: { defaults: { workspace: "/mock-workspace" } } });
    vi.mocked(runOpenClaw).mockImplementation(async (args) => ({
      ok: !["scaffold", "scaffold-team"].includes(args[1]),
      exitCode: ["scaffold", "scaffold-team"].includes(args[1]) ? 1 : 0,
      stdout: args[1] === "list" ? "[]" : "partial output",
      stderr: ["scaffold", "scaffold-team"].includes(args[1]) ? "cron reconciliation failed" : "",
    }));
    const res = await POST(new Request("https://test", { method: "POST", body: JSON.stringify({
      kind, recipeId: "source", teamId: "new-team", agentId: "new-agent", cronInstallChoice: "no",
    }) }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, exitCode: 1, stdout: "partial output", error: "cron reconciliation failed", recovery: expect.stringContaining("partially") });
    expect(fs.mkdir).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(vi.mocked(runOpenClaw).mock.calls.filter(([args]) => ["scaffold", "scaffold-team"].includes(args[1]))).toHaveLength(1);
    expect(vi.mocked(runOpenClaw).mock.calls.some(([args]) => args[0] === "config")).toBe(false);
  });
  it("rejects a repeated create when partial provisioning left a workspace", async () => {
    vi.mocked(readOpenClawConfig).mockResolvedValue({ agents: { defaults: { workspace: "/mock-workspace" } } });
    vi.mocked(runOpenClaw).mockImplementation(async (args) => {
      if (args[1] === "scaffold-team") {
        vi.mocked(fs.stat).mockResolvedValue({ isDirectory: () => true } as Awaited<ReturnType<typeof fs.stat>>);
        return { ok: false, exitCode: 1, stdout: "agents created", stderr: "cron failed" };
      }
      return { ok: true, exitCode: 0, stdout: "[]", stderr: "" };
    });
    const request = () => new Request("https://test", { method: "POST", body: JSON.stringify({ kind: "team", recipeId: "source", teamId: "new-team" }) });
    expect((await POST(request())).status).toBe(500);
    const retry = await POST(request());
    expect(retry.status).toBe(409);
    expect(vi.mocked(runOpenClaw).mock.calls.filter(([args]) => args[1] === "scaffold-team")).toHaveLength(1);
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

});
