import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";

export type OwnedProcessOptions = {
  timeoutMs?: number;
  killGraceMs?: number;
  maxBuffer?: number;
  signal?: AbortSignal;
};
export type OwnedProcessResult = { ok: boolean; exitCode: number; stdout: string; stderr: string };
type Owner = { stop: (reason: string) => void; kill: () => void; done: Promise<OwnedProcessResult> };
const owners = new Set<Owner>();
let shuttingDown = false;
let installed = false;

/** Stop accepting work, terminate owned groups, and wait for escalation/reaping. */
export async function shutdownOwnedProcesses(): Promise<void> {
  shuttingDown = true;
  const active = [...owners];
  for (const owner of active) owner.stop("Host shutdown");
  await Promise.all(active.map((owner) => owner.done));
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
      });
    });
  }
  // process.exit() cannot await; synchronously kill any remaining owned groups.
  process.once("exit", () => { for (const owner of owners) owner.kill(); });
}

/**
 * Shell-free, lease-independent POSIX execution. A detached child leads a new
 * process group; cancellation/deadline/output overflow and even normal leader
 * exit drain that group before completion. Descendants must not daemonize/setsid.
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
  const maxBuffer = options.maxBuffer ?? 10 * 1024 * 1024;
  if (![timeoutMs, graceMs, maxBuffer].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647)) return failure("Invalid process limits");
  installShutdownHooks();

  let stop!: Owner["stop"];
  let kill!: Owner["kill"];
  const done = new Promise<OwnedProcessResult>((resolve) => {
    // No shell, runtime command lease, inherited stdin, or detached unref().
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = spawn(file, args, { detached: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      stop = () => {};
      kill = () => {};
      resolve({ ok: false, exitCode: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
      return;
    }
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let reason = "";
    let closed = false;
    let drained = false;
    let settled = false;
    let exitCode = 1;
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
      if (settled || !closed || !drained) return;
      settled = true;
      clearTimeout(deadline);
      if (escalation) clearTimeout(escalation);
      options.signal?.removeEventListener("abort", abort);
      const diagnostic = stderr.toString("utf8");
      resolve({ ok: !reason && exitCode === 0, exitCode: reason ? (exitCode || 1) : exitCode,
        stdout: stdout.toString("utf8"), stderr: reason ? [diagnostic, reason, "Writes may have partially completed; inspect state before retrying."].filter(Boolean).join("\n") : diagnostic });
    };
    stop = (why) => {
      reason ||= why;
      if (escalation || drained) return;
      groupSignal("SIGTERM");
      // Do not cancel this timer when the leader exits: a stubborn grandchild
      // may have closed/inherited no pipes and outlive both 'exit' and 'close'.
      escalation = setTimeout(() => { kill(); drained = true; finish(); }, graceMs);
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
      if (!child.pid) drained = true; // spawn failure has no owned group
      else stop("");
      finish();
    });
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
  });
  const owner = { stop: (reason: string) => stop(reason), kill: () => kill(), done };
  owners.add(owner);
  done.then(() => owners.delete(owner), () => owners.delete(owner));
  return done;
}
