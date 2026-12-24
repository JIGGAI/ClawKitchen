import fs from "node:fs/promises";
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("node:fs/promises", () => ({ default: { lstat: vi.fn() } }));
import { assertGenericWorkspaceFile, assertUnlinkedPath, assertWorkspaceRoot, assertSafeTeamId, isTicketStoragePath } from "../workspace-file-safety";
const root = "/fixture/personal";
const file = root + "/notes.md";
function metadata(link = false, links = 1) {
  return { isSymbolicLink: () => link, isFile: () => true, nlink: links } as Awaited<ReturnType<typeof fs.lstat>>;
}
beforeEach(() => { vi.resetAllMocks(); vi.mocked(fs.lstat).mockResolvedValue(metadata()); });
it("validates every ancestor and leaf in order", async () => {
  await expect(assertGenericWorkspaceFile(root, file)).resolves.toBeUndefined();
  expect(vi.mocked(fs.lstat).mock.calls.map(call => call[0])).toEqual([
    "/", "/fixture", root, "/", "/fixture", root, file,
  ]);
});
it.each(["/fixture", root, file])("refuses symbolic-link metadata at %s", async entry => {
  vi.mocked(fs.lstat).mockImplementation(async path => metadata(String(path) === entry));
  await expect(assertGenericWorkspaceFile(root, file)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Linked") });
  expect(fs.lstat).toHaveBeenCalledWith(entry);
});
it("refuses a file with multiple links", async () => {
  vi.mocked(fs.lstat).mockImplementation(async path => metadata(false, path === file ? 2 : 1));
  await expect(assertGenericWorkspaceFile(root, file)).rejects.toMatchObject({ status: 409 });
});
it("allows directory link counts without mistaking them for file aliases", async () => {
  vi.mocked(fs.lstat).mockResolvedValue({ ...metadata(false, 2), isFile: () => false } as Awaited<ReturnType<typeof fs.lstat>>);
  await expect(assertWorkspaceRoot(root)).resolves.toBeUndefined();
});
it("allows a new ordinary file but does not swallow permission failures", async () => {
  vi.mocked(fs.lstat).mockRejectedValue(Object.assign(new Error("missing"), { code: "ENOENT" }));
  await expect(assertGenericWorkspaceFile(root, file)).resolves.toBeUndefined();
  vi.mocked(fs.lstat).mockRejectedValue(Object.assign(new Error("permission denied"), { code: "EACCES" }));
  await expect(assertGenericWorkspaceFile(root, file)).rejects.toMatchObject({ code: "EACCES" });
});
it.each(["backlog", "in-progress", "testing", "done"])("recognizes %s as service-owned storage", async lane => {
  const storage = root + "/work/" + lane;
  expect(isTicketStoragePath(storage)).toBe(true);
  await expect(assertWorkspaceRoot(storage)).rejects.toThrow("ticket lane");
  await expect(assertGenericWorkspaceFile(root, storage + "/0001-task.md")).rejects.toThrow("ticket service");
});
it("distinguishes ordinary notes and refuses non-absolute inputs", async () => {
  expect(isTicketStoragePath(file)).toBe(false);
  await expect(assertUnlinkedPath("notes.md")).rejects.toThrow("absolute");
  await expect(assertGenericWorkspaceFile(root, root)).rejects.toMatchObject({ status: 400 });
  await expect(assertGenericWorkspaceFile(root, "/other/notes.md")).rejects.toMatchObject({ status: 400 });
});
it.each(["main", "team-2", "a", "a".repeat(64)])("accepts valid team id %s", id => {
  expect(() => assertSafeTeamId(id)).not.toThrow();
});
it.each(["", "UPPER", "two words", "team_name", "a/b", "a".repeat(65)])("rejects invalid team grammar %s", id => {
  expect(() => assertSafeTeamId(id)).toThrow("Invalid teamId");
});
