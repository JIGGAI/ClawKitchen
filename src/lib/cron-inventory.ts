import { runOpenClaw } from "@/lib/openclaw";

export type ListedCronJob = { id: string; [key: string]: unknown };

export function isListedCronJob(value: unknown): value is ListedCronJob {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && "id" in value && typeof value.id === "string" && !!value.id.trim();
}

/** The supported owner CLI collects all bounded Gateway pages, including disabled jobs.
 * Do not replace it with the caller-scoped automations tool or infer team access from agent names.
 */
export function parseCronInventory(stdout: string): ListedCronJob[] {
  const parsed = JSON.parse(stdout) as Record<string, unknown> | null;
  if (!parsed || parsed.ok === false || !Array.isArray(parsed.jobs) || !parsed.jobs.every(isListedCronJob)) {
    throw new Error("Cron inventory is unavailable: invalid jobs response");
  }
  if ((parsed.hasMore !== undefined && parsed.hasMore !== false)
    || (parsed.offset !== undefined && parsed.offset !== 0)
    || (parsed.total !== undefined && parsed.total !== parsed.jobs.length)
    || (parsed.nextOffset !== undefined && parsed.nextOffset !== null)) {
    throw new Error("Cron inventory is unavailable: incomplete jobs response");
  }
  return parsed.jobs;
}

let pending: Promise<ListedCronJob[]> | undefined;

/** Coalesce concurrent reads, but never persist/replay an obsolete scheduler snapshot. */
export function readCronInventory(): Promise<ListedCronJob[]> {
  if (pending) return pending;
  const request = Promise.resolve().then(async () => {
    try {
      const result = await runOpenClaw(["cron", "list", "--all", "--json"]);
      if (!result.ok) throw new Error("Cron inventory is unavailable: " + (result.stderr || result.stdout));
      return parseCronInventory(result.stdout);
    } finally {
      if (pending === request) pending = undefined;
    }
  });
  pending = request;
  return request;
}
