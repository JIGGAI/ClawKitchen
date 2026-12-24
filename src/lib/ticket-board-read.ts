import fs from "node:fs/promises";
import path from "node:path";
import { getWorkspaceDir, teamDirFromBaseWorkspace } from "@/lib/paths";
import { assertUnlinkedPath, assertWorkspaceRoot } from "@/lib/workspace-file-safety";

const journalName = "shared-context/.ticket-transition-journal.json";
export const BOARD_BUSY = "Ticket board changed or has an unfinished transition; reload after shared-service recovery";
async function journalExists(root: string) {
  try { await fs.lstat(path.join(root, journalName)); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
export async function assertNoPendingTicketJournal(root: string) {
  if (await journalExists(root)) throw new Error(BOARD_BUSY);
}

/** Delegate recovery to Recipes; never implement the journal or acquire its lock here. */
export async function prepareTicketBoardRead(root: string) {
  await assertWorkspaceRoot(root);
  if (!(await journalExists(root))) return;
  await assertUnlinkedPath(path.join(root, journalName));
  const journal = JSON.parse(await fs.readFile(path.join(root, journalName), "utf8"));
  if (journal?.contract !== "ticket-transition-journal-v1" || typeof journal.source !== "string" ||
      !/^work\/(backlog|in-progress|testing|done)\/\d{4,}-[a-zA-Z0-9][a-zA-Z0-9._-]*\.md$/.test(journal.source)) {
    throw new Error(BOARD_BUSY);
  }
  const base = path.resolve(await getWorkspaceDir());
  const teamId = path.resolve(root) === base ? "main" : path.basename(root).replace(/^workspace-/, "");
  if (teamDirFromBaseWorkspace(base, teamId) !== path.resolve(root)) throw new Error(BOARD_BUSY);
  const { readTicketFile } = await import("@/lib/ticket-mutations");
  // read reconciles under the same supported board flock before validating its path.
  await readTicketFile(teamId, journal.source);
  await assertNoPendingTicketJournal(root);
}
export function ticketVersion(stat: Awaited<ReturnType<typeof fs.stat>>) {
  return [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
}
export async function readStableTicket(file: string) {
  await assertUnlinkedPath(file);
  const before = await fs.stat(file);
  const markdown = await fs.readFile(file, "utf8");
  const stat = await fs.stat(file);
  if (ticketVersion(before) !== ticketVersion(stat)) throw new Error(BOARD_BUSY);
  return { markdown, stat };
}
export async function readTicketLane(dir: string): Promise<string[]> {
  await assertUnlinkedPath(dir);
  try { return (await fs.readdir(dir)).filter(name => name.endsWith(".md")).sort(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
