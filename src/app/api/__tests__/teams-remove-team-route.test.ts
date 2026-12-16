import { describe, expect, it, vi, beforeEach } from "vitest";
import { POST } from "../teams/remove-team/route";

vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("@/lib/recipes", () => ({ findRecipeById: vi.fn() }));
vi.mock("@/lib/openclaw-cache", () => ({ invalidateOpenClawCache: vi.fn() }));

import { runOpenClaw } from "@/lib/openclaw";
import { findRecipeById } from "@/lib/recipes";
import { invalidateOpenClawCache } from "@/lib/openclaw-cache";

function request(body: unknown, signal?: AbortSignal) {
  return new Request("https://test", { method: "POST", body: JSON.stringify(body), signal });
}
const success = { ok: true, exitCode: 0, stdout: JSON.stringify({ ok: true, removed: true }), stderr: "" };

describe("api teams remove-team route", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("returns 400 when teamId missing", async () => {
    const res = await POST(request({}));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("teamId is required");
    expect(runOpenClaw).not.toHaveBeenCalled();
  });

  it.each(["main", "MAIN", "Main", " main ", "\tMaIn\n"])("protects %s before discovery or mutation", async (teamId) => {
    const res = await POST(request({ teamId }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("protected team");
    expect(findRecipeById).not.toHaveBeenCalled();
    expect(runOpenClaw).not.toHaveBeenCalled();
  });

  it.each(["x/../../victim", "../victim", "x\\..\\victim", "%2e%2e", "--help", "a b", "Development-Team", 123, {}])("rejects invalid removal ID before commands: %s", async (teamId) => {
    const res = await POST(request({ teamId }));
    expect(res.status).toBe(400);
    expect(findRecipeById).not.toHaveBeenCalled();
    expect(runOpenClaw).not.toHaveBeenCalled();
  });

  it.each(["development-team", "customer-support-team", "builtin-team", "my-team"])("removes scaffolded instance %s independently of builtin recipe names", async (teamId) => {
    // Even a matching bundled recipe must not be mistaken for the instance.
    vi.mocked(findRecipeById).mockResolvedValue({ id: teamId, name: teamId, kind: "team", source: "builtin" });
    vi.mocked(runOpenClaw).mockResolvedValue(success);
    const req = request({ teamId });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, result: { ok: true, removed: true } });
    expect(findRecipeById).not.toHaveBeenCalled();
    expect(runOpenClaw).toHaveBeenCalledExactlyOnceWith(
      ["recipes", "remove-team", "--team-id", teamId, "--yes", "--json"], { signal: req.signal }
    );
    expect(invalidateOpenClawCache).toHaveBeenCalledWith(["agents", "list"], ["recipes", "list"], ["cron"]);
  });

  it("normalizes surrounding whitespace for an ordinary instance", async () => {
    vi.mocked(runOpenClaw).mockResolvedValue(success);
    expect((await POST(request({ teamId: " development-team " }))).status).toBe(200);
    expect(runOpenClaw).toHaveBeenCalledWith(expect.arrayContaining(["--team-id", "development-team"]), expect.anything());
  });

  it("returns failure diagnostics and invalidates caches after a command failure", async () => {
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: false, exitCode: 1, stdout: "partial output", stderr: "Team in use" });
    const res = await POST(request({ teamId: "my-team" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, error: expect.stringContaining("Team in use"), recovery: expect.stringContaining("Inspect workspace"), stdout: "partial output" });
    expect(invalidateOpenClawCache).toHaveBeenCalledOnce();
  });

  it("passes explicit ambiguous-job approval without changing the default", async () => {
    vi.mocked(runOpenClaw).mockResolvedValue(success);
    await POST(request({ teamId: "t", includeAmbiguous: true }));
    expect(runOpenClaw).toHaveBeenCalledExactlyOnceWith(
      ["recipes", "remove-team", "--team-id", "t", "--yes", "--json", "--include-ambiguous"],
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it.each(['{"ok":false,"error":"cron deletion failed"}', 'truncated JSON', '{}', '{"error":"failed"}', '{"ok":null}'])('does not report success for %s', async (stdout) => {
    vi.mocked(runOpenClaw).mockResolvedValue({ ...success, stdout });
    const res = await POST(request({ teamId: "development-team" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, recovery: expect.any(String) });
    expect(runOpenClaw).toHaveBeenCalledOnce();
  });

  it("preserves cancellation ownership and recovery without replaying", async () => {
    const controller = new AbortController();
    const req = request({ teamId: "development-team" }, controller.signal);
    vi.mocked(runOpenClaw).mockImplementation(async (_args, options) => {
      expect(options?.signal).toBe(req.signal);
      controller.abort();
      throw new Error("Removal cancelled");
    });
    const res = await POST(req);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, error: expect.stringContaining("Removal cancelled"), recovery: expect.any(String) });
    expect(runOpenClaw).toHaveBeenCalledOnce();
    expect(invalidateOpenClawCache).toHaveBeenCalledOnce();
  });
});
