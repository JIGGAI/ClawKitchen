import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/ticket-mutations", async (original) => ({ ...await original<typeof import("@/lib/ticket-mutations")>(), mutateTicket: vi.fn() }));
import { mutateTicket, TicketMutationError } from "@/lib/ticket-mutations";
import { POST as legacyMove } from "../tickets/move/route";
import { POST as legacyAssign } from "../tickets/assign/route";
import { POST as teamMove } from "../teams/[teamId]/tickets/move/route";
import { POST as teamAssign } from "../teams/[teamId]/tickets/assign/route";
import { POST as comment } from "../teams/[teamId]/tickets/comment/route";
const req = (body: unknown) => new Request("https://test", { method: "POST", body: JSON.stringify(body) });
const ctx = { params: Promise.resolve({ teamId: "main" }) };
beforeEach(() => { vi.mocked(mutateTicket).mockReset(); vi.mocked(mutateTicket).mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof mutateTicket>>); });
describe("shared ticket routes", () => {
  it("keeps legacy and scoped assignment identical, without lane coupling", async () => {
    for (const ticket of ["1", "2"]) expect((await legacyAssign(req({ teamId: "main", ticket, assignee: "dev-2" }))).status).toBe(200);
    expect((await teamAssign(req({ ticket: "3", assignee: "lead", teamId: "ignored" }), ctx)).status).toBe(200);
    expect(mutateTicket).toHaveBeenNthCalledWith(3, "main", { operation: "assign", ticket: "3", owner: "lead" });
  });
  it("permits explicit backlog unassignment", async () => {
    expect((await teamAssign(req({ ticket: "1", assignee: "" }), ctx)).status).toBe(200);
    expect(mutateTicket).toHaveBeenCalledWith("main", { operation: "assign", ticket: "1", owner: "" });
  });
  it("forwards explicit QA and actionability fields", async () => {
    const body = { ticket: "1", to: "testing", owner: "test", actionability: "waiting" };
    expect((await teamMove(req(body), ctx)).status).toBe(200);
    expect(mutateTicket).toHaveBeenCalledWith("main", { operation: "move", ...body });
  });
  it("propagates WIP, evidence and Done gate rejection without local fallback", async () => {
    vi.mocked(mutateTicket).mockRejectedValue(new TicketMutationError("Done transitions are synchronizer-owned"));
    const response = await legacyMove(req({ teamId: "main", ticket: "1", to: "done" }));
    expect(response.status).toBe(409); expect((await response.json()).error).toContain("synchronizer-owned");
  });
  it("uses additive comment operation", async () => {
    expect((await comment(req({ ticket: "1", comment: "QA notes", author: "test" }), ctx)).status).toBe(200);
    expect(mutateTicket).toHaveBeenCalledWith("main", { operation: "comment", ticket: "1", comment: "QA notes", author: "test" });
  });
  it.each([
    [{ ticket: "1", to: "done" }, "Missing teamId"],
    [{ teamId: "main" }, "Missing ticket"],
    [{ teamId: "../outside", ticket: "1" }, "Invalid teamId"],
    [{ teamId: "main", ticket: "../1", to: "testing" }, "Invalid ticket"],
    [{ teamId: "main", ticket: "1", to: "invalid" }, "Invalid destination stage"],
    [{ teamId: "main", ticket: "1", to: "testing", actionability: "ignore" }, "Invalid actionability"],
  ])("rejects malformed move %j", async (body, error) => {
    const result = await legacyMove(req(body)); expect(result.status).toBe(400); expect((await result.json()).error).toBe(error);
    expect(mutateTicket).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON and author newline", async () => {
    expect((await legacyMove(new Request("https://test", { method: "POST", body: "{" }))).status).toBe(400);
    expect((await comment(req({ ticket: "1", comment: "note", author: "A\nB" }), ctx)).status).toBe(400);
    expect(mutateTicket).not.toHaveBeenCalled();
  });
});
