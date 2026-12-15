// @vitest-environment node

import { describe, expect, it, vi, beforeEach } from "vitest";

const runOpenClawMock = vi.fn<typeof import("@/lib/openclaw").runOpenClaw>(async (_args) => {
  throw new Error("runOpenClaw mock not configured");
});

vi.mock("@/lib/openclaw", () => ({
  runOpenClaw: runOpenClawMock,
}));

const readWorkflowMock = vi.fn<typeof import("@/lib/workflows/storage").readWorkflow>(async (_teamId, _workflowId) => {
  throw new Error("readWorkflow mock not configured");
});

vi.mock("@/lib/workflows/storage", () => ({
  readWorkflow: readWorkflowMock,
}));

describe("/api/teams/workflow-runs POST", () => {
  beforeEach(() => {
    runOpenClawMock.mockReset();
    readWorkflowMock.mockReset();
  });

  it("returns the canonical CLI enqueue runId + canonical run.json path", async () => {
    readWorkflowMock.mockResolvedValue({
      ok: true,
      path: "/mock/tool-exec-demo.workflow.json",
      workflow: {
        schema: "clawkitchen.workflow.v1",
        edges: [],
        id: "tool-exec-demo",
        name: "Tool Exec Demo",
        nodes: [
          { id: "start", type: "start" },
          { id: "n1", type: "tool", config: { agentId: "dev-agent" } },
          { id: "end", type: "end" },
        ],
      },
    });

    runOpenClawMock.mockImplementation(async (args: string[]) => {
      const cmd = args.join(" ");
      if (cmd.startsWith("recipes workflows run")) {
        return {
          ok: true,
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, runId: "2026-03-09t14-46-37-557z-27027444" }),
          stderr: "",
        };
      }
      return { ok: true, exitCode: 0, stdout: "", stderr: "" };
    });

    const { POST } = await import("./route");

    const res = await POST(
      new Request("http://localhost/api/teams/workflow-runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ teamId: "development-team", workflowId: "tool-exec-demo", mode: "enqueue" }),
      })
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; runId: string; path: string };
    expect(json.ok).toBe(true);
    expect(json.runId).toBe("2026-03-09t14-46-37-557z-27027444");
    expect(json.path).toBe("shared-context/workflow-runs/2026-03-09t14-46-37-557z-27027444/run.json");
  });

  it("returns the canonical CLI runId + canonical run.json path for run_now", async () => {
    readWorkflowMock.mockResolvedValue({
      ok: true,
      path: "/mock/tool-exec-demo.workflow.json",
      workflow: {
        schema: "clawkitchen.workflow.v1",
        edges: [],
        id: "tool-exec-demo",
        name: "Tool Exec Demo",
        nodes: [
          { id: "start", type: "start" },
          { id: "n1", type: "tool", config: { agentId: "dev-agent" } },
          { id: "end", type: "end" },
        ],
      },
    });

    runOpenClawMock.mockImplementation(async (args: string[]) => {
      const cmd = args.join(" ");
      if (cmd.startsWith("recipes workflows run")) {
        return {
          ok: true,
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, runId: "2026-03-10t02-15-00-000z-abc12345" }),
          stderr: "",
        };
      }
      if (cmd.startsWith("agents list")) {
        return {
          ok: true,
          exitCode: 0,
          stdout: JSON.stringify([{ id: "dev-agent" }]),
          stderr: "",
        };
      }
      if (cmd.startsWith("recipes workflows runner-once")) {
        return { ok: true, exitCode: 0, stdout: "", stderr: "" };
      }
      if (cmd.startsWith("recipes workflows worker-tick")) {
        return { ok: true, exitCode: 0, stdout: "", stderr: "" };
      }
      return { ok: true, exitCode: 0, stdout: "", stderr: "" };
    });

    const { POST } = await import("./route");
    const routeMod = await import("@/lib/workflows/runs-storage");
    const readWorkflowRunSpy = vi.spyOn(routeMod, "readWorkflowRun").mockResolvedValue({
      ok: true,
      run: { schema: "clawkitchen.workflow-run.v1", id: "2026-03-10t02-15-00-000z-abc12345", workflowId: "tool-exec-demo", startedAt: "2026-03-10T02:15:00Z", status: "running", nodes: [] },
      path: "shared-context/workflow-runs/2026-03-10t02-15-00-000z-abc12345/run.json",
    });

    const res = await POST(
      new Request("http://localhost/api/teams/workflow-runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ teamId: "development-team", workflowId: "tool-exec-demo", mode: "run_now" }),
      })
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; runId: string; path: string };
    expect(json.ok).toBe(true);
    expect(json.runId).toBe("2026-03-10t02-15-00-000z-abc12345");
    expect(json.path).toBe("shared-context/workflow-runs/2026-03-10t02-15-00-000z-abc12345/run.json");

    readWorkflowRunSpy.mockRestore();
  });
});
