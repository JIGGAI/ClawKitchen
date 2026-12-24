import { assertSafeTeamId } from "@/lib/workspace-file-safety";
import { TicketReadError } from "@/app/tickets/TicketReadError";
import { listTickets, listAllTeamsTickets } from "@/lib/tickets";
import { TicketsBoardClient } from "@/app/tickets/TicketsBoardClient";
import { getWorkspaceDir } from "@/lib/paths";

// Tickets reflect live filesystem state; do not cache.
export const dynamic = "force-dynamic";

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const team = typeof sp.team === "string" ? sp.team.trim() : "";

  let tickets;
  try {
    if (team) assertSafeTeamId(team);
    const scope = team === "main" ? await getWorkspaceDir() : team;
    tickets = team ? await listTickets(scope) : await listAllTeamsTickets();
  } catch (error) {
    return <TicketReadError error={error} />;
  }
  return <TicketsBoardClient tickets={tickets} basePath="/tickets" selectedTeamId={team || null} />;
}
