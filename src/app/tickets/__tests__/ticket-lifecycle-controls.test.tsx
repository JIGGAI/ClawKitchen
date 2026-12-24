// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TicketDetailClient } from "../TicketDetailClient";
import { fetchJson } from "@/lib/fetch-json";
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/components/ToastProvider", () => ({ useToast: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/fetch-json", () => ({ fetchJson: vi.fn() }));
beforeEach(() => { vi.mocked(fetchJson).mockReset(); refresh.mockClear(); vi.mocked(fetchJson).mockResolvedValue({ ok: true }); });
afterEach(cleanup);
const mount = () => render(<TicketDetailClient teamId="main" ticketId="0001-task" file="work/in-progress/0001-task.md" markdown="# Task" stage="in-progress" />);
it("requests QA with explicit owner and actionability rather than assigning to activate", async () => {
  mount();
  fireEvent.change(screen.getByLabelText("Transition owner"), { target: { value: "test" } });
  fireEvent.change(screen.getByLabelText("Actionability"), { target: { value: "waiting" } });
  fireEvent.change(screen.getByLabelText("Request status"), { target: { value: "testing" } });
  await waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(1));
  expect(JSON.parse(String(vi.mocked(fetchJson).mock.calls[0][1]?.body))).toEqual({ ticket: "0001-task", to: "testing", owner: "test", actionability: "waiting" });
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect((screen.getByRole("button", { name: "Delete Ticket" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Move to Goals" }) as HTMLButtonElement).disabled).toBe(true);
});
it("surfaces same-lane activation rejection without a successful refresh", async () => {
  vi.mocked(fetchJson).mockRejectedValue(new Error("WIP limit"));
  mount();
  fireEvent.change(screen.getByLabelText("Actionability"), { target: { value: "active" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply workflow fields" }));
  await screen.findByText("WIP limit");
  expect(JSON.parse(String(vi.mocked(fetchJson).mock.calls[0][1]?.body))).toEqual({ ticket: "0001-task", to: "in-progress", actionability: "active" });
  expect(refresh).not.toHaveBeenCalled();
});
