import path from "node:path";
import { createHash } from "node:crypto";
import { runOpenClaw } from "@/lib/openclaw";
import { getWorkspaceDir, teamDirFromBaseWorkspace } from "@/lib/paths";
import { getTicketByIdOrNumber } from "@/lib/tickets";

export const TICKET_CONTRACT = "ticket-mutation-v1";
export class TicketMutationError extends Error {
  constructor(message: string, public readonly status = 409) { super(message); }
}
export type TicketMutation =
  | { operation: "assign"; ticket: string; owner: string }
  | { operation: "move"; ticket: string; to: string; owner?: string; actionability?: string }
  | { operation: "comment"; ticket: string; comment: string; author: string };
export type TicketReceipt = {
  ok: true; contract: string; operation: string; teamId: string;
  path: string; revision: string; content: string;
};
const canonical = /^work\/(backlog|in-progress|testing|done)\/\d{4,}-[a-zA-Z0-9][a-zA-Z0-9._-]*\.md$/;
export function isTicketLanePath(name: string) {
  return /^work\/(backlog|in-progress|testing|done)(\/|$)/.test(name);
}
function assertPath(name: string) {
  if (!canonical.test(name) || name.includes("..")) throw new TicketMutationError("Canonical ticket path required", 400);
}
async function call(teamId: string, request: Record<string, unknown>) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(teamId)) throw new TicketMutationError("Invalid teamId", 400);
  const json = JSON.stringify(request);
  if (Buffer.byteLength(json, "utf8") > 65536) throw new TicketMutationError("Ticket service request exceeds 64 KiB", 413);
  // This command/contract pair is absent on old Recipes: never fall back to local writes.
  const result = await runOpenClaw(["recipes", "ticket-service", "--team-id", teamId,
    "--contract", TICKET_CONTRACT, "--request-json", json]);
  if (!result.ok) throw new TicketMutationError(result.stderr || result.stdout || "Ticket service unavailable", 409);
  let receipt: Record<string, unknown>;
  try { receipt = JSON.parse(result.stdout); } catch {
    throw new TicketMutationError("Invalid ticket service receipt; reload before retrying", 502);
  }
  if (!receipt || receipt.ok !== true || receipt.contract !== TICKET_CONTRACT ||
      receipt.operation !== request.operation || receipt.teamId !== teamId) {
    throw new TicketMutationError("Incompatible ticket service receipt; reload before retrying", 502);
  }
  return receipt;
}
async function requireCapabilities(teamId: string, operation: string) {
  const caps = await call(teamId, { operation: "capabilities" });
  if (!Array.isArray(caps.operations) || !caps.operations.includes(operation) || !caps.operations.includes("read") ||
      caps.assignmentPreservesLane !== true || caps.optimisticRevision !== true || caps.guardedDone !== true) {
    throw new TicketMutationError("Guarded ticket service capability unavailable; update Recipes and team helpers", 503);
  }
}
async function transact(teamId: string, request: Record<string, unknown>): Promise<TicketReceipt> {
  const receipt = await call(teamId, request);
  if (typeof receipt.path !== "string" || !canonical.test(receipt.path) ||
      typeof receipt.content !== "string" || typeof receipt.revision !== "string" || !/^[a-f0-9]{64}$/.test(receipt.revision) ||
      createHash("sha256").update(receipt.content).digest("hex") !== receipt.revision) {
    throw new TicketMutationError("Invalid ticket service content receipt; reload before retrying", 502);
  }
  // Bind success to the requested destination, not just the canonical basename.
  const source = String(request.path);
  const expectedPath = request.operation === "move" ? `work/${request.to}/${path.posix.basename(source)}` : source;
  const statuses = receipt.content.split("\n").filter(line => line.slice(0, 7).toLowerCase() === "status:");
  const status = statuses.length === 1 ? statuses[0].slice(7).trim() : undefined;
  if (receipt.path !== expectedPath || (request.operation === "move" && status !== request.to)) {
    throw new TicketMutationError("Ticket service returned a different ticket", 502);
  }
  return receipt as TicketReceipt;
}
export async function readTicketFile(teamId: string, name: string) {
  assertPath(name);
  await requireCapabilities(teamId, "read");
  return transact(teamId, { operation: "read", path: name });
}
export async function writeTicketFile(teamId: string, name: string, content: string, expectedRevision: unknown) {
  assertPath(name);
  if (expectedRevision !== null && (typeof expectedRevision !== "string" || !/^[a-f0-9]{64}$/.test(expectedRevision))) {
    throw new TicketMutationError("Load the ticket revision before saving; use explicit null only to create a new backlog ticket", 428);
  }
  const operation = expectedRevision === null ? "create" : "replace";
  await requireCapabilities(teamId, operation);
  return transact(teamId, { operation, path: name, content, expectedRevision });
}
export async function mutateTicket(teamId: string, mutation: TicketMutation) {
  await requireCapabilities(teamId, mutation.operation);
  const teamDir = teamDirFromBaseWorkspace(await getWorkspaceDir(), teamId);
  // Local discovery is read-only. Service revalidates canonical identity under its lock.
  const ticket = await getTicketByIdOrNumber(mutation.ticket, teamDir);
  if (!ticket) throw new TicketMutationError("Ticket not found", 404);
  const name = path.relative(teamDir, ticket.file).split(path.sep).join("/");
  assertPath(name);
  const current = await transact(teamId, { operation: "read", path: name });
  const request: Record<string, unknown> = { ...mutation, path: name, expectedRevision: current.revision };
  delete request.ticket;
  if (mutation.operation === "comment") {
    request.comment = mutation.author + ": " + mutation.comment;
    delete request.author;
  }
  return transact(teamId, request);
}
