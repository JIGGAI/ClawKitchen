import { describe, expect, it, vi } from "vitest";
import { POST as remove } from "../teams/[teamId]/tickets/delete/route";
import { POST as archive } from "../teams/[teamId]/tickets/move-to-goals/route";
vi.mock("node:fs/promises", () => ({ default: { unlink: vi.fn(), rename: vi.fn(), writeFile: vi.fn() } }));
import fs from "node:fs/promises";

describe("unsupported lifecycle operations", () => {
  it.each([remove, archive])("fails closed without changing ticket files", async (operation) => {
    const response = await operation();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("shared ticket lifecycle service");
    expect(fs.unlink).not.toHaveBeenCalled();
    expect(fs.rename).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });
});
