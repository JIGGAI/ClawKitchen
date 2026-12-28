import { afterEach, beforeEach, expect, test, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
const context = vi.hoisted(() => ({ root: "" }));
vi.mock("@/lib/api-route-helpers", () => ({
  getAgentContextFromQuery: async () => ({ agentId: "fixture", ws: context.root }),
  getAgentContextFromBody: async () => ({ agentId: "fixture", ws: context.root }),
  getTeamContextFromBody: async () => ({ teamId: "fixture", teamDir: context.root }),
  withTeamContextFromQuery: async (_request: Request, fn: (ctx: { teamId: string; teamDir: string }) => unknown) => fn({ teamId: "fixture", teamDir: context.root }),
}));
vi.mock("@/lib/ticket-mutations", () => ({
  isTicketLanePath: () => false,
  readTicketFile: vi.fn(), writeTicketFile: vi.fn(),
  TicketMutationError: class extends Error {},
}));
import * as agents from "../../app/api/agents/file/route";
import * as teams from "../../app/api/teams/file/route";
beforeEach(async () => { context.root = await fs.mkdtemp(path.join(os.tmpdir(), "helper-routes-")); });
afterEach(async () => { await fs.rm(context.root, { recursive: true, force: true }); });
for (const [kind, routes] of [["agents", agents], ["teams", teams]] as const) {
  test.each(["scripts/ticket-transition.py", "scripts/operational_policy.py", "scripts/.ticket-helper/current.json"])(kind + " GET inspects %s while PUT retains installer ownership", async name => {
    const target = path.join(context.root, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, "read-only fixture inspection");
    const response = await routes.GET(new Request("https://fixture.local/api/" + kind + "/file?name=" + encodeURIComponent(name)));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, content: "read-only fixture inspection" });
    const refused = await routes.PUT(new Request("https://fixture.local/api/" + kind + "/file", { method: "PUT", body: JSON.stringify({ name, content: "ordinary edit request" }) }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ ok: false, error: expect.stringContaining("helper-install") });
    expect(await fs.readFile(target, "utf8")).toBe("read-only fixture inspection");
  });
  test(kind + " ordinary document GET and PUT remain supported", async () => {
    const response = await routes.PUT(new Request("https://fixture.local/api/" + kind + "/file", { method: "PUT", body: JSON.stringify({ name: "notes.md", content: "fixture note" }) }));
    expect(response.status).toBe(200);
    const read = await routes.GET(new Request("https://fixture.local/api/" + kind + "/file?name=notes.md"));
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ content: "fixture note" });
  });
}
