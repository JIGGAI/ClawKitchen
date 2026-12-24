import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { build } from "esbuild";
import YAML from "yaml";
import { beforeAll, beforeEach, afterAll, afterEach, describe, expect, it, vi } from "vitest";
// Keep the independent configured-main case isolated even in the full parallel suite.
const qaHome = await vi.hoisted(async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  return fs.mkdtemp(path.join(os.tmpdir(), "kitchen-independent-home-"));
});
vi.mock("node:os", async original => {
  const actual = await original<typeof import("node:os")>();
  return { ...actual, default: { ...actual, homedir: () => qaHome }, homedir: () => qaHome };
});
afterAll(async () => { await fs.rm(qaHome, { recursive: true, force: true }); });
vi.mock("@/lib/openclaw-cache", () => ({ cachedRunOpenClaw: vi.fn() }));
vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("@/lib/paths", async (original) => ({ ...await original<typeof import("@/lib/paths")>(), getWorkspaceDir: vi.fn(), readOpenClawConfig: vi.fn() }));
import { listTickets } from "@/lib/tickets";
import { parseTicketComments } from "@/lib/ticket-comments";
import { runOpenClaw } from "@/lib/openclaw";
import { getWorkspaceDir, readOpenClawConfig } from "@/lib/paths";
import { mutateTicket, readTicketFile, writeTicketFile } from "../ticket-mutations";
import { POST as assignRoute } from "@/app/api/teams/[teamId]/tickets/assign/route";
import { PUT as filePut, GET as fileGet } from "@/app/api/teams/file/route";

// Opt-in sibling checkout, never a live OpenClaw/team workspace. No copied policy implementation.
const recipes = process.env.CK_RECIPES_SOURCE;
const execute = promisify(execFile);
let bundleDir: string, root: string, base: string;
let service: (api: unknown, opts: { teamId: string; contract: string; requestJson: string }) => Promise<unknown>;
let templates: Record<string, string>;
const name = "work/backlog/0001-task.md";
const initial = "# Task\nOwner: lead\nStatus: backlog\n\n## Scope\nDocument bounded schema only.\n";
const request = (body: unknown) => new Request("https://test", { method: "PUT", body: JSON.stringify(body) });

describe("Kitchen → real Recipes isolated ticket service", () => {
  beforeAll(async () => {
    if (!recipes) throw new Error("CK_RECIPES_SOURCE must identify the independently reviewed Recipes checkout; integration tests are mandatory");
    bundleDir = await fs.mkdtemp(path.join(os.tmpdir(), "kitchen-recipes-bundle-"));
    const outfile = path.join(bundleDir, "service.cjs");
    await build({ entryPoints: [path.join(recipes!, "src/lib/ticket-service.ts")], bundle: true, platform: "node", format: "cjs", outfile });
    service = createRequire(import.meta.url)(outfile).handleTicketService;
    const source = await fs.readFile(path.join(recipes!, "recipes/default/development-team.md"), "utf8");
    templates = YAML.parse(source.slice(4, source.indexOf("\n---\n", 4))).templates;
  });
  afterAll(async () => { if (bundleDir) await fs.rm(bundleDir, { recursive: true, force: true }); });
  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "kitchen-ticket-integration-"));
    root = path.join(base, "personal");
    await fs.mkdir(path.join(root, "scripts"), { recursive: true });
    await fs.writeFile(path.join(root, "scripts/ticket-transition.py"), templates["team.scripts_ticket_transition_py"]);
    await fs.writeFile(path.join(root, "scripts/operational_policy.py"), templates["team.scripts_operational_policy_py"]);
    vi.mocked(getWorkspaceDir).mockResolvedValue(root);
    vi.mocked(readOpenClawConfig).mockResolvedValue({ agents: { defaults: { workspace: root } } });
    const api = { config: { agents: { defaults: { workspace: root } } }, runtime: { system: { runCommandWithTimeout: async (argv: string[], options: { cwd: string; timeoutMs: number }) => {
      try { return { code: 0, ...await execute(argv[0], argv.slice(1), { cwd: options.cwd, timeout: options.timeoutMs }) }; }
      catch (error) { const e = error as { code: number; stdout: string; stderr: string }; return { code: e.code, stdout: e.stdout, stderr: e.stderr }; }
    } } } };
    vi.mocked(runOpenClaw).mockImplementation(async (args) => {
      expect(args.slice(0, 2)).toEqual(["recipes", "ticket-service"]);
      try {
        const receipt = await service(api, { teamId: args[3], contract: args[5], requestJson: args[7] });
        return { ok: true, exitCode: 0, stdout: JSON.stringify(receipt), stderr: "" };
      } catch (error) { return { ok: false, exitCode: 1, stdout: "", stderr: String(error) }; }
    });
    await writeTicketFile("main", name, initial, null);
  });
  afterEach(async () => { if (base) await fs.rm(base, { recursive: true, force: true }); });
  it("queues multiple assignments, activates separately, preserves QA/Lead lane and implementation owner", async () => {
    await writeTicketFile("main", "work/backlog/0002-task.md", initial, null);
    for (const ticket of ["1", "2"]) {
      const result = await assignRoute(request({ ticket, assignee: "dev-2" }), { params: Promise.resolve({ teamId: "main" }) });
      expect(result.status).toBe(200); expect((await result.json()).path).toContain("/backlog/");
    }
    const active = await mutateTicket("main", { operation: "move", ticket: "1", to: "in-progress" });
    expect(active.content).toContain("Implementation Owner: dev-2");
    await expect(mutateTicket("main", { operation: "move", ticket: "2", to: "in-progress" })).rejects.toThrow("WIP");
    await mutateTicket("main", { operation: "move", ticket: "1", to: "testing", owner: "test" });
    const lead = await mutateTicket("main", { operation: "assign", ticket: "1", owner: "lead" });
    expect(lead.path).toContain("/testing/"); expect(lead.content).toContain("Implementation Owner: dev-2");
    await expect(mutateTicket("main", { operation: "move", ticket: "1", to: "done" })).rejects.toThrow("synchronizer-owned");
    expect(await fs.readdir(base)).not.toContain("workspace-main");
  });
  it("blocked work, reactivation and reassignment obey the shared WIP invariant", async () => {
    await mutateTicket("main", { operation: "move", ticket: "1", to: "in-progress", owner: "dev", actionability: "blocked" });
    await writeTicketFile("main", "work/backlog/0002-task.md", initial, null);
    await mutateTicket("main", { operation: "move", ticket: "2", to: "in-progress", owner: "dev", actionability: "active" });
    await expect(mutateTicket("main", { operation: "move", ticket: "1", to: "in-progress", actionability: "active" })).rejects.toThrow("WIP");
    await mutateTicket("main", { operation: "assign", ticket: "1", owner: "devops" });
    const blocked = await readTicketFile("main", "work/in-progress/0001-task.md");
    expect(blocked.content).toContain("Actionability: blocked");
  });
  it("queues QA rework explicitly when its implementation owner is busy", async () => {
    await mutateTicket("main", { operation: "move", ticket: "1", to: "in-progress", owner: "dev-2" });
    await mutateTicket("main", { operation: "move", ticket: "1", to: "testing", owner: "test" });
    await writeTicketFile("main", "work/backlog/0002-task.md", initial, null);
    await mutateTicket("main", { operation: "move", ticket: "2", to: "in-progress", owner: "dev-2" });
    await expect(mutateTicket("main", { operation: "move", ticket: "1", to: "in-progress", owner: "dev-2" })).rejects.toThrow("WIP");
    const queued = await mutateTicket("main", { operation: "move", ticket: "1", to: "backlog", owner: "dev-2" });
    expect(queued.path).toContain("/backlog/"); expect(queued.content).toContain("Implementation Owner: dev-2");
  });
  it("stale file saves cannot erase concurrent comments or rewrite lifecycle/evidence", async () => {
    const loaded = await fileGet(new Request("https://test/api/teams/file?teamId=main&name=" + name));
    const old = await loaded.json(); expect(old.revision).toMatch(/^[a-f0-9]{64}$/);
    await mutateTicket("main", { operation: "comment", ticket: "1", author: "QA", comment: "FAIL: incomplete" });
    const stale = await filePut(request({ teamId: "main", name, content: old.content + "body edit\n", expectedRevision: old.revision }));
    expect(stale.status).toBe(409); expect((await stale.json()).error).toContain("CONFLICT");
    const current = await readTicketFile("main", name); expect(current.content).toContain("FAIL: incomplete");
    await expect(writeTicketFile("main", name, current.content.replace("FAIL:", "PASS:"), current.revision)).rejects.toThrow("Lifecycle/admission");
    await expect(writeTicketFile("main", name, current.content.replace("Status: backlog", "Status: done"), current.revision)).rejects.toThrow("Lifecycle/admission");
    expect((await filePut(request({ teamId: "main", name, content: current.content }))).status).toBe(428);
  });
  it("serializes parallel revision writers and preserves every accepted comment", async () => {
    const first = await readTicketFile("main", name);
    const results = await Promise.allSettled(["one", "two"].map(text => writeTicketFile("main", name, first.content + text + "\n", first.revision)));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
    const comments = await Promise.allSettled(["one", "two"].map(comment => mutateTicket("main", { operation: "comment", ticket: "1", author: "QA", comment })));
    const current = await readTicketFile("main", name);
    for (let i = 0; i < comments.length; i++) if (comments[i].status === "fulfilled") expect(current.content).toContain("QA: " + ["one", "two"][i]);
  });
  it("fails closed against an unsupported helper version", async () => {
    await fs.writeFile(path.join(root, "scripts/ticket-transition.py"), "# old helper\n");
    await expect(mutateTicket("main", { operation: "assign", ticket: "1", owner: "dev" })).rejects.toThrow();
    expect(await fs.readFile(path.join(root, name), "utf8")).toBe(initial);
  });
  it("QA canonical five-digit tickets remain discoverable for assignment", async () => {
    await writeTicketFile("main","work/backlog/10000-task.md",initial,null);
    await expect(mutateTicket("main",{operation:"assign",ticket:"10000",owner:"dev"})).resolves.toMatchObject({path:"work/backlog/10000-task.md"});
  });
  it("QA comments rendered from actual service receipts", async () => {
    const receipt=await mutateTicket("main",{operation:"comment",ticket:"1",author:"QA",comment:"FAIL: first\nmore details"});
    expect(parseTicketComments(receipt.content)).toEqual([expect.objectContaining({authorName:"QA",body:expect.stringContaining("FAIL: first")})]);
  });
  it("QA board readers must reconcile before showing an interrupted Done move", async () => {
    await mutateTicket("main",{operation:"move",ticket:"1",to:"in-progress",owner:"dev"});
    const testing=await mutateTicket("main",{operation:"move",ticket:"1",to:"testing",owner:"test"});
    const source=testing.path, before=testing.content, target="work/done/0001-task.md", after=before.replace("Status: testing","Status: done");
    await fs.mkdir(path.join(root,"work/done"),{recursive:true});
    await fs.writeFile(path.join(root,source),after); await fs.rename(path.join(root,source),path.join(root,target));
    await fs.writeFile(path.join(root,"shared-context/.ticket-transition-journal.json"),JSON.stringify({contract:"ticket-transition-journal-v1",source,target,before,after,mode:420}));
    const board=await listTickets(root);
    const recovered=await readTicketFile("main",source); expect(recovered.content).toBe(before);
    await expect(fs.stat(path.join(root,"shared-context/.ticket-transition-journal.json"))).rejects.toMatchObject({code:"ENOENT"});
    expect(board.map(t=>t.stage)).toEqual(["testing"]);
  });
  it("QA actual committed comment with lost receipt is never automatically replayed",async()=>{
    const actual=vi.mocked(runOpenClaw).getMockImplementation()!;let mutations=0;
    vi.mocked(runOpenClaw).mockImplementation(async args=>{
      const result=await actual(args);if(JSON.parse(args[7]).operation==="comment"){mutations++;expect(result.ok).toBe(true);return {...result,stdout:"truncated-success"};}return result;
    });
    await expect(mutateTicket("main",{operation:"comment",ticket:"1",author:"QA",comment:"once-only-marker"})).rejects.toMatchObject({status:502});
    expect(mutations).toBe(1);expect((await fs.readFile(path.join(root,name),"utf8")).match(/once-only-marker/g)).toHaveLength(1);
  });
  it("QA configured main board and service resolve the same personal root",async()=>{
    const cfgDir=path.join(os.homedir(),".openclaw");await fs.mkdir(cfgDir,{recursive:true});
    await fs.writeFile(path.join(cfgDir,"openclaw.json"),JSON.stringify({agents:{defaults:{workspace:root}}}));
    try {
      const board=await listTickets("main");expect(board).toHaveLength(1);expect(board[0]).toMatchObject({teamId:"main",file:path.join(root,name)});
      const result=await assignRoute(request({ticket:"1",assignee:"devops"}),{params:Promise.resolve({teamId:"main"})});
      expect(result.status).toBe(200);expect((await result.json()).path).toBe(name);
      expect(await fs.readdir(base)).not.toContain("workspace-main");
    } finally {await fs.unlink(path.join(cfgDir,"openclaw.json"));}
  });
});
