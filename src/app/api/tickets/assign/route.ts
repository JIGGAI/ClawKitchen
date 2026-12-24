import { ticketMutationRoute } from "@/lib/ticket-mutation-route";

export async function POST(req: Request) {
  return ticketMutationRoute(req, "assign");
}
