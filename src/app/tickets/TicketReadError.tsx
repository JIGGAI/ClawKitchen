import { errorMessage } from "@/lib/errors";

export function TicketReadError({ error }: { error: unknown }) {
  return <div role="alert" className="ck-card p-6">
    <h1 className="text-xl font-semibold">Ticket board unavailable</h1>
    <p className="mt-3">No unverified board state is displayed. {errorMessage(error)}</p>
  </div>;
}
