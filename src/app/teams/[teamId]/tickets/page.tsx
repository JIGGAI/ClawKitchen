import { assertSafeTeamId } from "@/lib/workspace-file-safety";
import { TicketReadError } from "@/app/tickets/TicketReadError";
import { TicketsBoardClient } from "@/app/tickets/TicketsBoardClient";
import { listTickets } from "@/lib/tickets";
import { getWorkspaceDir } from "@/lib/paths";

export const dynamic = "force-dynamic";

export default async function TeamTicketsPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  const { teamId } = await params;
  let tickets;
  try {
    assertSafeTeamId(teamId);
    const scope = teamId === "main" ? await getWorkspaceDir() : teamId;
    tickets = await listTickets(scope);
  }
  catch (error) { return <TicketReadError error={error} />; }

  return (
    <TicketsBoardClient
      tickets={tickets}
      basePath={`/teams/${encodeURIComponent(teamId)}/tickets`}
      selectedTeamId={teamId}
    />
  );
}
