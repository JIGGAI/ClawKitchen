import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("@/lib/paths", () => ({ getWorkspaceDir: vi.fn(async () => "/fixture/personal"), teamDirFromBaseWorkspace: (root: string, team: string) => team === "main" ? root : "/fixture/workspace-" + team }));
vi.mock("@/lib/tickets", () => ({ getTicketByIdOrNumber: vi.fn() }));
import { runOpenClaw } from "@/lib/openclaw";
import { getTicketByIdOrNumber } from "@/lib/tickets";
import { mutateTicket, readTicketFile, writeTicketFile, TICKET_CONTRACT } from "../ticket-mutations";
const name = "work/testing/0001-task.md";
const content = "# Task\nOwner: test\nStatus: testing\nImplementation Owner: dev-2\n";
const revision = createHash("sha256").update(content).digest("hex");
const caps = { operations: ["read", "assign", "move", "comment", "replace", "create"], assignmentPreservesLane: true, optimisticRevision: true, guardedDone: true };
function response(operation: string, extra = {}) {
  return { ok: true, exitCode: 0, stderr: "", stdout: JSON.stringify({ ok: true, contract: TICKET_CONTRACT, operation, teamId: "main", ...(operation === "capabilities" ? caps : { path: name, content, revision }), ...extra }) };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getTicketByIdOrNumber).mockResolvedValue({ file: "/fixture/personal/" + name } as Awaited<ReturnType<typeof getTicketByIdOrNumber>>);
  vi.mocked(runOpenClaw).mockImplementation(async (args) => response(JSON.parse(args[7]).operation));
});
describe("versioned ticket adapter", () => {
  it("preserves testing/Lead and sends no inferred lane or Implementation Owner", async () => {
    await mutateTicket("main", { operation: "assign", ticket: "1", owner: "lead" });
    expect(getTicketByIdOrNumber).toHaveBeenCalledWith("1", "/fixture/personal");
    const args = vi.mocked(runOpenClaw).mock.calls[2][0];
    expect(args.slice(0, 7)).toEqual(["recipes", "ticket-service", "--team-id", "main", "--contract", TICKET_CONTRACT, "--request-json"]);
    expect(JSON.parse(args[7])).toEqual({ operation: "assign", owner: "lead", path: name, expectedRevision: revision });
  });
  it("passes explicit reactivation fields without forcing active on blocked work", async () => {
    const moved = content.replace("Status: testing", "Status: in-progress");
    vi.mocked(runOpenClaw).mockResolvedValueOnce(response("capabilities")).mockResolvedValueOnce(response("read"))
      .mockResolvedValueOnce(response("move", { path: "work/in-progress/0001-task.md", content: moved, revision: createHash("sha256").update(moved).digest("hex") }));
    await mutateTicket("main", { operation: "move", ticket: "1", to: "in-progress", owner: "dev-2", actionability: "blocked" });
    expect(JSON.parse(vi.mocked(runOpenClaw).mock.calls[2][0][7])).toMatchObject({ to: "in-progress", owner: "dev-2", actionability: "blocked", expectedRevision: revision });
  });
  it("sends additive comment, not a stale whole-file rewrite", async () => {
    await mutateTicket("main", { operation: "comment", ticket: "1", author: "QA", comment: "PASS\nDetails" });
    expect(JSON.parse(vi.mocked(runOpenClaw).mock.calls[2][0][7])).toEqual({ operation: "comment", path: name, expectedRevision: revision, comment: "QA: PASS\nDetails" });
  });
  it.each([{ contract: "old" }, { assignmentPreservesLane: false }, { guardedDone: false }, { optimisticRevision: false }, { operations: ["read"] }])("fails closed on incompatible capability %j", async (extra) => {
    vi.mocked(runOpenClaw).mockResolvedValue(response("capabilities", extra));
    await expect(mutateTicket("main", { operation: "assign", ticket: "1", owner: "dev" })).rejects.toThrow();
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
  });
  it("does not retry or fall back when mutation conflicts", async () => {
    vi.mocked(runOpenClaw).mockResolvedValueOnce(response("capabilities")).mockResolvedValueOnce(response("read"))
      .mockResolvedValueOnce({ ok: false, exitCode: 1, stdout: "", stderr: "CONFLICT: ticket revision changed" });
    await expect(mutateTicket("main", { operation: "assign", ticket: "1", owner: "lead" })).rejects.toThrow("CONFLICT");
    expect(runOpenClaw).toHaveBeenCalledTimes(3);
  });
  it.each([{ operation: "assign" }, { path: "work/testing/0002-other.md" }, { revision: "0".repeat(64) }, { ok: false }])("rejects malformed read receipts %j", async (extra) => {
    vi.mocked(runOpenClaw).mockResolvedValueOnce(response("capabilities")).mockResolvedValueOnce(response("read", extra));
    await expect(readTicketFile("main", name)).rejects.toThrow();
  });
  it("requires an explicit file revision, including null for creation", async () => {
    await expect(writeTicketFile("main", name, content, undefined)).rejects.toMatchObject({ status: 428 });
    expect(runOpenClaw).not.toHaveBeenCalled();
    await writeTicketFile("main", name, content, revision);
    expect(JSON.parse(vi.mocked(runOpenClaw).mock.calls[1][0][7])).toEqual({ operation: "replace", path: name, content, expectedRevision: revision });
  });
  it("rejects invalid paths and oversize payloads before mutation", async () => {
    await expect(readTicketFile("main", "work/backlog/../secret.md")).rejects.toThrow("Canonical");
    expect(runOpenClaw).not.toHaveBeenCalled();
    await expect(writeTicketFile("main", name, "x".repeat(65536), revision)).rejects.toMatchObject({ status: 413 });
    expect(runOpenClaw).toHaveBeenCalledTimes(1);
  });
});

it("rejects a move receipt whose path matches but Status contradicts the request", async () => {
  vi.mocked(runOpenClaw).mockResolvedValueOnce(response("capabilities")).mockResolvedValueOnce(response("read"))
    .mockResolvedValueOnce(response("move", { path: "work/in-progress/0001-task.md" }));
  await expect(mutateTicket("main", { operation: "move", ticket: "1", to: "in-progress" })).rejects.toMatchObject({ status: 502 });
  expect(runOpenClaw).toHaveBeenCalledTimes(3);
});

it("accepts a matching destination Status with CRLF content", async () => {
  const moved = content.replace("Status: testing", "Status: in-progress").replaceAll("\n", "\r\n");
  vi.mocked(runOpenClaw).mockResolvedValueOnce(response("capabilities")).mockResolvedValueOnce(response("read"))
    .mockResolvedValueOnce(response("move", { path: "work/in-progress/0001-task.md", content: moved, revision: createHash("sha256").update(moved).digest("hex") }));
  await expect(mutateTicket("main", { operation: "move", ticket: "1", to: "in-progress" })).resolves.toMatchObject({ path: "work/in-progress/0001-task.md" });
});
