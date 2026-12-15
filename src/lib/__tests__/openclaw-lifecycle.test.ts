import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ local: vi.fn(), runtime: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile: vi.fn() }));
vi.mock("node:util", () => ({ promisify: () => vi.fn() }));
vi.mock("@/lib/owned-process", () => ({ runOwnedProcess: mocks.local }));
vi.mock("@/lib/kitchen-api", () => ({ getKitchenApi: () => ({ runtime: { system: { runCommandWithTimeout: mocks.runtime } } }) }));
import { runOpenClaw } from "../openclaw";

describe("lifecycle command isolation", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it.each(["scaffold", "scaffold-team", "remove-team"])("runs %s outside the generation-scoped runtime lease", async (command) => {
    // A retained runtime call cannot settle while its own config reload drains.
    mocks.runtime.mockImplementation(() => new Promise(() => {}));
    mocks.local.mockResolvedValue({ ok: true, exitCode: 0, stdout: '{"ok":true}', stderr: "" });
    const args = ["recipes", command, "--team-id", "fixture-team"];
    expect(await runOpenClaw(args)).toMatchObject({ ok: true, exitCode: 0 });
    expect(mocks.runtime).not.toHaveBeenCalled();
    expect(mocks.local).toHaveBeenCalledWith("openclaw", args, expect.objectContaining({ timeoutMs: 120000 }));
  });
  it("retains nonzero exit and partial diagnostics without retry", async () => {
    mocks.local.mockResolvedValue({ ok: false, exitCode: 1, stdout: "agents written", stderr: "cron failed" });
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

it("forwards request cancellation to the process owner", async () => {
  const controller = new AbortController();
  mocks.local.mockResolvedValue({ ok: false, exitCode: 1, stdout: "", stderr: "cancelled" });
  await runOpenClaw(["recipes", "scaffold", "fixture"], { signal: controller.signal });
  expect(mocks.local).toHaveBeenLastCalledWith("openclaw", ["recipes", "scaffold", "fixture"], { timeoutMs: 120000, signal: controller.signal });
});
