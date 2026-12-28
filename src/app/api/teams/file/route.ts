import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { assertReadableWorkspaceFile, assertGenericWorkspaceFile, WorkspacePathError } from "@/lib/workspace-file-safety";
import { assertSafeRelativeFileName } from "@/lib/paths";
import { isTicketLanePath, readTicketFile, writeTicketFile, TicketMutationError } from "@/lib/ticket-mutations";
import { HIDDEN_ENTRY_NAMES } from "@/lib/workspace-tree";
import { getTeamContextFromBody, withTeamContextFromQuery } from "@/lib/api-route-helpers";

// The Files tab never lists .git, node_modules or .secrets (see
// lib/workspace-tree.ts); the editor must not read or write into them either.
function touchesHiddenEntry(rel: string): boolean {
  return rel.split("/").some((part) => HIDDEN_ENTRY_NAMES.has(part));
}

export async function GET(req: Request) {
  return withTeamContextFromQuery(req, async ({ teamId, teamDir }) => {
    const { searchParams } = new URL(req.url);
    const name = String(searchParams.get("name") ?? "").trim();
    if (!name) return NextResponse.json({ ok: false, error: "name is required" }, { status: 400 });

    const safe = path.posix.normalize(assertSafeRelativeFileName(name));
    if (touchesHiddenEntry(safe)) {
      return NextResponse.json({ ok: false, error: "Invalid file name" }, { status: 400 });
    }
    const filePath = path.join(teamDir, safe);

    try {
      if (isTicketLanePath(safe)) {
        const receipt = await readTicketFile(teamId, safe);
        return NextResponse.json({ ...receipt, name: receipt.path, filePath });
      }
      await assertReadableWorkspaceFile(teamDir, filePath);
      const content = await fs.readFile(filePath, "utf8");
      return NextResponse.json({ ok: true, teamId, name: safe, filePath, content });
    } catch (e: unknown) {
      return NextResponse.json(
        { ok: false, error: errorMessage(e) },
        { status: e instanceof TicketMutationError ? e.status : 404 }
      );
    }
  });
}

export async function PUT(req: Request) {
  const body = (await req.json()) as { teamId?: string; name?: string; content?: string; expectedRevision?: string | null };
  const ctx = await getTeamContextFromBody(body);
  if (ctx instanceof NextResponse) return ctx;
  const { teamId, teamDir } = ctx;

  const name = String(body.name ?? "").trim();
  const content = typeof body.content === "string" ? body.content : null;
  if (!name) return NextResponse.json({ ok: false, error: "name is required" }, { status: 400 });
  if (content === null) return NextResponse.json({ ok: false, error: "content is required" }, { status: 400 });

  const safe = path.posix.normalize(assertSafeRelativeFileName(name));
  if (touchesHiddenEntry(safe)) {
    return NextResponse.json({ ok: false, error: "Invalid file name" }, { status: 400 });
  }
  const filePath = path.join(teamDir, safe);

  if (isTicketLanePath(safe)) {
    try {
      const receipt = await writeTicketFile(teamId, safe, content, body.expectedRevision);
      return NextResponse.json({ ...receipt, name: receipt.path, filePath });
    } catch (error) {
      return NextResponse.json({ ok: false, error: errorMessage(error) }, {
        status: error instanceof TicketMutationError ? error.status : 500,
      });
    }
  }

  try {
    await assertGenericWorkspaceFile(teamDir, filePath);
  } catch (error) {
    return NextResponse.json({ ok: false, error: errorMessage(error) }, { status: error instanceof WorkspacePathError ? error.status : 500 });
  }
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
  return NextResponse.json({ ok: true, teamId, name: safe, filePath });
}
