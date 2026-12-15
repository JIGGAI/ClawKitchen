import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ local: vi.fn(), runtime: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile: vi.fn() }));
vi.mock("node:util", () => ({ promisify: () => mocks.local }));
vi.mock("@/lib/kitchen-api", () => ({ getKitchenApi: () => ({ runtime: { system: { runCommandWithTimeout: mocks.runtime } } }) }));
import { runOpenClaw } from "../openclaw";

describe("lifecycle command isolation", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it.each(["scaffold", "scaffold-team", "remove-team"])("runs %s outside the generation-scoped runtime lease", async (command) => {
    // A retained runtime call cannot settle while its own config reload drains.
    mocks.runtime.mockImplementation(() => new Promise(() => {}));
    mocks.local.mockResolvedValue({ stdout: '{"ok":true}', stderr: "" });
    const args = ["recipes", command, "--team-id", "fixture-team"];
    expect(await runOpenClaw(args)).toMatchObject({ ok: true, exitCode: 0 });
    expect(mocks.runtime).not.toHaveBeenCalled();
    expect(mocks.local).toHaveBeenCalledWith("openclaw", args, expect.objectContaining({ timeout: 120000 }));
  });
  it("retains nonzero exit and partial diagnostics without retry", async () => {
    mocks.local.mockRejectedValue(Object.assign(new Error("failed"), { code: 1, stdout: "agents written", stderr: "cron failed" }));
    expect(await runOpenClaw(["recipes", "scaffold-team", "fixture"])).toEqual({ ok: false, exitCode: 1, stdout: "agents written", stderr: "cron failed" });
    expect(mocks.local).toHaveBeenCalledTimes(1);
    expect(mocks.runtime).not.toHaveBeenCalled();
  });
  it("keeps non-lifecycle commands on the existing runtime path", async () => {
    mocks.runtime.mockResolvedValue({ exitCode: 0, stdout: "[]", stderr: "" });
    expect(await runOpenClaw(["recipes", "list"])).toMatchObject({ ok: true });
    expect(mocks.runtime).toHaveBeenCalledTimes(1);
    expect(mocks.local).not.toHaveBeenCalled();
  });
});

it("fails closed on Windows instead of shell-interpreting hostile lifecycle arguments", async () => {
  const platform = process.platform;
  Object.defineProperty(process, "platform", { value: "win32" });
  mocks.local.mockClear();
  try {
    const result = await runOpenClaw(["recipes", "scaffold", "x & injected", "--name", "$(injected)"]);
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("shell-free");
    expect(mocks.local).not.toHaveBeenCalled();
  } finally { Object.defineProperty(process, "platform", { value: platform }); }
});
