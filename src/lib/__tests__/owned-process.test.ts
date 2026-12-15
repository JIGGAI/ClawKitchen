import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { buildSync } from "esbuild";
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
    expect(running(child)).toBe(false);
    expect(running(grandchild)).toBe(false);
    const size = existsSync(f.heartbeat) ? readFileSync(f.heartbeat).length : 0;
    await sleep(80);
    expect(existsSync(f.heartbeat) ? readFileSync(f.heartbeat).length : 0).toBe(size);
  });
  it.each(Array.from({ length: 15 }, (_, i) => i))("confirms pipe-independent stubborn descendant termination at result boundary (probe %i)", async () => {
    const f = fixture(true, true);
    const resultPromise = runOwnedProcess(process.execPath, ["-e", f.script], { timeoutMs: 2000, killGraceMs: 180 });
    await until(() => existsSync(f.ready));
    const grandchild = Number(readFileSync(f.ready, "utf8")); pids.add(grandchild);
    const result = await resultPromise;
    expect(result.ok).toBe(true);
    expect(running(grandchild)).toBe(false);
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
    expect(running(grandchild)).toBe(false);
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
  it.each(["SIGTERM", "SIGINT"] as const)("actual %s hook drains before isolated host exits", async (signal) => {
    const f = fixture(true);
    const dir = path.dirname(f.ready);
    const modulePath = path.join(dir, "owner.cjs");
    buildSync({ entryPoints: [path.resolve("src/lib/owned-process.ts")], outfile: modulePath, bundle: true, platform: "node", format: "cjs" });
    const boundary = path.join(dir, "boundary");
    const script = 'const {runOwnedProcess}=require(' + JSON.stringify(modulePath) + ');const fs=require("node:fs");' +
      'runOwnedProcess(process.execPath,["-e",' + JSON.stringify(f.script) + '],{killGraceMs:150}).then(r=>{' +
      'const pid=Number(fs.readFileSync(' + JSON.stringify(f.ready) + ',"utf8"));let live=false;try{process.kill(pid,0);live=true;' +
      'if(process.platform==="linux")live=fs.readFileSync("/proc/"+pid+"/stat","utf8").split(") ")[1][0]!=="Z";}catch{}' +
      'fs.writeFileSync(' + JSON.stringify(boundary) + ',JSON.stringify({r,live}));});';
    const host = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
    pids.add(host.pid!);
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => host.once("exit", (code, signal) => resolve({ code, signal })));
    await until(() => existsSync(f.ready));
    const grandchild = Number(readFileSync(f.ready, "utf8")); pids.add(grandchild);
    host.kill(signal);
    const result = await exited;
    expect(result.signal).toBe(signal);
    expect(running(grandchild)).toBe(false);
    const atBoundary = JSON.parse(readFileSync(boundary, "utf8"));
    expect(atBoundary.live).toBe(false);
    expect(atBoundary.r.stderr).toContain("Host shutdown");
  });

  it("fails boundedly and retains ownership when termination cannot be confirmed", async () => {
    const f = fixture(true);
    const dir = path.dirname(f.ready);
    const modulePath = path.join(dir, "owner.cjs");
    buildSync({ entryPoints: [path.resolve("src/lib/owned-process.ts")], outfile: modulePath, bundle: true, platform: "node", format: "cjs" });
    // Fault injection is confined to a disposable host; real children still run.
    const report = path.join(dir, "report");
    const script = 'const realKill=process.kill.bind(process);let probes=0,kills=0;' +
      'process.kill=(pid,sig)=>{if(pid<0&&sig===0){probes++;throw new Error("inspection denied");}if(pid<0&&sig==="SIGKILL")kills++;return realKill(pid,sig);};' +
      'const {runOwnedProcess,shutdownOwnedProcesses}=require(' + JSON.stringify(modulePath) + ');' +
      'runOwnedProcess(process.execPath,["-e",' + JSON.stringify(f.script) + '],{timeoutMs:400,killGraceMs:20,drainTimeoutMs:80}).then(async r=>{' +
      'let error="";try{await shutdownOwnedProcesses()}catch(e){error=e.message;}' +
      'require("node:fs").writeFileSync(' + JSON.stringify(report) + ',JSON.stringify({r,error,probes,kills}));});';
    const harness = path.join(dir, "harness.cjs"); writeFileSync(harness, script);
    const host = spawn(process.execPath, [harness], { stdio: "ignore" }); pids.add(host.pid!);
    const exited = new Promise<void>((resolve) => host.once("exit", () => resolve()));
    await until(() => existsSync(f.ready));
    pids.add(Number(readFileSync(f.ready, "utf8")));
    await exited;
    const result = JSON.parse(readFileSync(report, "utf8"));
    expect(result.r.ok).toBe(false);
    expect(result.r.stderr).toContain("Unable to confirm owned process termination before drain deadline");
    expect(result.r.stderr).toContain("inspection denied");
    expect(result.error).toContain("Unable to confirm");
    expect(result.probes).toBeGreaterThan(1);
    expect(result.kills).toBeGreaterThanOrEqual(2);
  });
  it("shutdown drains stubborn descendants and rejects new work", async () => {
    const f = fixture(true);
    const resultPromise = runOwnedProcess(process.execPath, ["-e", f.script], { killGraceMs: 150 });
    await until(() => existsSync(f.ready));
    const grandchild = Number(readFileSync(f.ready, "utf8")); pids.add(grandchild);
    await shutdownOwnedProcesses();
    expect((await resultPromise).stderr).toContain("Host shutdown");
    expect(running(grandchild)).toBe(false);
    expect((await runOwnedProcess("/not-a-real-command", [])).stderr).toContain("unavailable");
  });
});
