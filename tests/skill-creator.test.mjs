// skill-creator's Python scripts, run as its SKILL.md runs them: `python -m scripts.<name>` from the skill-creator
// folder, under omp's shell and the OS's bash. Each test works on a scratch copy, so Python's caches never land in the
// plugin.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { inflateRawSync } from "node:zlib";
import { missing, scratch, SHELLS } from "./tools.mjs";

const SOURCE = resolve("plugins/pstack/skills/skill-creator");
const DESCRIPTION = "Packs release notes — fast, and checks them first.";

// Python on Windows outside UTF-8 mode reads and writes files in the ANSI code page, which turned an em dash into
// "â€”". The tests that check text turn UTF-8 mode off so the scripts' own encoding is what counts.
const UTF8_OFF = { PYTHONUTF8: "0", PYTHONIOENCODING: "" };

// SKILL.md says `python`; Linux and macOS may have only `python3`.
const PYTHON = ["python", "python3"].find(
  (cmd) => spawnSync(cmd, ["-c", "import sys; sys.exit(sys.version_info < (3, 10))"], { stdio: "ignore" }).status === 0,
);

// quick_validate, and package_skill through it, need PyYAML. SKILL.md runs them with `uv run --with pyyaml`, which
// installs nothing into the user's Python, so these tests use uv and no PyYAML of their own.
const skip = missing("omp", "uv", ...(PYTHON ? [] : ["python3"]));

let dir;
let creator;

before(() => {
  if (skip) return;
  dir = scratch("skill-creator");
  creator = join(dir, "skill-creator");
  cpSync(SOURCE, creator, { recursive: true });
});

after(() => {
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

// A skill folder in a fresh case folder, so the cases of both shells never share files.
function skill(name, frontmatter, files = {}) {
  const path = join(mkdtempSync(join(dir, "case-")), name);
  mkdirSync(path);
  writeFileSync(join(path, "SKILL.md"), `---\n${frontmatter}\n---\n\n# ${name}\n\nBody.\n`);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(path, file, ".."), { recursive: true });
    writeFileSync(join(path, file), text);
  }
  return path;
}

// The entries of a zip file, by name, read with node builtins only.
function unzip(file) {
  const buf = readFileSync(file);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const entries = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
    const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(data, data + size);
    entries.set(name, method === 8 ? inflateRawSync(raw) : raw);
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return entries;
}

// An iteration folder of a skill-creator workspace with one eval: its eval_metadata.json and the given files.
function iteration(files) {
  const path = join(mkdtempSync(join(dir, "case-")), "notes-skill-workspace", "iteration-1");
  const evalDir = join(path, "eval-0-pack-notes");
  files["eval_metadata.json"] = JSON.stringify({ eval_id: 0, prompt: "pack my notes", assertions: [] });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(evalDir, file, ".."), { recursive: true });
    writeFileSync(join(evalDir, file), text);
  }
  return path;
}

for (const shell of SHELLS) {
  const run = (args, env) => shell.run(`${PYTHON} -m scripts.${args}`, { cwd: creator, env });
  const runWithYaml = (args) => shell.run(`uv run --no-project --with pyyaml python -m scripts.${args}`, { cwd: creator });

  test(`quick_validate accepts a well-formed skill (${shell.name})`, { skip }, () => {
    const path = skill("valid-skill", `name: valid-skill\ndescription: ${DESCRIPTION}`);
    const { code, output } = runWithYaml(`quick_validate '${path}'`);
    assert.equal(code, 0, output);
    assert.match(output, /Skill is valid!/);
  });

  test(`quick_validate rejects a name that is not kebab-case (${shell.name})`, { skip }, () => {
    const path = skill("bad-name", `name: Bad_Name\ndescription: ${DESCRIPTION}`);
    const { code, output } = runWithYaml(`quick_validate '${path}'`);
    assert.equal(code, 1, output);
    assert.match(output, /kebab-case/);
  });

  // pstack's skills hide themselves from the model's catalog with a field omp reads, outside the Agent Skills set.
  test(`quick_validate accepts omp's fields and rejects unknown ones (${shell.name})`, { skip }, () => {
    const omp = skill("hidden-skill", `name: hidden-skill\ndescription: ${DESCRIPTION}\ndisable-model-invocation: true`);
    const accepted = runWithYaml(`quick_validate '${omp}'`);
    assert.equal(accepted.code, 0, accepted.output);
    const typo = skill("typo-skill", `name: typo-skill\ndescription: ${DESCRIPTION}\ndisable-model-invocaton: true`);
    const rejected = runWithYaml(`quick_validate '${typo}'`);
    assert.equal(rejected.code, 1, rejected.output);
    assert.match(rejected.output, /Unexpected key\(s\) in SKILL\.md frontmatter: disable-model-invocaton/);
  });

  // Its progress lines carry emoji, which a pipe in Windows' ANSI code page cannot encode.
  test(`package_skill zips the skill without evals or build artifacts (${shell.name})`, { skip }, () => {
    const path = skill("notes-skill", `name: notes-skill\ndescription: ${DESCRIPTION}`, {
      "references/guide.md": "# Guide\n",
      "evals/evals.json": "[]\n",
      "scripts/__pycache__/tool.cpython-313.pyc": "x",
      "scripts/stale.pyc": "x",
      "scripts/node_modules/dep/index.js": "x",
      ".DS_Store": "x",
    });
    const out = join(path, "..", "dist");
    const { code, output } = runWithYaml(`package_skill '${path}' '${out}'`);
    assert.equal(code, 0, output);
    assert.match(output, /✅ Successfully packaged skill/);

    const entries = unzip(join(out, "notes-skill.skill"));
    assert.deepEqual([...entries.keys()].sort(), ["notes-skill/SKILL.md", "notes-skill/references/guide.md"]);
    assert.deepEqual(entries.get("notes-skill/SKILL.md"), readFileSync(join(path, "SKILL.md")));
  });

  test(`package_skill refuses an invalid skill and writes no package (${shell.name})`, { skip }, () => {
    const path = skill("no-description", "name: no-description");
    const out = join(path, "..", "dist");
    const { code, output } = runWithYaml(`package_skill '${path}' '${out}'`);
    assert.equal(code, 1, output);
    assert.match(output, /Validation failed/);
    assert.equal(existsSync(join(out, "no-description.skill")), false);
  });

  test(`generate_report keeps an em dash in a description through JSON and HTML (${shell.name})`, { skip }, () => {
    const work = mkdtempSync(join(dir, "case-"));
    const results = join(work, "results.json");
    const report = join(work, "report.html");
    const query = { query: "pack my notes", should_trigger: true, triggers: 3, runs: 3, pass: true };
    writeFileSync(
      results,
      JSON.stringify({
        original_description: DESCRIPTION,
        best_description: DESCRIPTION,
        iterations_run: 1,
        history: [{ iteration: 1, description: DESCRIPTION, train_passed: 1, train_total: 1, train_results: [query] }],
      }),
    );
    const { code, output } = run(`generate_report '${results}' -o '${report}' --skill-name notes-skill`, UTF8_OFF);
    assert.equal(code, 0, output);

    const html = readFileSync(report, "utf8");
    assert.ok(html.includes(`<td class="description">${DESCRIPTION}</td>`), html);
    assert.equal(html.includes("â€”"), false);
  });

  // aggregate_benchmark reads `<config>/run-<N>/grading.json`, or `<config>/grading.json` for SKILL.md's one run per
  // configuration. A run's pass rate is its share of two expectations, so the pass rates [1, 0.5] and [0.5, 0] give
  // means 0.75 and 0.25, each with a sample stddev of 0.3536.
  const PASS_RATES = { with_skill: [1, 0.5], without_skill: [0.5, 0] };

  test(`aggregate_benchmark turns an iteration's gradings into benchmark.json and .md (${shell.name})`, { skip }, () => {
    const gradings = Object.entries(PASS_RATES).flatMap(([config, rates]) =>
      rates.map((rate, i) => [
        `${config}/run-${i + 1}/grading.json`,
        JSON.stringify({
          summary: { pass_rate: rate, passed: rate * 2, failed: 2 - rate * 2, total: 2 },
          expectations: [{ text: DESCRIPTION, passed: rate > 0, evidence: "notes.md" }],
        }),
      ]),
    );
    const path = iteration(Object.fromEntries(gradings));
    const name = "café-notes";
    const { code, output } = run(`aggregate_benchmark '${path}' --skill-name '${name}'`, UTF8_OFF);
    assert.equal(code, 0, output);
    assert.match(output, /With Skill: 75\.0% pass rate/);

    const benchmark = JSON.parse(readFileSync(join(path, "benchmark.json"), "utf8"));
    assert.equal(benchmark.metadata.skill_name, name);
    assert.deepEqual(benchmark.run_summary.with_skill.pass_rate, { mean: 0.75, stddev: 0.3536, min: 0.5, max: 1 });
    assert.deepEqual(benchmark.run_summary.without_skill.pass_rate, { mean: 0.25, stddev: 0.3536, min: 0, max: 0.5 });
    assert.equal(benchmark.run_summary.delta.pass_rate, "+0.50");
    assert.deepEqual(
      benchmark.runs.map((r) => [r.configuration, r.result.pass_rate, r.expectations[0].text]),
      Object.entries(PASS_RATES).flatMap(([config, rates]) => rates.map((rate) => [config, rate, DESCRIPTION])),
    );

    const markdown = readFileSync(join(path, "benchmark.md"), "utf8");
    assert.equal(markdown.split(/\r?\n/)[0], `# Skill Benchmark: ${name}`, markdown);
    assert.ok(markdown.includes("| Pass Rate | 75% ± 35% | 25% ± 35% | +0.50 |"), markdown);
  });

  // SKILL.md saves one run per configuration, with grading.json beside `outputs/` in the configuration folder.
  test(`aggregate_benchmark reads SKILL.md's one run per configuration (${shell.name})`, { skip }, () => {
    const grading = (rate) =>
      JSON.stringify({ summary: { pass_rate: rate, passed: rate * 2, failed: 2 - rate * 2, total: 2 }, expectations: [] });
    const path = iteration({
      "with_skill/outputs/notes.md": "notes",
      "with_skill/grading.json": grading(1),
      "without_skill/outputs/notes.md": "notes",
      "without_skill/grading.json": grading(0.5),
    });
    const { code, output } = run(`aggregate_benchmark '${path}' --skill-name notes-skill`);
    assert.equal(code, 0, output);
    const benchmark = JSON.parse(readFileSync(join(path, "benchmark.json"), "utf8"));
    assert.deepEqual(benchmark.run_summary.with_skill.pass_rate, { mean: 1, stddev: 0, min: 1, max: 1 });
    assert.deepEqual(benchmark.run_summary.without_skill.pass_rate, { mean: 0.5, stddev: 0, min: 0.5, max: 0.5 });
    assert.equal(benchmark.run_summary.delta.pass_rate, "+0.50");
  });

  // SKILL.md saves each configuration's outputs to `<config>/outputs/`. A viewer that started a server instead would
  // never exit, and the shell's timeout would fail the run.
  test(`generate_review --static writes a viewer that embeds every run's outputs (${shell.name})`, { skip }, () => {
    const notes = `# Release notes\n\n${DESCRIPTION}\n`;
    const path = iteration({ "with_skill/outputs/notes.md": notes, "without_skill/outputs/notes.md": notes });
    const html = join(path, "..", "review.html");
    const { code, output } = shell.run(
      `${PYTHON} eval-viewer/generate_review.py '${path}' --skill-name notes-skill --static '${html}'`,
      { cwd: creator, env: UTF8_OFF },
    );
    assert.equal(code, 0, output);

    const data = JSON.parse(readFileSync(html, "utf8").match(/const EMBEDDED_DATA = (.*);$/m)[1]);
    assert.equal(data.skill_name, "notes-skill");
    const shown = ["pack my notes", [{ name: "notes.md", type: "text", content: notes }]];
    assert.deepEqual(
      data.runs.map((r) => [r.prompt, r.outputs]),
      [shown, shown],
    );
  });

  // With several runs per configuration, each run's outputs sit in `<config>/run-<N>/outputs/`, two folders below the
  // eval_metadata.json that holds the prompt.
  test(`generate_review --static finds the prompt of a run in a run-N folder (${shell.name})`, { skip }, () => {
    const path = iteration({ "with_skill/run-1/outputs/notes.md": "notes", "without_skill/run-1/outputs/notes.md": "notes" });
    const html = join(path, "..", "review.html");
    const { code, output } = shell.run(`${PYTHON} eval-viewer/generate_review.py '${path}' --static '${html}'`, {
      cwd: creator,
    });
    assert.equal(code, 0, output);
    const data = JSON.parse(readFileSync(html, "utf8").match(/const EMBEDDED_DATA = (.*);$/m)[1]);
    assert.deepEqual(
      data.runs.map((r) => r.prompt),
      ["pack my notes", "pack my notes"],
    );
  });

  // These call `omp -p` with a model, so only their start-up runs here. An import this OS lacks fails it.
  for (const script of ["run_eval", "improve_description", "run_loop"]) {
    test(`${script} starts and prints its usage (${shell.name})`, { skip }, () => {
      const { code, output } = run(`${script} --help`);
      assert.equal(code, 0, output);
      assert.match(output, new RegExp(`usage: .*${script}`));
      assert.match(output, /--skill-path/);
    });
  }
}
