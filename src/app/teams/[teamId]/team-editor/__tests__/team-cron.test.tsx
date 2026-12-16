import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTeamCronTab } from "../team-editor-data";
import { TeamCronTab } from "../TeamCronTab";

afterEach(() => vi.unstubAllGlobals());
function setters() { return { setCronJobs: vi.fn(), setCronLoading: vi.fn(), setCronError: vi.fn() }; }

describe("team cron tab", () => {
  it.each([new Response("offline", { status: 503 }), new Response("invalid"), new Response('{"ok":true}'), new Response('{"ok":false,"error":"unavailable"}')])("does not silently render fetch failures as empty", async (response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    const state = setters();
    await loadTeamCronTab("vrm-development-team", state);
    expect(state.setCronError).toHaveBeenLastCalledWith(expect.any(String));
    expect(state.setCronError.mock.lastCall?.[0]).not.toBe("");
    expect(state.setCronJobs).not.toHaveBeenCalled();
    expect(state.setCronLoading).toHaveBeenLastCalledWith(false);
  });
  it("catches network rejection and recovers on retry, including genuine empty success", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(new Response('{"ok":true,"jobs":[]}'));
    vi.stubGlobal("fetch", fetch);
    const state = setters();
    await loadTeamCronTab("vrm-development-team", state);
    expect(state.setCronError).toHaveBeenLastCalledWith("offline");
    await loadTeamCronTab("vrm-development-team", state);
    expect(state.setCronError).toHaveBeenLastCalledWith("");
    expect(state.setCronJobs).toHaveBeenLastCalledWith([]);
    expect(fetch).toHaveBeenLastCalledWith("/api/cron/jobs?teamId=vrm-development-team", { cache: "no-store" });
  });
  it("renders unavailable + retry instead of no jobs and preserves disabled-job visibility", () => {
    const props = { cronJobs: [], cronLoading: false, cronError: "offline", saving: false, onRetry: vi.fn(), onCronAction: vi.fn() };
    const error = renderToStaticMarkup(<TeamCronTab {...props} />);
    expect(error).toContain("Cron jobs unavailable");
    expect(error).toContain("Retry");
    expect(error).not.toContain("No cron jobs detected");
    const empty = renderToStaticMarkup(<TeamCronTab {...props} cronError="" />);
    expect(empty).toContain("No cron jobs detected");
    const jobs = renderToStaticMarkup(<TeamCronTab {...props} cronError="" cronJobs={[{ id: "disabled", name: "Disabled job", enabled: false }]} />);
    expect(jobs).toContain("Disabled job");
    expect(jobs).toContain("Enabled: false");
  });
});
