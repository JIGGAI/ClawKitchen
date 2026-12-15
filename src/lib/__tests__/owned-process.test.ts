import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runOwnedProcess, shutdownOwnedProcesses } from "../owned-process";

const dirs: string[] = [];
const pids = new Set<number>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await sleep(20);
  }
  throw new Error("fixture condition timed out");
}
function running(pid: number) {
  try {
    process.kill(pid, 0);
    // Container init may retain orphan zombies; zombies cannot execute/write.
    if (process.platform === "linux") return readFileSync('/proc/' + pid + '/stat', 'utf8').split(') ')[1][0] !== 'Z';
    return true;
  } catch { return false; }
}
function fixture(stubborn: boolean, leaderExits = false, inheritedPipes = false) {
  const dir = mkdtempSync(path.join(tmpdir(), "kitchen-process-")); dirs.push(dir);
  const ready = path.join(dir, "ready");
  const heartbeat = path.join(dir, "heartbeat");
  const grandchild =     'const fs=require("node:fs");' +
    (stubborn ? 'process.on("SIGTERM",()=>{});' : '') +
    'fs.writeFileSync(' + JSON.stringify(ready) + ',String(process.pid));' +
    'setInterval(()=>fs.appendFileSync(' + JSON.stringify(heartbeat) + ',"x"),10);';
  const script = 'const {spawn}=require("node:child_process");const fs=require("node:fs");' +
    'const c=spawn(process.execPath,["-e",' + JSON.stringify(grandchild) + '],{stdio:' + JSON.stringify(inheritedPipes ? "inherit" : "ignore") + '});' +
    'console.log(process.pid);' +
    (leaderExits ? 'c.unref();const t=setInterval(()=>{if(fs.existsSync(' + JSON.stringify(ready) + ')){clearInterval(t);process.exit(0)}},5);' : 'setInterval(()=>{},1000);');
  return { script, ready, heartbeat };
}
afterEach(() => {
  for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  pids.clear();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("actual isolated POSIX child + grandchild ownership", () => {
  it.each([false, true])("deadline kills descendant (ignores TERM: %s) after leader exits", async (stubborn) => {
    const f = fixture(stubborn, false, true);
    const resultPromise = runOwnedProcess(process.execPath, ["-e", f.script], { timeoutMs: 600, killGraceMs: 150 });
    await until(() => existsSync(f.ready));
    const grandchild = Number(readFileSync(f.ready, "utf8")); pids.add(grandchild);
    const result = await resultPromise;
    const child = Number(result.stdout.trim()); pids.add(child);
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("deadline");
    expect(result.stderr).toContain("Writes may have partially completed");
    await until(() => !running(child) && !running(grandchild));
    const size = existsSync(f.heartbeat) ? readFileSync(f.heartbeat).length : 0;
    await sleep(80);
    expect(existsSync(f.heartbeat) ? readFileSync(f.heartbeat).length : 0).toBe(size);
  });
  it("does not resolve on leader close while a pipe-independent stubborn descendant survives", async () => {
    const f = fixture(true, true);
    const resultPromise = runOwnedProcess(process.execPath, ["-e", f.script], { timeoutMs: 2000, killGraceMs: 180 });
    await until(() => existsSync(f.ready));
    const grandchild = Number(readFileSync(f.ready, "utf8")); pids.add(grandchild);
    const result = await resultPromise;
    expect(result.ok).toBe(true);
    await until(() => !running(grandchild));
  });
  it("cancels an active group, retains diagnostics, and waits for escalation", async () => {
    const f = fixture(true);
    const controller = new AbortController();
    const resultPromise = runOwnedProcess(process.execPath, ["-e", f.script], { signal: controller.signal, killGraceMs: 150 });
    await until(() => existsSync(f.ready));
    const grandchild = Number(readFileSync(f.ready, "utf8")); pids.add(grandchild);
    controller.abort();
    const result = await resultPromise;
    expect(result.ok).toBe(false); expect(result.stderr).toContain("cancelled");
    await until(() => !running(grandchild));
  });
  it("does not launch after an already aborted request", async () => {
    const controller = new AbortController(); controller.abort();
    const result = await runOwnedProcess("/not-a-real-command", [], { signal: controller.signal });
    expect(result.stderr).toBe("Command cancelled before launch");
  });
  it("preserves exact argv, output, and exit status without a shell", async () => {
    const args = ['$(touch nope)', 'x; echo hostile', 'a b'];
    const result = await runOwnedProcess(process.execPath, ["-e", 'console.log(JSON.stringify(process.argv.slice(1)));console.error("partial");process.exit(7)', ...args], { killGraceMs: 10 });
    expect(result).toEqual({ ok: false, exitCode: 7, stdout: JSON.stringify(args) + "\n", stderr: "partial\n" });
  });
  it("bounds output and handles launch failure", async () => {
    const result = await runOwnedProcess(process.execPath, ["-e", 'setInterval(()=>process.stdout.write("x".repeat(2000)),1)'], { maxBuffer: 100, killGraceMs: 10 });
    expect(result.ok).toBe(false); expect(result.stdout.length).toBe(100); expect(result.stderr).toContain("output limit");
    expect((await runOwnedProcess("/not-a-real-command", [])).ok).toBe(false);
  });
  it("fails closed on Windows", async () => {
    const platform = process.platform;
    Object.defineProperty(process, "platform", { value: "win32" });
    try { expect((await runOwnedProcess("/not-a-real-command", [])).stderr).toContain("Windows"); }
    finally { Object.defineProperty(process, "platform", { value: platform }); }
  });
  it("shutdown drains stubborn descendants and rejects new work", async () => {
    const f = fixture(true);
    const resultPromise = runOwnedProcess(process.execPath, ["-e", f.script], { killGraceMs: 150 });
    await until(() => existsSync(f.ready));
    const grandchild = Number(readFileSync(f.ready, "utf8")); pids.add(grandchild);
    await shutdownOwnedProcesses();
    expect((await resultPromise).stderr).toContain("Host shutdown");
    await until(() => !running(grandchild));
    expect((await runOwnedProcess("/not-a-real-command", [])).stderr).toContain("unavailable");
  });
});
