import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import { runOpenClaw } from "@/lib/openclaw";
import { getTeamCronJobs } from "@/lib/team-cron-cache";
import { GET } from "@/app/api/cron/jobs/route";

vi.mock("node:fs/promises", () => ({ default: { readFile: vi.fn(), writeFile: vi.fn(), mkdir: vi.fn() } }));
vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("@/lib/paths", () => ({
  getTeamWorkspaceDir: vi.fn(async (id: string) => "/test/workspace-" + id),
  readOpenClawConfig: vi.fn(async () => ({ agents: { defaults: {} } })),
}));

const teamId = "vrm-development-team";
const ids = [
  "b08de154-725d-4d81-817f-8c016e69f04f", "d52055d4-dc94-458d-b16a-dd24a80d3f65",
  "f1e3cae3-73cd-43a2-a210-eb5873bbecbf", "e0a93d6b-e08a-497e-a888-299a9af3a220",
  "07cde74b-9a24-4f48-9894-9e0c66dddfe0",
];
const roles = ["lead", "dev", "dev-2", "devops", "test"];
const jobs = ids.map((id, index) => ({ id, agentId: teamId + "-" + roles[index], enabled: true }));
let provenance: Record<string, unknown>;
let snapshot: unknown;
function inventory(rows: unknown[], extra = {}) {
  vi.mocked(runOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stderr: "", stdout: JSON.stringify({ jobs: rows, ...extra }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  provenance = { version: 1, entries: Object.fromEntries(ids.map((id) => [id, { installedCronId: id, orphaned: false }])) };
  snapshot = { version: 1, cachedAt: "2026-12-16T00:21:59.730Z", teamId, jobs: [], installedIds: ids };
  vi.mocked(fs.readFile).mockImplementation(async (file) => JSON.stringify(String(file).endsWith("cron-jobs-cache.json") ? snapshot : provenance));
  inventory(jobs);
});

describe("team cron authoritative inventory", () => {
  it("repairs the exact persistent VRM phantom-empty snapshot via the normal API request", async () => {
    const response = await GET(new Request("http://localhost/api/cron/jobs?teamId=" + teamId));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.jobs).toEqual(jobs);
    expect(body.installedIds).toEqual(ids);
    expect(runOpenClaw).toHaveBeenCalledWith(["cron", "list", "--all", "--json"]);
  });

  it("uses exact provenance, not team names, agent prefixes, owner fields, or payload kind", async () => {
    const rows = [
      { ...jobs[0], enabled: false },
      { id: ids[1], agentId: "main", owner: { agentId: "main" }, payload: { kind: "command" } },
      { id: ids[2], owner: { agentId: teamId + "-dev-2" } },
      { id: "unrelated", agentId: "other-lead" },
      { id: "prefix-collision", agentId: teamId + "-extra-lead", name: teamId },
      { id: "uninstalled-member", agentId: teamId + "-lead" },
      { id: "shared-agent", agentId: "main" }, { id: "no-team", payload: { kind: "command" } },
    ];
    inventory(rows);
    expect((await getTeamCronJobs(teamId)).jobs).toEqual(rows.slice(0, 3));
  });

  it("does not replay deleted jobs or an old empty snapshot on subsequent requests", async () => {
    expect((await getTeamCronJobs(teamId)).jobs).toHaveLength(5);
    inventory([]);
    expect((await getTeamCronJobs(teamId)).jobs).toEqual([]);
    inventory(jobs);
    expect((await getTeamCronJobs(teamId)).jobs).toHaveLength(5);
  });

  it("keeps unrelated team provenance separate", async () => {
    vi.mocked(fs.readFile).mockImplementation(async (file) => JSON.stringify(String(file).includes("workspace-other/")
      ? { entries: { other: { installedCronId: "other-job" } } } : provenance));
    inventory([...jobs, { id: "other-job" }]);
    const [vrm, other] = await Promise.all([getTeamCronJobs(teamId), getTeamCronJobs("other")]);
    expect(vrm.jobs).toEqual(jobs);
    expect(other.jobs).toEqual([{ id: "other-job" }]);
  });

  it("does not turn a failed scheduler read into a successful stale/empty response", async () => {
    vi.mocked(runOpenClaw).mockResolvedValue({ ok: false, exitCode: 1, stderr: "scheduler unavailable", stdout: "" });
    const response = await GET(new Request("http://localhost/api/cron/jobs?teamId=" + teamId));
    expect(response.status).toBe(500);
    expect((await response.json()).ok).toBe(false);
    expect(fs.writeFile).not.toHaveBeenCalled();
    inventory(jobs);
    expect((await getTeamCronJobs(teamId)).jobs).toHaveLength(5);
  });

  it.each([{}, { entries: [] }, { entries: { bad: null } }, { entries: { bad: { installedCronId: 17 } } }])("rejects malformed provenance %j", async (bad) => {
    provenance = bad;
    await expect(getTeamCronJobs(teamId)).rejects.toThrow();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it("distinguishes absent provenance from unreadable provenance", async () => {
    vi.mocked(fs.readFile).mockRejectedValue(Object.assign(new Error("missing"), { code: "ENOENT" }));
    expect((await getTeamCronJobs(teamId)).jobs).toEqual([]);
    vi.mocked(fs.readFile).mockRejectedValue(Object.assign(new Error("denied"), { code: "EACCES" }));
    await expect(getTeamCronJobs(teamId)).rejects.toThrow("denied");
  });

  it("excludes orphaned records and coalesces concurrent same-team refreshes", async () => {
    provenance = { entries: { valid: { installedCronId: ids[0] }, orphan: { installedCronId: ids[1], orphaned: true } } };
    const [a, b] = await Promise.all([getTeamCronJobs(teamId), getTeamCronJobs(teamId)]);
    expect(a).toEqual(b);
    expect(a.jobs).toEqual([jobs[0]]);
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
  });

  it("global API reads current jobs rather than aggregating old team cache rows", async () => {
    snapshot = { version: 1, teamId, jobs: [{ id: "deleted" }] };
    const response = await GET(new Request("http://localhost/api/cron/jobs"));
    expect((await response.json()).jobs).toEqual(jobs);
  });

  it("returns live jobs even when snapshot persistence is unavailable", async () => {
    vi.mocked(fs.writeFile).mockRejectedValue(new Error("read-only"));
    expect((await getTeamCronJobs(teamId)).jobs).toEqual(jobs);
  });
});
