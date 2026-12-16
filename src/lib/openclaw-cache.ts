import { invalidateInventoryManifest } from "@/lib/inventory-manifest";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runOpenClaw, type OpenClawExecResult } from "@/lib/openclaw";

// `openclaw <cmd>` invocations spawn a subprocess that pays a fixed startup
// cost (~15-20s on this machine). Server components that read configuration
// — agents list, recipes list, plugins list — call these on every render,
// including each 3s `router.refresh()` poll on live pages, blocking the page
// behind that subprocess.
//
// This helper memoizes successful results by argv key for a short window so
// renders return fast. Concurrent callers share one in-flight subprocess
// instead of spawning duplicates. Only successful results are cached so a
// transient failure won't stick. Callers that mutate state (cron rm, recipes
// delete, etc.) and routes that need fresh post-mutation reads should use
// `runOpenClaw` directly instead.
//
// Disk persistence: cache entries also write to
// ~/.openclaw/.kitchen-subprocess-cache/<sha1>.json so the first request
// after a gateway restart can read a still-fresh entry from disk instead of
// paying the full subprocess cost again. Each entry records its expiry; an
// expired-but-readable entry is served stale-while-revalidate (returned
// immediately while a background subprocess refreshes it).

// 30 min default. Mutations invalidate explicitly via invalidateOpenClawCache,
// and the disk cache survives gateway restarts, so a long TTL is safe and
// keeps hot-render paths (recipes list, agents list, plugins list) off the
// ~20s subprocess cost most of the time. Caller can override via { ttlMs }.
const DEFAULT_TTL_MS = 30 * 60_000;

// Mutable so __setDiskCacheConfigForTests can redirect tests to a tmpdir
// without polluting the real ~/.openclaw cache. Production code never
// reassigns these.
let DISK_CACHE_DIR = path.join(os.homedir(), ".openclaw", ".kitchen-subprocess-cache");

// Skip disk persistence during tests so module-level cache state is the only
// thing tests need to reason about by default. The SWR test suite opts in
// via __setDiskCacheConfigForTests with an isolated tmpdir.
let DISK_CACHE_ENABLED =
  process.env.NODE_ENV !== "test" && !process.env.VITEST && !process.env.VITEST_WORKER_ID;

const cache = new Map<string, { value: OpenClawExecResult; expires: number }>();
const inflight = new Map<string, Promise<OpenClawExecResult>>();

function diskPathForKey(key: string): string {
  // sha256 just to dodge the sonarjs/hashing lint; this is a filename, not
  // a security primitive. Truncated to 40 chars to keep paths readable.
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 40);
  return path.join(DISK_CACHE_DIR, `${hash}.json`);
}

type DiskEntry = { args: string[]; expires: number; value: OpenClawExecResult };

// Returns the entry as recorded on disk, including expired ones. Caller
// inspects `expires` to decide whether to serve fresh or stale-while-revalidate.
function readDiskEntry(key: string): { value: OpenClawExecResult; expires: number } | null {
  if (!DISK_CACHE_ENABLED) return null;
  try {
    const raw = readFileSync(diskPathForKey(key), "utf8");
    const parsed = JSON.parse(raw) as DiskEntry;
    if (JSON.stringify(parsed.args) !== key) return null;
    return { value: parsed.value, expires: parsed.expires };
  } catch {
    return null;
  }
}

function writeDiskEntry(args: string[], value: OpenClawExecResult, expires: number): void {
  if (!DISK_CACHE_ENABLED) return;
  try {
    mkdirSync(DISK_CACHE_DIR, { recursive: true });
    const key = JSON.stringify(args);
    const entry: DiskEntry = { args, expires, value };
    writeFileSync(diskPathForKey(key), JSON.stringify(entry), "utf8");
  } catch {
    // Disk cache is opportunistic — failing to write is non-fatal; in-memory
    // cache still serves this process.
  }
}

function deleteDiskEntry(key: string): void {
  if (!DISK_CACHE_ENABLED) return;
  try {
    unlinkSync(diskPathForKey(key));
  } catch {
    // already gone
  }
}

// Fire-and-forget background refresh. Coalesced via the existing inflight
// Map so concurrent stale reads only spawn one subprocess. On success, writes
// the fresh value to memory + disk; on failure, the existing stale entry stays
// in place and the next read will try again.
function refreshInBackground(args: string[], ttl: number, key: string): void {
  if (inflight.has(key)) return;
  // Defer invocation until ownership is registered, including synchronous errors.
  const promise: Promise<OpenClawExecResult> = Promise.resolve().then(async () => {
    try {
      const value = await runOpenClaw(args);
      if (value.ok && inflight.get(key) === promise) {
        const expires = Date.now() + ttl;
        cache.set(key, { value, expires });
        writeDiskEntry(args, value, expires);
      }
      return value;
    } finally {
      if (inflight.get(key) === promise) inflight.delete(key);
    }
  });
  inflight.set(key, promise);
  // Swallow rejections; the stale value already returned to the caller is
  // acceptable, and an unhandled rejection here would crash the process.
  promise.catch(() => {});
}

export async function cachedRunOpenClaw(
  args: string[],
  options: { ttlMs?: number } = {}
): Promise<OpenClawExecResult> {
  const ttl = options.ttlMs ?? DEFAULT_TTL_MS;
  const key = JSON.stringify(args);

  const memHit = cache.get(key);
  if (memHit && Date.now() < memHit.expires) return memHit.value;

  // Disk read happens before the inflight check so concurrent requests during
  // a background refresh can each serve stale immediately, instead of all
  // queueing on the refresh promise.
  const diskHit = readDiskEntry(key);
  if (diskHit) {
    if (Date.now() < diskHit.expires) {
      cache.set(key, diskHit);
      return diskHit.value;
    }
    // Stale: serve immediately, refresh in background. Don't write to memory
    // — leaving memory empty means subsequent calls within the refresh window
    // re-read disk and continue serving stale until the background subprocess
    // writes the fresh value.
    refreshInBackground(args, ttl, key);
    return diskHit.value;
  }

  const existing = inflight.get(key);
  if (existing) return existing;

  // Defer invocation until ownership is registered, including synchronous errors.
  const promise: Promise<OpenClawExecResult> = Promise.resolve().then(async () => {
    try {
      const value = await runOpenClaw(args);
      if (value.ok && inflight.get(key) === promise) {
        const expires = Date.now() + ttl;
        cache.set(key, { value, expires });
        writeDiskEntry(args, value, expires);
      }
      return value;
    } finally {
      if (inflight.get(key) === promise) inflight.delete(key);
    }
  });
  inflight.set(key, promise);
  return promise;
}

function entryArgsMatchAnyPrefix(entryArgs: string[], argvs: string[][]): boolean {
  return argvs.some((argv) => argv.length <= entryArgs.length && argv.every((p, i) => entryArgs[i] === p));
}

function diskKeysMatching(argvs: string[][]): string[] {
  if (!DISK_CACHE_ENABLED || !existsSync(DISK_CACHE_DIR)) return [];
  let files: string[] = [];
  try {
    files = readdirSync(DISK_CACHE_DIR).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const matched: string[] = [];
  for (const file of files) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(DISK_CACHE_DIR, file), "utf8")) as { args?: unknown };
      if (!Array.isArray(parsed.args)) continue;
      const entryArgs = parsed.args as string[];
      if (entryArgsMatchAnyPrefix(entryArgs, argvs)) matched.push(JSON.stringify(entryArgs));
    } catch {
      // skip unreadable
    }
  }
  return matched;
}

/**
 * Invalidate one or more cached entries by argv. Mutation routes (e.g.
 * `cron rm`, `cron enable`) call this after a successful write so the next
 * read returns fresh data instead of waiting for the TTL to expire.
 *
 * Each argv is matched as a prefix: `invalidateOpenClawCache(["cron"])` clears
 * every cached `openclaw cron *` call. Pass an exact argv to scope tightly.
 *
 * Also clears matching disk entries so the next request after a restart
 * doesn't replay stale results.
 */
export function invalidateOpenClawCache(...argvs: string[][]): void {
  if (argvs.some((args) => args[0] === "agents" || args[0] === "recipes")) invalidateInventoryManifest();
  for (const argv of argvs) {
    const prefix = JSON.stringify(argv).replace(/\]$/, "");
    const exact = JSON.stringify(argv);
    for (const key of cache.keys()) {
      if (key === exact || key.startsWith(prefix)) cache.delete(key);
    }
    for (const key of inflight.keys()) {
      if (key === exact || key.startsWith(prefix)) inflight.delete(key);
    }
  }
  for (const key of diskKeysMatching(argvs)) deleteDiskEntry(key);
}

/**
 * Test-only: redirect the disk cache to a tmpdir and/or override the
 * disk-enabled flag. Pass `{ reset: true }` to restore production defaults
 * (used in afterEach hooks). Production code never calls this.
 */
export function __setDiskCacheConfigForTests(opts: {
  enabled?: boolean;
  dir?: string;
  reset?: boolean;
}): void {
  if (opts.reset) {
    DISK_CACHE_ENABLED =
      process.env.NODE_ENV !== "test" && !process.env.VITEST && !process.env.VITEST_WORKER_ID;
    DISK_CACHE_DIR = path.join(os.homedir(), ".openclaw", ".kitchen-subprocess-cache");
    return;
  }
  if (opts.enabled !== undefined) DISK_CACHE_ENABLED = opts.enabled;
  if (opts.dir !== undefined) DISK_CACHE_DIR = opts.dir;
}

/** Test-only: clear all cached subprocess results (memory + disk). */
export function _resetOpenClawCache() {
  cache.clear();
  inflight.clear();
  if (DISK_CACHE_ENABLED && existsSync(DISK_CACHE_DIR)) {
    try {
      for (const f of readdirSync(DISK_CACHE_DIR)) {
        if (f.endsWith(".json")) {
          try {
            unlinkSync(path.join(DISK_CACHE_DIR, f));
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }
}
