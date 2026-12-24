import { expect, it } from "vitest";
import { parseTicketComments } from "../ticket-comments";
it("renders plain service-dated comments alongside legacy bold headings", () => {
  const comments = parseTicketComments("# Task\n\n## Comments\n- **2026-12-23 22:00 UTC** — dev: old\n- 2026-12-23 22:01 UTC — QA: FAIL incomplete\n  > Details\n");
  expect(comments).toHaveLength(2);
  expect(comments[1]).toMatchObject({ authorName: "QA", timestamp: "2026-12-23 22:01 UTC", body: "FAIL incomplete\n> Details" });
});
