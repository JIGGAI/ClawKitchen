import { beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("@/lib/paths", () => ({ getWorkspaceDir: vi.fn(async () => "/fixture/personal"), teamDirFromBaseWorkspace: (root: string, team: string) => team === "main" ? root : "/fixture/workspace-" + team }));
vi.mock("@/lib/tickets", () => ({ getTicketByIdOrNumber: vi.fn() }));
import { runOpenClaw } from "@/lib/openclaw";
import { getTicketByIdOrNumber } from "@/lib/tickets";
import { mutateTicket, readTicketFile, TICKET_CONTRACT } from "../ticket-mutations";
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
it("QA rejects a move receipt for the wrong destination lane", async () => {
  await expect(mutateTicket("main", {operation:"move",ticket:"1",to:"in-progress",owner:"dev-2"})).rejects.toThrow();
  expect(runOpenClaw).toHaveBeenCalledTimes(3);
});
it("QA does not replay a mutation after a lost success receipt", async () => {
  let effects=0;
  vi.mocked(runOpenClaw).mockImplementation(async(args)=>{const op=JSON.parse(args[7]).operation; if(op==="comment"){effects++;return {ok:true,exitCode:0,stderr:"",stdout:"truncated"};} return response(op);});
  await expect(mutateTicket("main",{operation:"comment",ticket:"1",author:"QA",comment:"One time"})).rejects.toMatchObject({status:502});
  expect(effects).toBe(1); expect(runOpenClaw).toHaveBeenCalledTimes(3);
});
it("QA rechecks capabilities after a prior successful call",async()=>{
  await readTicketFile("main",name);
  vi.mocked(runOpenClaw).mockResolvedValue(response("capabilities",{optimisticRevision:false}));
  await expect(readTicketFile("main",name)).rejects.toMatchObject({status:503});
  expect(runOpenClaw).toHaveBeenCalledTimes(3);
});
