import fs from "node:fs/promises";
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("node:fs/promises", () => ({ default: { mkdir: vi.fn(), writeFile: vi.fn(), appendFile: vi.fn(), readFile: vi.fn() } }));
vi.mock("@/lib/api-route-helpers", () => ({
  getAgentContextFromBody: vi.fn(async () => ({ agentId: "main", ws: "/fixture/personal" })),
  getTeamContextFromBody: vi.fn(async () => ({ teamId: "main", teamDir: "/fixture/personal" })),
  withTeamContextFromQuery: vi.fn(async (_req: Request, handler: (ctx: { teamId: string; teamDir: string }) => Promise<Response>) => handler({ teamId: "main", teamDir: "/fixture/personal" })),
}));
vi.mock("@/lib/workspace-file-safety", async original => ({ ...await original<typeof import("@/lib/workspace-file-safety")>(), assertGenericWorkspaceFile: vi.fn() }));
import { assertGenericWorkspaceFile, WorkspacePathError } from "@/lib/workspace-file-safety";
import { PUT as agentPut } from "@/app/api/agents/file/route";
import { PUT as teamPut } from "@/app/api/teams/file/route";
import { POST as memoryPost } from "@/app/api/teams/memory/route";
const root = "/fixture/personal", memory = root + "/shared-context/memory";
const request = (body: unknown) => new Request("https://test.invalid/?teamId=main", { method: "POST", body: JSON.stringify(body) });
const refused = () => new WorkspacePathError("guard contract refusal");
function noContentIO() {
  expect(fs.writeFile).not.toHaveBeenCalled(); expect(fs.appendFile).not.toHaveBeenCalled(); expect(fs.readFile).not.toHaveBeenCalled();
}
beforeEach(() => { vi.resetAllMocks(); });
it.each([["agent", agentPut], ["team", teamPut]] as const)("%s editor honors guard failure before any filesystem mutation", async (_label, put) => {
  vi.mocked(assertGenericWorkspaceFile).mockRejectedValue(refused());
  const response = await put(request({ agentId: "main", teamId: "main", name: "notes.md", content: "ordinary note" }));
  expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ ok: false, error: "guard contract refusal" });
  expect(assertGenericWorkspaceFile).toHaveBeenCalledWith(root, root + "/notes.md");
  expect(fs.mkdir).not.toHaveBeenCalled(); noContentIO();
});
it("memory honors directory refusal before creating the directory", async () => {
  vi.mocked(assertGenericWorkspaceFile).mockRejectedValue(refused());
  const response = await memoryPost(request({ op: "save-md", file: "notes.md", content: "ordinary note" }));
  expect(response.status).toBe(500); expect(await response.json()).toMatchObject({ ok: false, error: "guard contract refusal" });
  expect(assertGenericWorkspaceFile).toHaveBeenCalledWith(root, memory);
  expect(fs.mkdir).not.toHaveBeenCalled(); noContentIO();
});
it.each(["save-md", "append", "delete", "pin", "unpin"])("memory %s honors leaf refusal without content IO", async op => {
  vi.mocked(assertGenericWorkspaceFile).mockResolvedValueOnce(undefined).mockRejectedValueOnce(refused());
  const file = op === "save-md" ? "notes.md" : "notes.jsonl";
  const response = await memoryPost(request({ op, file, line: 1, ts: "2026-12-24", author: "test", type: "note", content: "ordinary note", key: { file: "notes.jsonl", line: 1 }, item: { content: "ordinary note" } }));
  expect(response.status).toBe(500); expect(await response.json()).toMatchObject({ ok: false, error: "guard contract refusal" });
  expect(vi.mocked(assertGenericWorkspaceFile).mock.calls).toEqual([[root, memory], [root, memory + "/" + (["pin", "unpin"].includes(op) ? "pinned.jsonl" : file)]]);
  expect(fs.mkdir).toHaveBeenCalledExactlyOnceWith(memory, { recursive: true }); noContentIO();
});
it.each([["agent", agentPut], ["team", teamPut]] as const)("%s editor still writes approved normal notes", async (_label, put) => {
  vi.mocked(assertGenericWorkspaceFile).mockResolvedValue(undefined);
  const response = await put(request({ agentId: "main", teamId: "main", name: "notes.md", content: "ordinary note" }));
  expect(response.status).toBe(200);
  expect(fs.writeFile).toHaveBeenCalledExactlyOnceWith(root + "/notes.md", "ordinary note", "utf8");
  expect(vi.mocked(assertGenericWorkspaceFile).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(fs.writeFile).mock.invocationCallOrder[0]);
});
