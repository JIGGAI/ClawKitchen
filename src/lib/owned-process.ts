import { spawn, type ChildProcessByStdio } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import type { Readable } from "node:stream";

export type OwnedProcessOptions = {
  timeoutMs?: number;
  killGraceMs?: number;
  /** Maximum time to confirm termination after SIGKILL. */
  drainTimeoutMs?: number;
  maxBuffer?: number;
  signal?: AbortSignal;
};
export type OwnedProcessResult = { ok: boolean; exitCode: number; stdout: string; stderr: string };
type Owner = { drained: () => boolean; stop: (reason: string) => void; kill: () => void; done: Promise<OwnedProcessResult> };
const owners = new Set<Owner>();
let shuttingDown = false;
let installed = false;

/** Stop accepting work, terminate owned groups, and wait for escalation/reaping. */
export async function shutdownOwnedProcesses(): Promise<void> {
  shuttingDown = true;
  const active = [...owners];
  for (const owner of active) owner.stop("Host shutdown");
  await Promise.all(active.map((owner) => owner.done));
  if (active.some((owner) => !owner.drained())) throw new Error("Unable to confirm owned process termination during shutdown");
}

function installShutdownHooks() {
  if (installed) return;
  installed = true;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      shutdownOwnedProcesses().then(() => {
        // Preserve the host's existing shutdown handling. With no other listener,
        // restore Node's default signal exit only after group cleanup completes.
        if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
      }).catch((error: unknown) => {
        console.error(error);
        process.exitCode = 1;
      });
    });
  }
  // process.exit() cannot await; synchronously kill any remaining owned groups.
  process.once("exit", () => { for (const owner of owners) owner.kill(); });
}

/** Zombies cannot execute or write, but orphan zombies can retain their PGID
 * indefinitely under container init. Linux procfs distinguishes live members.
 * Elsewhere require ESRCH; inspection errors never prove termination.
 */
function groupTerminated(pgid: number): boolean {
  try { process.kill(-pgid, 0); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
    throw error;
  }
  if (process.platform !== "linux") return false;
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let stat: string;
    try { stat = readFileSync(`/proc/${entry}/stat`, "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const fields = stat.slice(stat.lastIndexOf(") ") + 2).trim().split(/\s+/);
    if (fields.length < 3 || !Number.isSafeInteger(Number(fields[2]))) throw new Error("Invalid process status");
    if (Number(fields[2]) === pgid && fields[0] !== "Z" && fields[0] !== "X") return false;
  }
  return true;
}

/**
 * Shell-free, lease-independent POSIX execution. A detached child leads a new
 * process group; cancellation/deadline/output overflow and even normal leader
 * exit confirm group termination before completion. Unconfirmable termination
 * returns an explicit failure after a bounded wait and retains exit cleanup ownership.
 * Descendants must not daemonize/setsid.
 * SIGKILL of this host cannot be handled; deployment supervision is still needed.
 * Failure/HTTP cancellation is NOT rollback: writes may already have happened.
 */
export function runOwnedProcess(file: string, args: string[], options: OwnedProcessOptions = {}): Promise<OwnedProcessResult> {
  const failure = (stderr: string): Promise<OwnedProcessResult> => Promise.resolve({ ok: false, exitCode: 1, stdout: "", stderr });
  if (process.platform === "win32") return failure("Lifecycle commands require shell-free POSIX process groups; Windows lifecycle execution is not supported yet.");
  if (shuttingDown) return failure("Host shutdown: lifecycle execution unavailable");
  if (options.signal?.aborted) return failure("Command cancelled before launch");
  const timeoutMs = options.timeoutMs ?? 120_000;
  const graceMs = options.killGraceMs ?? 1_000;
  const drainTimeoutMs = options.drainTimeoutMs ?? 5_000;
  const maxBuffer = options.maxBuffer ?? 10 * 1024 * 1024;
  if (![timeoutMs, graceMs, drainTimeoutMs, maxBuffer].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647)) return failure("Invalid process limits");
  installShutdownHooks();

  let confirmed = false;
  let stop!: Owner["stop"];
  let kill!: Owner["kill"];
  const done = new Promise<OwnedProcessResult>((resolve) => {
    // No shell, runtime command lease, inherited stdin, or detached unref().
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = spawn(file, args, { detached: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      confirmed = true;
      stop = () => {};
      kill = () => {};
      resolve({ ok: false, exitCode: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
      return;
    }
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let reason = "";
    let closed = false;
    let drainFailed = false;
    let settled = false;
    let exitCode = 1;
    let confirmation: ReturnType<typeof setTimeout> | undefined;
    let escalation: ReturnType<typeof setTimeout> | undefined;
    const groupSignal = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try { process.kill(-child.pid, signal); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") reason ||= "Unable to terminate owned process group";
      }
    };
    kill = () => groupSignal("SIGKILL");
    const finish = () => {
      if (settled || (!drainFailed && (!closed || !confirmed))) return;
      settled = true;
      clearTimeout(deadline);
      if (confirmation) clearTimeout(confirmation);
      if (escalation) clearTimeout(escalation);
      options.signal?.removeEventListener("abort", abort);
      const diagnostic = stderr.toString("utf8");
      resolve({ ok: !reason && exitCode === 0, exitCode: reason ? (exitCode || 1) : exitCode,
        stdout: stdout.toString("utf8"), stderr: reason ? [diagnostic, reason, "Writes may have partially completed; inspect state before retrying."].filter(Boolean).join("\n") : diagnostic });
    };
    const confirmDrain = (until: number) => {
      let inspectionError = "";
      try { confirmed = !child.pid || groupTerminated(child.pid); }
      catch (error) { confirmed = false; inspectionError = error instanceof Error ? error.message : String(error); }
      if (confirmed && closed) { finish(); return; }
      if (Date.now() >= until) {
        drainFailed = true;
        reason = [reason, "Unable to confirm owned process termination before drain deadline", inspectionError].filter(Boolean).join("; ");
        // Bound caller wait, but retain ownership for shutdown/exit kill retries.
        child.stdout.destroy();
        child.stderr.destroy();
        finish();
        return;
      }
      confirmation = setTimeout(() => confirmDrain(until), 10);
    };
    stop = (why) => {
      reason ||= why;
      if (drainFailed) { kill(); return; }
      if (escalation || confirmed) return;
      groupSignal("SIGTERM");
      // Do not cancel this timer when the leader exits: a stubborn grandchild
      // may have closed/inherited no pipes and outlive both 'exit' and 'close'.
      escalation = setTimeout(() => { kill(); confirmDrain(Date.now() + drainTimeoutMs); }, graceMs);
    };
    const abort = () => stop("Command cancelled");
    const deadline = setTimeout(() => stop("Command deadline exceeded"), timeoutMs);
    const capture = (chunk: Buffer, isStdout: boolean) => {
      const previous = isStdout ? stdout : stderr;
      const remaining = Math.max(0, maxBuffer - previous.length);
      const next = Buffer.concat([previous, chunk.subarray(0, remaining)]);
      if (isStdout) stdout = next; else stderr = next;
      if (chunk.length > remaining) stop("Command output limit exceeded");
    };
    child.stdout.on("data", (chunk: Buffer) => capture(chunk, true));
    child.stderr.on("data", (chunk: Buffer) => capture(chunk, false));
    child.once("error", (error) => { reason ||= error.message; });
    child.once("exit", (code, signal) => {
      exitCode = code ?? 1;
      if (signal) reason ||= "Command terminated by " + signal;
      // Also clean up descendants of successful/nonzero leaders. No orphan work.
      stop("");
    });
    child.once("close", (code) => {
      exitCode = code ?? exitCode;
      closed = true;
      if (!child.pid) confirmed = true; // spawn failure has no owned group
      else stop("");
      finish();
    });
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
  });
  const owner = { drained: () => confirmed, stop: (reason: string) => stop(reason), kill: () => kill(), done };
  owners.add(owner);
  done.then(() => { if (confirmed) owners.delete(owner); });
  return done;
}
