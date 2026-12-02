// Every file the plugin ships with a `#!` line is a script someone runs, so each one names the test that runs it. A
// script upstream adds, renames, or drops fails here until this list names its test.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const TREE = "plugins/pstack";

const SCRIPTS = {
  "skills/poteto-mode/scripts/watch-pr/watch-pr": "watch-pr.test.mjs",
  "skills/poteto-mode/scripts/worktree-audit.sh": "worktree-audit.test.mjs",
  "skills/show-me-your-work/scripts/log.sh": "log-sh.test.mjs",
  "skills/skill-creator/eval-viewer/generate_review.py": "skill-creator.test.mjs",
  "skills/skill-creator/scripts/aggregate_benchmark.py": "skill-creator.test.mjs",
  "skills/skill-creator/scripts/generate_report.py": "skill-creator.test.mjs",
  "skills/skill-creator/scripts/improve_description.py": "skill-creator.test.mjs",
  "skills/skill-creator/scripts/package_skill.py": "skill-creator.test.mjs",
  "skills/skill-creator/scripts/quick_validate.py": "skill-creator.test.mjs",
  "skills/skill-creator/scripts/run_eval.py": "skill-creator.test.mjs",
  "skills/skill-creator/scripts/run_loop.py": "skill-creator.test.mjs",
  "skills/statechart/scripts/statechart": "statechart.test.mjs",
  "skills/statechart/scripts/statechart.ts": "statechart.test.mjs",
  "skills/statechart/scripts/test/java.ts": "statechart.test.mjs",
};

test("every script the plugin ships names the test that runs it", () => {
  const shipped = readdirSync(TREE, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && readFileSync(join(entry.parentPath, entry.name)).subarray(0, 2).toString() === "#!")
    .map((entry) => join(entry.parentPath, entry.name).slice(TREE.length + 1).replaceAll("\\", "/"))
    .sort();
  assert.deepEqual(shipped, Object.keys(SCRIPTS).sort(), "Add a test for each new script and list it in SCRIPTS");
  const tests = new Set(readdirSync("tests"));
  for (const [script, file] of Object.entries(SCRIPTS)) assert.ok(tests.has(file), `${script} names missing tests/${file}`);
});
