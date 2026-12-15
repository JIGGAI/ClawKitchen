import { afterEach, describe, expect, it, vi } from "vitest";
import { isTeamPageReady, waitForTeamPageReady } from "../team-readiness";
afterEach(() => vi.unstubAllGlobals());
describe("team page readiness", () => {
  it.each([
    { agents: [{ id: "new-team-lead" }], status: 200, ready: true },
    { agents: [], status: 200, ready: false },
    { agents: [{ id: "other-team-lead" }], status: 200, ready: false },
    { agents: [{ id: "new-team-lead" }], status: 500, ready: false },
  ])("checks agents and HTTP status: $ready", async ({ agents, status, ready }) => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ recipes: [{ id: "new-team", kind: "team" }] }))
      .mockResolvedValueOnce(Response.json({ ok: true, missing: false }))
      .mockResolvedValueOnce(Response.json({ agents }, { status }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await isTeamPageReady("new-team", ["new-team-lead"])).toBe(ready);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.every(([, options]) => options.cache === "no-store" && !options.method)).toBe(true);
  });
});

it("does not accept a neighboring team or an incomplete role set", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ recipes: [{ id: "sales", kind: "team" }] }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ agents: [{ id: "sales-east-lead" }, { id: "sales-lead" }] })));
  expect(await isTeamPageReady("sales", ["sales-lead", "sales-dev"])).toBe(false);
});
it("aborts a hung readiness fetch at the overall deadline", async () => {
  vi.stubGlobal("fetch", vi.fn((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("aborted")));
  })));
  await expect(waitForTeamPageReady("new-team", ["new-team-lead"], 10)).rejects.toThrow("do not recreate");
});
