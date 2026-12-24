import { afterEach, beforeEach, expect, test } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { assertGenericWorkspaceFile } from "../workspace-file-safety";
let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "helper-editor-")); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });
test.each([
  "scripts/ticket-transition.py", "scripts/operational_policy.py",
  "scripts/.ticket-helper/current.json", "scripts/.ticket-helper/admission.lock",
  "scripts/.ticket-helper/generations/fixture/ticket-transition.py",
])("installer-owned artifact %s is not a generic editor target even before initialization", async name => {
  await expect(assertGenericWorkspaceFile(root, path.join(root, name))).rejects.toThrow("helper-install");
  expect(await fs.readdir(root)).toEqual([]);
});
test("ordinary role instructions and unrelated scripts retain existing editor support", async () => {
  for (const name of ["roles/lead/HEARTBEAT.md", "scripts/check.sh", "docs/ticket-transition.py"]) {
    await expect(assertGenericWorkspaceFile(root, path.join(root, name))).resolves.toBeUndefined();
  }
});
