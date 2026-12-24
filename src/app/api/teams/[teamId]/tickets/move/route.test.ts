import { expect, it, vi } from "vitest";
vi.mock("@/lib/ticket-mutation-route", () => ({ ticketMutationRoute: vi.fn(async () => new Response("guarded")) }));
import { ticketMutationRoute } from "@/lib/ticket-mutation-route";
import { POST } from "./route";
it("delegates once to the shared handler without post-Done file writes", async () => {
  const req = new Request("https://test", { method: "POST", body: JSON.stringify({ ticket: "1", to: "done" }) });
  expect(await (await POST(req, { params: Promise.resolve({ teamId: "main" }) })).text()).toBe("guarded");
  expect(ticketMutationRoute).toHaveBeenCalledExactlyOnceWith(req, "move", "main");
});
