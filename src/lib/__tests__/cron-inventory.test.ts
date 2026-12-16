import { afterEach, describe, expect, it, vi } from "vitest";
import { parseCronInventory, readCronInventory } from "../cron-inventory";
import { runOpenClaw } from "../openclaw";
vi.mock("../openclaw", () => ({ runOpenClaw: vi.fn() }));
afterEach(() => vi.resetAllMocks());

describe("cron inventory contract", () => {
  it.each([null, {}, { jobs: null }, { jobs: [{}] }, { jobs: [17] }, { jobs: [null] }, { jobs: [{ id: "" }] }, { jobs: [], ok: false }])("rejects malformed inventory %j", (value) => {
    expect(() => parseCronInventory(JSON.stringify(value))).toThrow();
  });
  it.each([{ jobs: [], hasMore: true }, { jobs: [], total: 8 }, { jobs: [], offset: 200 }, { jobs: [], nextOffset: 200 }, { jobs: [], hasMore: "true" }])("rejects partial pages %j", (value) => {
    expect(() => parseCronInventory(JSON.stringify(value))).toThrow("incomplete");
  });
  it("accepts the owner CLI combined inventory beyond one 200-row page", () => {
    const jobs = Array.from({ length: 205 }, (_, index) => ({ id: String(index), enabled: index % 2 === 0 }));
    expect(parseCronInventory(JSON.stringify({ jobs, total: 205, offset: 0, limit: 200, hasMore: false, nextOffset: null }))).toEqual(jobs);
    expect(parseCronInventory('{"jobs":[]}')).toEqual([]);
  });
  it("coalesces concurrent requests without caching across later reads", async () => {
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stdout: '{"jobs":[]}', stderr: "" });
    await Promise.all([readCronInventory(), readCronInventory()]);
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
    await readCronInventory();
    expect(runOpenClaw).toHaveBeenCalledTimes(2);
  });
  it("can recover after invalid JSON or a rejected invocation", async () => {
    vi.mocked(runOpenClaw).mockRejectedValueOnce(new Error("offline"));
    await expect(readCronInventory()).rejects.toThrow("offline");
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stdout: "invalid", stderr: "" });
    await expect(readCronInventory()).rejects.toThrow();
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stdout: '{"jobs":[]}', stderr: "" });
    expect(await readCronInventory()).toEqual([]);
  });
});
