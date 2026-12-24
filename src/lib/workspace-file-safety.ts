import fs from "node:fs/promises";
import path from "node:path";

export class WorkspacePathError extends Error {
  constructor(message: string, public readonly status = 409) { super(message); }
}
export function assertSafeTeamId(teamId: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(teamId)) throw new WorkspacePathError("Invalid teamId", 400);
}

/** Check the root itself, every existing ancestor, and the leaf. No realpath aliasing. */
export async function assertUnlinkedPath(absolute: string) {
  if (!path.isAbsolute(absolute)) throw new WorkspacePathError("Workspace path must be absolute");
  const target = path.resolve(absolute);
  const chain: string[] = [];
  for (let current = target; ; current = path.dirname(current)) {
    chain.push(current);
    if (current === path.dirname(current)) break;
  }
  for (const entry of chain.reverse()) {
    try {
      const stat = await fs.lstat(entry);
      if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) {
        throw new WorkspacePathError("Linked workspace paths are not editable or authoritative");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
export function isTicketStoragePath(absolute: string) {
  return /(?:^|\/)work\/(?:backlog|in-progress|testing|done)(?:\/|$)/.test(absolute.split(path.sep).join("/"));
}
export async function assertWorkspaceRoot(root: string) {
  if (isTicketStoragePath(path.resolve(root))) throw new WorkspacePathError("A ticket lane cannot be used as a workspace root");
  await assertUnlinkedPath(root);
}

/** Generic editors may not be used as an alternate ticket mutation authority. */
export async function assertGenericWorkspaceFile(root: string, file: string) {
  await assertWorkspaceRoot(root);
  const relative = path.relative(path.resolve(root), path.resolve(file));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new WorkspacePathError("File escapes workspace", 400);
  if (isTicketStoragePath(path.resolve(file))) throw new WorkspacePathError("Canonical tickets require the team ticket service and a revision; use the ticket editor");
  await assertUnlinkedPath(path.resolve(file));
}
