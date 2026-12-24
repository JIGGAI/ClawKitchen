import { NextResponse } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/paths", () => ({ readOpenClawConfig: vi.fn(async () => ({ agents: { defaults: { workspace: "/fixture/personal" } } })), teamDirFromBaseWorkspace: vi.fn(() => "/fixture/personal") }));
vi.mock("@/lib/agents", () => ({ resolveAgentWorkspace: vi.fn(async () => "/fixture/personal") }));
vi.mock("@/lib/workspace-file-safety", async original => ({ ...await original<typeof import("@/lib/workspace-file-safety")>(), assertWorkspaceRoot: vi.fn() }));
import { readOpenClawConfig, teamDirFromBaseWorkspace } from "@/lib/paths";
import { assertWorkspaceRoot, WorkspacePathError } from "../workspace-file-safety";
import { getTeamContextFromBody, getAgentContextFromBody, withTeamContextFromQuery } from "../api-route-helpers";
beforeEach(() => { vi.clearAllMocks(); vi.mocked(assertWorkspaceRoot).mockReset(); });
it("validates team grammar before any configuration or path lookup", async () => {
  const result = await getTeamContextFromBody({ teamId: "INVALID" });
  expect(result).toBeInstanceOf(NextResponse); expect((result as Response).status).toBe(400);
  expect(readOpenClawConfig).not.toHaveBeenCalled(); expect(teamDirFromBaseWorkspace).not.toHaveBeenCalled();
});
it("team context refuses a root rejected by the shared guard", async () => {
  vi.mocked(assertWorkspaceRoot).mockRejectedValue(new WorkspacePathError("root contract refusal"));
  const handler = vi.fn(async () => NextResponse.json({ ok: true }));
  const result = await withTeamContextFromQuery(new Request("https://test.invalid/?teamId=main"), handler);
  expect(result.status).toBe(409); expect(await result.json()).toMatchObject({ ok: false, error: "root contract refusal" });
  expect(assertWorkspaceRoot).toHaveBeenCalledExactlyOnceWith("/fixture/personal"); expect(handler).not.toHaveBeenCalled();
});
it("agent context refuses a root rejected by the shared guard", async () => {
  vi.mocked(assertWorkspaceRoot).mockRejectedValue(new WorkspacePathError("root contract refusal"));
  const result = await getAgentContextFromBody({ agentId: "main" });
  expect(result).toBeInstanceOf(NextResponse); expect((result as Response).status).toBe(404);
  expect(await (result as Response).json()).toMatchObject({ ok: false, error: "root contract refusal" });
  expect(assertWorkspaceRoot).toHaveBeenCalledExactlyOnceWith("/fixture/personal");
});
it("retains valid main team and agent workspace resolution", async () => {
  await expect(getTeamContextFromBody({ teamId: "main" })).resolves.toEqual({ teamId: "main", teamDir: "/fixture/personal" });
  await expect(getAgentContextFromBody({ agentId: "main" })).resolves.toEqual({ agentId: "main", ws: "/fixture/personal" });
  expect(assertWorkspaceRoot).toHaveBeenCalledTimes(2);
});
