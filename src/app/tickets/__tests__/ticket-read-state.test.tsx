import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("@/lib/tickets", () => ({ listTickets: vi.fn(), listAllTeamsTickets: vi.fn(), getTicketMarkdown: vi.fn() }));
vi.mock("@/lib/paths", () => ({ getWorkspaceDir: vi.fn(async () => "/fixture/personal") }));
import { listTickets, listAllTeamsTickets, getTicketMarkdown } from "@/lib/tickets";
import BoardPage from "../page";
import TeamBoardPage from "@/app/teams/[teamId]/tickets/page";
import DetailPage from "../[ticket]/page";
beforeEach(() => vi.clearAllMocks());
it("rejects query team identifiers before treating them as filesystem roots", async () => {
  const html = renderToStaticMarkup(await BoardPage({ searchParams: Promise.resolve({ team: "../outside" }) }));
  expect(html).toContain("Ticket board unavailable"); expect(html).toContain("Invalid teamId");
  expect(listTickets).not.toHaveBeenCalled();
});
it("rejects scoped team identifiers before board discovery", async () => {
  const html = renderToStaticMarkup(await TeamBoardPage({ params: Promise.resolve({ teamId: "x/../outside" }) }));
  expect(html).toContain("Invalid teamId"); expect(listTickets).not.toHaveBeenCalled();
});
it("shows a visible unavailable state instead of an empty board when recovery fails", async () => {
  vi.mocked(listAllTeamsTickets).mockRejectedValue(new Error("unfinished transition; recovery required"));
  const html = renderToStaticMarkup(await BoardPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('role="alert"'); expect(html).toContain("No unverified board state is displayed");
  expect(html).toContain("recovery required");
});
it("refuses an uncertain detail read visibly", async () => {
  vi.mocked(getTicketMarkdown).mockRejectedValue(new Error("Ticket board changed"));
  const html = renderToStaticMarkup(await DetailPage({ params: Promise.resolve({ ticket: "1" }), searchParams: Promise.resolve({ team: "main" }) }));
  expect(html).toContain("Ticket board unavailable"); expect(html).toContain("Ticket board changed");
});
