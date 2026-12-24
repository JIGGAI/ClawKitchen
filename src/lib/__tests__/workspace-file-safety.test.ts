import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/paths", async original => ({ ...await original<typeof import("@/lib/paths")>(), readOpenClawConfig: vi.fn() }));
vi.mock("@/lib/openclaw-cache", () => ({ cachedRunOpenClaw: vi.fn() }));
import { readOpenClawConfig, teamDirFromBaseWorkspace } from "@/lib/paths";
import { cachedRunOpenClaw } from "@/lib/openclaw-cache";
import { readStableTicket, readTicketLane, prepareTicketBoardRead } from "../ticket-board-read";
import { PUT as agentPut } from "@/app/api/agents/file/route";
import { POST as memoryPost } from "@/app/api/teams/memory/route";
let base: string, root: string, file: string;
const initial = "# Task\nOwner: dev\nStatus: backlog\n";
const request = (body: unknown) => new Request("https://test/api/teams/memory?teamId=main", { method: "POST", body: JSON.stringify(body) });
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "kitchen-writer-safety-"));
  root = path.join(base, "personal"); file = path.join(root, "work/backlog/0001-task.md");
  await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, initial);
  vi.mocked(readOpenClawConfig).mockResolvedValue({ agents: { defaults: { workspace: root } } });
  vi.mocked(cachedRunOpenClaw).mockResolvedValue({ ok: true, exitCode: 0, stderr: "", stdout: JSON.stringify([{ id: "main", workspace: root }]) });
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(base, { recursive: true, force: true }); });
it("does not turn I/O failures or incomplete journal into an empty successful board", async () => {
  vi.spyOn(fs, "readdir").mockRejectedValue(Object.assign(new Error("denied"), { code: "EACCES" }));
  await expect(readTicketLane(path.dirname(file))).rejects.toThrow("denied");
  await fs.mkdir(path.join(root, "shared-context"), { recursive: true });
  await fs.writeFile(path.join(root, "shared-context/.ticket-transition-journal.json"), "{}");
  await expect(prepareTicketBoardRead(root)).rejects.toThrow("unfinished transition");
});
it("detects a ticket changed during the content read", async () => {
  const original = fs.readFile.bind(fs);
  vi.spyOn(fs, "readFile").mockImplementationOnce(async (...args) => {
    const result = await original(...args);
    await fs.writeFile(file, initial + "changed during snapshot\n");
    return result;
  });
  await expect(readStableTicket(file)).rejects.toThrow("Ticket board changed");
});
it("preserves normal non-ticket agent and memory edits", async () => {
  expect((await agentPut(request({ agentId: "main", name: "notes.md", content: "normal note" }))).status).toBe(200);
  expect((await memoryPost(request({ op: "save-md", file: "normal.md", content: "normal memory" }))).status).toBe(200);
});
it.each(["", "UPPER", "has space", "team_name", "x".repeat(65)])("rejects invalid team identifier %s before path resolution", teamId => {
  expect(() => teamDirFromBaseWorkspace(root, teamId)).toThrow("Invalid teamId");
});

it("keeps a blank queued owner unassigned rather than consuming the next metadata line", async () => {
  const { listTickets } = await import("../tickets");
  await fs.writeFile(file, "# Task\nOwner: \nStatus: backlog\n");
  expect((await listTickets(root))[0].owner).toBeNull();
});
