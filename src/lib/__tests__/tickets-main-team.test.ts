import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  discoverTeamIds,
  getTicketMarkdown,
  listAllTeamsTickets,
  listTickets,
  mainWorkspace,
  teamWorkspace,
} from "@/lib/tickets";

// A throwaway home directory, so the tests never read the developer's ~/.openclaw.
const HOME = await vi.hoisted(async () => {
  const [{ mkdtempSync }, { tmpdir }, { join }] = await Promise.all([
    import("node:fs"),
    import("node:os"),
    import("node:path"),
  ]);
  return mkdtempSync(join(tmpdir(), "ck-tickets-home-"));
});

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  const homedir = () => HOME;
  return { ...actual, default: { ...actual.default, homedir }, homedir };
});

const openclawDir = path.join(HOME, ".openclaw");
const configPath = path.join(openclawDir, "openclaw.json");
// The personal workspace is configured somewhere other than ~/.openclaw/workspace on
// purpose: resolving "main" must follow the config, not a naming convention.
const personalWorkspace = path.join(HOME, "agents", "arthur-workspace");

async function writeConfig(workspace: string | undefined) {
  await fs.mkdir(openclawDir, { recursive: true });
  const cfg = workspace ? { agents: { defaults: { workspace } } } : {};
  await fs.writeFile(configPath, JSON.stringify(cfg), "utf8");
}

async function writeTicket(teamDir: string, stage: string, name: string, title: string) {
  const dir = path.join(teamDir, "work", stage);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${name}.md`), `# ${name}\n\nOwner: dev\nStatus: queued\n\n## Context\n${title}\n`, "utf8");
}

describe("team \"main\" resolves to the personal workspace", () => {
  beforeEach(async () => {
    await fs.rm(openclawDir, { recursive: true, force: true });
    await fs.rm(personalWorkspace, { recursive: true, force: true });
    expect(os.homedir()).toBe(HOME);
  });

  afterAll(() => {
    fsSync.rmSync(HOME, { recursive: true, force: true });
  });

  it("uses agents.defaults.workspace from openclaw.json", async () => {
    await writeConfig(personalWorkspace);
    expect(mainWorkspace()).toBe(personalWorkspace);
    expect(teamWorkspace("main")).toBe(personalWorkspace);
  });

  it("falls back to ~/.openclaw/workspace without a configured workspace", async () => {
    await writeConfig(undefined);
    expect(teamWorkspace("main")).toBe(path.join(openclawDir, "workspace"));
  });

  it("falls back to ~/.openclaw/workspace without a config file", () => {
    expect(teamWorkspace("main")).toBe(path.join(openclawDir, "workspace"));
  });

  it("keeps resolving other teams to ~/.openclaw/workspace-<teamId>", async () => {
    await writeConfig(personalWorkspace);
    expect(teamWorkspace("ai-lead")).toBe(path.join(openclawDir, "workspace-ai-lead"));
  });

  it("opens a main-team ticket the board lists", async () => {
    // The board found the ticket through the configured workspace; the ticket page and
    // the assign/move routes went through teamWorkspace("main") and reported not found.
    await writeConfig(personalWorkspace);
    await writeTicket(personalWorkspace, "backlog", "0001-albert-graph-explorer", "Visualize the knowledge graph");

    const listed = await listTickets("main");
    expect(listed.map((t) => [t.teamId, t.id, t.stage])).toEqual([["main", "0001-albert-graph-explorer", "backlog"]]);

    const byNumber = await getTicketMarkdown("main", "1");
    expect(byNumber?.id).toBe("0001-albert-graph-explorer");
    expect(byNumber?.file).toBe(path.join(personalWorkspace, "work", "backlog", "0001-albert-graph-explorer.md"));

    const byId = await getTicketMarkdown("main", "0001-albert-graph-explorer");
    expect(byId?.markdown).toContain("Visualize the knowledge graph");
  });

  it("lists main-team tickets with every other team's, once", async () => {
    await writeConfig(personalWorkspace);
    await writeTicket(personalWorkspace, "backlog", "0001-main-ticket", "main");
    await writeTicket(path.join(openclawDir, "workspace-ai-lead"), "testing", "0007-lead-ticket", "lead");

    expect(await discoverTeamIds()).toEqual(["ai-lead", "main"]);
    const all = await listAllTeamsTickets();
    expect(all.map((t) => `${t.teamId}/${t.id}`)).toEqual(["ai-lead/0007-lead-ticket", "main/0001-main-ticket"]);
  });

  it("reports the configured workspace path as team main when given the path", async () => {
    await writeConfig(personalWorkspace);
    await writeTicket(personalWorkspace, "done", "0002-finished", "done");
    const [ticket] = await listTickets(personalWorkspace);
    expect(ticket.teamId).toBe("main");
  });
});
