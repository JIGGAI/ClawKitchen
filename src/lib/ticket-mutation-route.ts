import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { mutateTicket, TicketMutationError, type TicketMutation } from "@/lib/ticket-mutations";

export type TicketHttpOperation = "assign" | "move" | "comment";
const stages = ["backlog", "in-progress", "testing", "done"];
const actionabilities = ["active", "blocked", "waiting", "date-gated"];
function value(body: Record<string, unknown>, key: string) {
  return typeof body[key] === "string" ? body[key].trim() : "";
}

/** Both legacy and team-scoped endpoints use the same authority and validation. */
export async function ticketMutationRoute(req: Request, operation: TicketHttpOperation, scopedTeamId?: string) {
  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid JSON body");
    body = parsed;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }
  const teamId = scopedTeamId ?? value(body, "teamId");
  const ticket = value(body, "ticket");
  const invalid = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });
  if (!teamId) return invalid("Missing teamId");
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(teamId)) return invalid("Invalid teamId");
  if (!ticket) return invalid("Missing ticket");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(ticket)) return invalid("Invalid ticket");
  let mutation: TicketMutation;
  if (operation === "assign") {
    const owner = value(body, "assignee");
    if (typeof body.assignee !== "string" || (owner && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(owner))) return invalid("Missing or invalid assignee");
    mutation = { operation: "assign", ticket, owner };
  } else if (operation === "move") {
    const to = value(body, "to");
    if (!stages.includes(to)) return invalid("Invalid destination stage");
    const owner = value(body, "owner");
    const actionability = value(body, "actionability");
    if (body.owner !== undefined && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(owner)) return invalid("Invalid owner");
    if (body.actionability !== undefined && !actionabilities.includes(actionability)) return invalid("Invalid actionability");
    mutation = { operation: "move", ticket, to, ...(owner ? { owner } : {}), ...(actionability ? { actionability } : {}) };
  } else {
    const comment = value(body, "comment");
    const author = value(body, "author") || "unknown";
    if (!comment) return invalid("Comment cannot be empty.");
    if (comment.length > 10_000) return invalid("Comment is too long.");
    if (author.length > 200 || /[\r\n]/.test(author)) return invalid("Invalid author");
    mutation = { operation: "comment", ticket, comment, author };
  }
  try {
    const result = await mutateTicket(teamId, mutation);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ ok: false, error: errorMessage(error) }, {
      status: error instanceof TicketMutationError ? error.status : 500,
    });
  }
}
