// Shared by the tests in this folder. Run them with `node --test tests/` from the repository root.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// A test that needs a tool skips when the tool is missing on a maintainer's machine. In CI the workflow installs
// every tool, so a missing one fails the run instead of skipping silently. Use it as `{ skip: missing("omp") }`.
export function missing(...tools) {
  const absent = tools.filter((tool) => spawnSync(tool, ["--version"], { stdio: "ignore" }).error);
  if (absent.length === 0) return false;
  if (process.env.CI) throw new Error(`CI must install ${absent.join(", ")}`);
  return `needs ${absent.join(", ")} on PATH`;
}

export const scratch = (prefix) => realpathSync.native(mkdtempSync(join(tmpdir(), `pstack-${prefix}-`)));

// Upstream's own test suites fake tools with `#!` scripts and send POSIX signals, which Windows cannot run, so they run
// on Linux and macOS. On Windows, our tests run each script the way users start it instead.
export const POSIX_SUITE = process.platform === "win32" && "upstream's test harness is POSIX-only";

// Both shells return `{ code, output }`, with stderr merged into `output` in order, because omp's bash tool merges
// them too. `home` replaces HOME and USERPROFILE, `env` adds variables, and inherited PI_ and OMP_ variables are
// dropped so omp cannot reach the real config.

// Runs a command line the way the agent's `bash` tool does: omp's RPC `bash` command goes through the same
// executeBash path, with its in-process coreutils and its Windows Python UTF-8 defaults. `omp bash -c` is not that
// path: on Windows it resolves `sort` to system32's. RPC mode starts only with a model configured, so it gets a dummy
// API key; no model is ever called. Without `home`, omp runs in one scratch home shared by this test file's calls.
export function ompBash(command, { cwd, home = sharedOmpHome(), env = {} } = {}) {
  const request = `${JSON.stringify({ id: "pstack-test", type: "bash", command })}\n`;
  // omp leaves a cwd equal to home for a temp dir unless told otherwise, and tests may run in their scratch home.
  const { stdout } = run("omp", ["--mode", "rpc", "--no-session", "--allow-home"], {
    cwd,
    home,
    env: { ANTHROPIC_API_KEY: "unused", ...env },
    input: request,
  });
  const line = stdout.split("\n").find((frame) => frame.includes('"id":"pstack-test"'));
  if (!line) throw new Error(`omp --mode rpc answered no bash response:\n${stdout.slice(-2000)}`);
  const { success, error, data } = JSON.parse(line);
  if (!success) throw new Error(`omp --mode rpc bash failed: ${error}`);
  if (data.truncated) throw new Error(`omp truncated the output of: ${command}`);
  return { code: data.exitCode, output: data.output };
}

// omp starts a daemon in its home that outlives each call by a few seconds, and on Windows it holds files there
// until it exits. Remove a home omp ran in with this.
export const removeOmpHome = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });

let ompHome;
function sharedOmpHome() {
  if (!ompHome) {
    ompHome = scratch("omp-home");
    process.on("exit", () => removeOmpHome(ompHome));
  }
  return ompHome;
}

// Runs a command line through the OS's own bash: Git Bash on Windows, which omp's `shellPath` can point at, and
// /bin/bash elsewhere, which is bash 3.2 on macOS. `bash` on a Windows PATH can be WSL's, so Git Bash is found from
// git itself. A plain terminal has none of the Python UTF-8 variables omp's shell adds, so a run started from omp drops
// them unless `env` sets them.
export function nativeBash(command, { env = {}, ...options } = {}) {
  const unset = { PYTHONUTF8: undefined, PYTHONIOENCODING: undefined };
  const { code, stdout } = run(NATIVE_BASH, ["-c", `exec 2>&1\n${command}`], { ...options, env: { ...unset, ...env } });
  return { code, output: stdout };
}

// Shell scripts run under both: `for (const shell of SHELLS) test(`... (${shell.name})`, () => shell.run(...))`.
export const SHELLS = [
  { name: "omp bash", run: ompBash },
  { name: "native bash", run: nativeBash },
];

const NATIVE_BASH =
  process.platform === "win32"
    ? join(dirname(dirname(dirname(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim()))), "bin", "bash.exe")
    : "/bin/bash";

function run(file, args, { cwd, home, env = {}, input } = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(PI|OMP)_/i.test(name)));
  const homeEnv = home ? { HOME: home, USERPROFILE: home } : {};
  const result = spawnSync(file, args, {
    cwd,
    env: { ...base, ...homeEnv, ...env },
    input,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout };
}
