import { ticketMutationRoute } from "@/lib/ticket-mutation-route";

export async function POST(req: Request, ctx: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await ctx.params;
  return ticketMutationRoute(req, "comment", teamId);
}
