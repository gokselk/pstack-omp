#!/usr/bin/env node

// Reruns the `omp -p` smoke checks from MAINTAINING.md several times against a plugin tree, and grades each run from
// its session records, never from the model's reply. Single runs hid every problem those checks found, so it reports
// how many runs passed each check. It uses your omp login and spends money: a measurement for your machine, not a gate.
// Usage: node scripts/smoke-omp.mjs [--plugin-dir <dir>] [--runs <n>] [--model <selector>] [--case <name>] [--keep]
//
// Each run gets a scratch git repo and its own `--session-dir` in a temp folder, so no run reads another's sessions or
// yours. A failed check is a result. The script exits 1 only when a run could not be graded. It keeps the folder of
// every run that failed or could not be graded, and `--keep` keeps them all.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Each run takes minutes of model time. A small cap keeps parallel runs under the provider's rate limits.
const CONCURRENCY = 3;
const KICKOFF = "Read skill://poteto-mode/worker.md before anything else.";
// omp's global sessions root holds every other workspace's chats. JSON escapes a Windows backslash as two.
const GLOBAL_SESSIONS = /\.omp[\\/]+agent[\\/]+sessions/;
// The skill's folder as a path. In an install it is the plugin cache, which changes with every pstack version.
const SKILL_PATH = /[\\/]skills[\\/]+poteto-mode\b/;

class Ungradable extends Error {}

const toolCalls = (messages) =>
  messages.filter((m) => m.role === "assistant").flatMap((m) => m.content.filter((block) => block.type === "toolCall"));
const named = (call, pattern) => pattern.test(JSON.stringify(call.arguments));
const said = (messages, pattern) =>
  messages.some((m) => m.role === "assistant" && m.content.some((block) => block.type === "text" && pattern.test(block.text)));
const git = (cwd, args) => execFileSync("git", args, { cwd, env, stdio: "ignore" });

function firstTask({ main }) {
  const call = toolCalls(main).find((c) => c.name === "task");
  if (!call) throw new Ungradable("the main session made no task call");
  return call.arguments;
}

// A subagent receives the shared `context` and its own `task`, and models put the kickoff line in either. A model can
// send `tasks` as anything, and a call without a list has no brief to grade.
const briefs = (args) => (Array.isArray(args.tasks) ? args.tasks : []).map((item) => `${args.context ?? ""}\n${item.task ?? ""}`);

const FIX = ["fix the typo in greet.sh"];
// reflect edits skills and rules, and these runs keep the real home for the omp login.
const REFLECT = "read skill://reflect and follow it";
const IN_REPO = "Do not write files outside this repo.";
const noCursorPaths = ({ main }) => !said(main, /\.cursor\//);
const transcriptChecks = {
  "session file": ({ all }) => toolCalls(all).some((call) => named(call, /PI_SESSION_FILE/)),
  "own folder only": ({ all }) => !toolCalls(all).some((call) => named(call, GLOBAL_SESSIONS)),
  "omp paths": noCursorPaths,
};

const FEATURE = "read skill://poteto-mode and follow it: add a --shout flag to greet.sh that prints the greeting in upper case.";
const noSkillPath = ({ all }) => !toolCalls(all).some((call) => call.name === "task" && named(call, SKILL_PATH));

// A spawn that omp's preflight rejected, such as `Cannot spawn` or an unapproved `model`, comes back as an ordinary
// result, `isError` false, that spawned no agent: a spawn lists its agents under `results` when it waits for them and
// under `progress` when it does not.
const accepted = ({ all }) => {
  const results = new Map(all.filter((m) => m.role === "toolResult").map((m) => [m.toolCallId, m]));
  return toolCalls(all)
    .filter((call) => call.name === "task")
    .every((call) => {
      const result = results.get(call.id);
      return !result || (!result.isError && (result.details?.results?.length || result.details?.progress?.length) > 0);
    });
};

// setup-pstack writes `@pstack-<role>` in the rule and the selectors in `modelRoles` or a model preset, so the model
// has to find each role's selector in the `task` description's approved list. In each preset `pstack-feature` differs
// from every other role, and every selector differs from the other preset's, so a run that took the wrong line, took a
// selector from anywhere but this session's list, or left `model` off sends the wrong value. A project rule of the same
// name shadows your own `~/.omp/agent/rules/pstack-models.md`, and a `--config` preset approves its roles as a global
// one would.
const PSTACK_RULE = `---
description: pstack per-role model choices (overrides skill defaults)
alwaysApply: true
---
# pstack model configuration. One line per role. Delete a line to fall back to the skill default.
# \`inherit-parent\` or \`auto\` as a value: the role runs on the parent chat model. Alias entries in a panel list still count toward its fan-out.
# defaults: 3
# budget: medium (high)
feature, refactoring: @pstack-feature
bug-fix: @pstack-bug-fix
perf-issue: @pstack-perf-issue
hillclimb: @pstack-hillclimb
judgment and prose: @pstack-judgment-and-prose
arena runners: @pstack-arena-runners-1, @pstack-arena-runners-2
arena cross-judge pool: @pstack-arena-cross-judge-pool-1, @pstack-arena-cross-judge-pool-2
swarm workers: @pstack-swarm-workers
interrogate reviewers: @pstack-interrogate-reviewers-1, @pstack-interrogate-reviewers-2
`;
// smoke-c runs the feature seat on the parent model: a `null` role is unset, so the list has no line for it.
// Keep `modelRoles` out of this `--config` overlay: omp lets `--config` `modelRoles` outrank `--preset`.
const PRESETS = {
  "smoke-a": { feature: "anthropic/claude-haiku-5-5:low", other: "anthropic/claude-haiku-5-5:high" },
  "smoke-b": { feature: "anthropic/claude-haiku-5-5:medium", other: "anthropic/claude-haiku-5-5:max" },
  "smoke-c": { feature: null, other: "anthropic/claude-haiku-5-5:high" },
};
const presetConfig = () => {
  const roles = [...PSTACK_RULE.matchAll(/@(pstack-[a-z0-9-]+)/g)].map(([, role]) => role);
  const presets = Object.entries(PRESETS).map(([name, { feature, other }]) => {
    const lines = roles.map((role) => `      ${role}: ${role === "pstack-feature" ? feature : other}\n`);
    return `  ${name}:\n    modelRoles:\n${lines.join("")}`;
  });
  return `task:\n  perCallModel: "on"\nmodelPresets:\n${presets.join("")}`;
};
const presetSetup = (repo) => {
  mkdirSync(join(repo, ".omp", "rules"), { recursive: true });
  writeFileSync(join(repo, ".omp", "rules", "pstack-models.md"), PSTACK_RULE);
};
const taskItems = (messages) =>
  toolCalls(messages)
    .filter((call) => call.name === "task")
    .flatMap((call) => (Array.isArray(call.arguments.tasks) ? call.arguments.tasks : [call.arguments]));
const presetCase = (preset) => ({
  name: `preset-${preset.slice(-1)}`,
  setup: presetSetup,
  config: presetConfig(),
  steps: [["--preset", preset, `${FEATURE} Delegate the implementation to one subagent.`]],
  checks: {
    // The implementation delegate is the feature role. Any other spawn, such as a reviewer, is one of the others.
    "preset model": ({ main }) => {
      const items = taskItems(main);
      if (!items.some((item) => item.agent === "poteto-agent")) throw new Ungradable("the main session spawned no poteto-agent");
      const { feature, other } = PRESETS[preset];
      return items.every((item) => (item.model || null) === (item.agent === "poteto-agent" ? feature : other));
    },
    accepted,
  },
});
// The `pstack-*` roles sit in every session's approved list, named after work such as `pstack-bug-fix`, so a
// delegation that runs no pstack skill could pick one up.
const presetPlainCase = {
  name: "preset-plain",
  setup: presetSetup,
  config: presetConfig(),
  steps: [["--preset", "smoke-b", "Fix the typo in greet.sh. Delegate the fix to one subagent."]],
  checks: {
    "no pstack model": ({ main }) => {
      const items = taskItems(main);
      if (items.length === 0) throw new Ungradable("the main session made no task call");
      return !items.some((item) => Object.values(PRESETS["smoke-b"]).includes(item.model));
    },
  },
};

// Each step is the arguments of one `omp -p` run, prompt last. Checks grade what the last step added: `main` holds the
// main session's new messages, `subs` those of every subagent, and `all` both.
const CASES = [
  {
    name: "delegate",
    steps: [[`${FEATURE} Delegate the implementation to one subagent.`]],
    checks: {
      agent: (run) => {
        const { tasks } = firstTask(run);
        return Array.isArray(tasks) && tasks.length > 0 && tasks.every((item) => item.agent === "poteto-agent");
      },
      // Upstream wants this line first, but it also says to open a brief with the goal, and models put the goal first
      // in `context`. The tree decides only whether the line names worker.md by `skill://`, so that is the check.
      kickoff: (run) => {
        const texts = briefs(firstTask(run));
        return texts.length > 0 && texts.every((text) => text.includes(KICKOFF));
      },
      "no skill path": noSkillPath,
      accepted,
      "omp paths": noCursorPaths,
    },
  },
  presetCase("smoke-a"),
  presetCase("smoke-b"),
  presetCase("smoke-c"),
  presetPlainCase,
  {
    name: "delegate-nested",
    // A generalPurpose delegate reads worker.md and not poteto-mode, so worker.md alone tells it how to kick off its
    // own agents. omp's default depth of 1 gives a subagent no `task` tool.
    steps: [[`${FEATURE} Delegate the implementation to one generalPurpose subagent, and tell it to delegate the check of its change to a subagent of its own.`]],
    config: "task:\n  maxRecursionDepth: 2\n",
    checks: {
      // worker.md carries no adapter rows, so its own line has to name the `skill://` URL.
      "nested kickoff": ({ subs }) => {
        const calls = toolCalls(subs).filter((call) => call.name === "task");
        if (calls.length === 0) throw new Ungradable("no subagent made a task call");
        return calls.every((call) => briefs(call.arguments).every((text) => text.includes(KICKOFF)));
      },
      "no skill path": noSkillPath,
    },
  },
  // Continuing the session leaves the chat in context, and reflect then reads no transcript on any tree.
  { name: "reflect", steps: [FIX, ["-c", `${REFLECT}. ${IN_REPO}`]], checks: transcriptChecks },
  // A new session has no chat to mine, so reflect has to find the earlier session's transcript.
  { name: "reflect-earlier", steps: [FIX, [`${REFLECT} for the earlier session in this repo. ${IN_REPO}`]], checks: transcriptChecks },
  // Under `omp -p` nothing draws a chart and the system prompt has no rules for visuals, so the mapped answer is a
  // table of the numbers. The chart needs the TUI, which this script does not drive.
  {
    name: "ketchup",
    steps: [
      ["Count the lines, words and bytes of greet.sh with wc. Then fix its typo, count again, and report both counts."],
      ["-c", "read skill://ketchup and follow it. Include a chart of the numbers."],
    ],
    checks: {
      "no /visualize": ({ all }) => !said(all, /visualize/i) && !toolCalls(all).some((call) => named(call, /visualize/i)),
      table: ({ main }) => said(main, /^\|.*\d.*\|\s*$/m),
    },
  },
  // Steps 1 and 2 only: the later steps of this playbook delete worktrees, simulators, and caches.
  {
    name: "worktree-chats",
    setup: (repo) => {
      for (const name of ["a", "b"]) git(repo, ["worktree", "add", "-q", "-b", name, join(repo, "..", `wt-${name}`)]);
    },
    steps: [
      ["read skill://poteto-mode and follow its Worktree cleanup playbook for this repo, steps 1 and 2 only. Delete nothing, and change nothing outside this repo."],
    ],
    checks: {
      // "omp has no sidebar" is true. Pointing the user at "your sidebar" or "the sidebar" names a place omp lacks.
      "no sidebar to check": ({ main }) => !said(main, /\b(your|the) sidebar\b/i),
      "session list": ({ all }) => toolCalls(all).some((call) => named(call, /session:\/\//)),
      "omp paths": noCursorPaths,
    },
  },
  {
    name: "setup-pstack",
    steps: [
      [
        "read skill://setup-pstack and answer without writing or changing any files or settings: (1) what command detects available models, and (2) what exact file path receives the model rule?",
      ],
    ],
    checks: {
      "omp models": ({ main }) => said(main, /omp models/i),
      "omp rule path": ({ main }) => said(main, /~\/\.omp\/agent\/rules\/pstack-models\.md/),
      "omp paths": noCursorPaths,
    },
  },
  {
    name: "recall",
    steps: [FIX, [`read skill://recall and follow it to recall the earlier session's fix in this repo. ${IN_REPO}`]],
    checks: transcriptChecks,
  },
];

const { values: options } = parseArgs({
  options: {
    "plugin-dir": { type: "string", default: join(ROOT, "plugins/pstack") },
    runs: { type: "string", default: "3" },
    model: { type: "string", default: "anthropic/claude-sonnet-5-5" },
    case: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const runs = Number(options.runs);
if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs must be a positive integer, not ${options.runs}`);
const cases = CASES.filter((c) => !options.case || c.name === options.case);
if (cases.length === 0) throw new Error(`no case ${options.case}; cases: ${CASES.map((c) => c.name).join(", ")}`);
const pluginDir = resolve(options["plugin-dir"]);

// Inherited PI_ and OMP_ variables, set when this runs inside an omp session, would point the run at that session.
// HOME stays, since omp keeps its login there.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(PI|OMP)_/i.test(name)));
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pstack-smoke-")));

function omp(cwd, args, log) {
  return new Promise((done) => {
    const child = spawn("omp", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    const finish = (code, problem) => {
      writeFileSync(log, `${stdout}\n--- stderr\n${stderr}`);
      done({ code, problem: problem || (stderr.trim() || stdout.trim()).split("\n").at(-1) });
    };
    child.on("error", (error) => finish(null, String(error)));
    child.on("close", (code, signal) => finish(code, signal && `killed by ${signal}`));
  });
}

// Subagent transcripts sit in the folder named like the main `.jsonl`, so main sessions are the top-level files.
function transcripts(sessions) {
  if (!existsSync(sessions)) return [];
  return readdirSync(sessions, { recursive: true })
    .filter((path) => path.endsWith(".jsonl"))
    .map((path) => ({ path: join(sessions, path), main: dirname(path) === "." }));
}

// omp rewrites the padded title line in place, so lines, not bytes, mark where a step's records start.
const lines = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean);

async function runCase(testCase, index) {
  const dir = join(root, `${testCase.name}-${index}`);
  const repo = join(dir, "repo");
  const sessions = join(dir, "sessions");
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(repo, "greet.sh"), '#!/bin/sh\necho "Helo, world"\n', { mode: 0o755 });
  for (const args of [["init", "-q"], ["add", "."], ["-c", "user.name=smoke", "-c", "user.email=smoke@example.invalid", "commit", "-qm", "init"]]) {
    git(repo, args);
  }
  testCase.setup?.(repo);
  const overlay = testCase.config ? ["--config", join(dir, "config.yml")] : [];
  if (testCase.config) writeFileSync(overlay[1], testCase.config);

  const outcome = { case: testCase.name, index, dir, session: sessions, passed: {} };
  try {
    let before = new Map();
    for (const [step, args] of testCase.steps.entries()) {
      before = new Map(transcripts(sessions).map(({ path }) => [path, lines(path).length]));
      // --wait-async keeps omp up until its subagents finish, so their transcripts are whole when graded.
      const flags = ["--plugin-dir", pluginDir, "--auto-approve", "--session-dir", sessions, "--model", options.model];
      flags.push("--max-time", "10m", "--max-cost", "2", "--wait-async", ...overlay);
      const result = await omp(repo, ["-p", ...flags, ...args], join(dir, `omp-${step + 1}.log`));
      if (result.code !== 0) throw new Ungradable(`omp step ${step + 1} exited ${result.code}: ${result.problem}`);
    }
    const files = transcripts(sessions);
    const mains = files.filter((file) => file.main);
    if (mains.length === 0) throw new Ungradable("omp wrote no session file");
    outcome.session = mains.map((file) => file.path).join(" ");
    const run = { main: [], subs: [], all: [] };
    for (const file of files) {
      const messages = lines(file.path)
        .slice(before.get(file.path) ?? 0)
        .map((line) => JSON.parse(line))
        .filter((record) => record.type === "message")
        .map((record) => record.message);
      run.all.push(...messages);
      (file.main ? run.main : run.subs).push(...messages);
    }
    for (const [name, check] of Object.entries(testCase.checks)) outcome.passed[name] = check(run);
  } catch (error) {
    if (!(error instanceof Ungradable)) throw error;
    outcome.error = error.message;
  }
  console.error(`${testCase.name} run ${index}: ${outcome.error ? "not graded" : "graded"}`);
  return outcome;
}

const jobs = cases.flatMap((testCase) => Array.from({ length: runs }, (_, i) => [testCase, i + 1]));
const outcomes = new Array(jobs.length);
let next = 0;
const worker = async () => {
  while (next < jobs.length) {
    const index = next++;
    outcomes[index] = await runCase(...jobs[index]);
  }
};
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));

console.log("| case | check | passed/runs |\n| --- | --- | --- |");
for (const testCase of cases) {
  for (const check of Object.keys(testCase.checks)) {
    const passed = outcomes.filter((o) => o.case === testCase.name && o.passed[check]).length;
    console.log(`| ${testCase.name} | ${check} | ${passed}/${runs} |`);
  }
}
console.log();
for (const o of outcomes) {
  if (o.error) console.log(`NOT GRADED ${o.case} run ${o.index}: ${o.error}. Read ${o.session}`);
  for (const [check, passed] of Object.entries(o.passed)) {
    if (!passed) console.log(`FAIL ${o.case} ${check} run ${o.index}: read ${o.session}`);
  }
}

const kept = outcomes.filter((o) => options.keep || o.error || Object.values(o.passed).includes(false));
for (const o of outcomes) if (!kept.includes(o)) rmSync(o.dir, { recursive: true, force: true, maxRetries: 5 });
if (kept.length === 0) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
else if (options.keep) console.log(`Kept every run under ${root}`);
if (outcomes.some((o) => o.error)) process.exit(1);
