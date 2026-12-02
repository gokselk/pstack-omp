// poteto-mode's `scripts/watch-pr/watch-pr`: upstream's bun suite, and the watcher started the way the babysit and
// shipping playbooks start it, from a fresh copy with no node_modules, as the plugin cache holds it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { missing, ompBash, POSIX_SUITE, scratch, SHELLS } from "./tools.mjs";

const SCRIPTS = "plugins/pstack/skills/poteto-mode/scripts";
const tail = (text) => text.slice(-4000);

function copyScripts(prefix) {
  const skill = scratch(prefix);
  cpSync(SCRIPTS, join(skill, "scripts"), { recursive: true, filter: (from) => !/node_modules/.test(from) });
  return skill;
}

// The CLI tests below cover watch-pr on Windows.
test("upstream's watch-pr suite passes", { skip: POSIX_SUITE || missing("bun") }, (t) => {
  const skill = copyScripts("watch-pr-suite");
  t.after(() => rmSync(skill, { recursive: true, force: true }));
  const cwd = join(skill, "scripts");
  const bun = (...args) => {
    const r = spawnSync("bun", args, { cwd, encoding: "utf8", timeout: 600_000 });
    return { code: r.status, output: `${r.stdout}${r.stderr}` };
  };
  const install = bun("install", "--frozen-lockfile");
  assert.equal(install.code, 0, tail(install.output));
  const suite = bun("test", "watch-pr");
  assert.equal(suite.code, 0, tail(suite.output));
});

// The playbooks start the watcher directly. Its patched `#!/bin/sh` line is what lets omp's shell on Windows run it
// (MAINTAINING.md, patches), so that invocation stays asserted on every OS.
const INVOCATIONS = [
  { name: "bun scripts/watch-pr/watch-pr", prefix: "bun " },
  { name: "scripts/watch-pr/watch-pr", prefix: "" },
];

describe("watch-pr started as the playbooks start it", { skip: missing("bun") }, () => {
  let skill;
  before(() => {
    skill = copyScripts("watch-pr-cli");
  });
  after(() => rmSync(skill, { recursive: true, force: true }));

  for (const shell of SHELLS)
    for (const { name, prefix } of INVOCATIONS) {
      const options = { skip: shell.run === ompBash && missing("omp") };

      test(`${name} --help prints usage (${shell.name})`, options, () => {
        const r = shell.run(`${prefix}scripts/watch-pr/watch-pr --help`, { cwd: skill });
        assert.equal(r.code, 0, tail(r.output));
        assert.match(r.output, /^Usage: watch-pr \[options\]$/m);
        assert.match(r.output, /--queued-stack/);
        assert.ok(existsSync(join(skill, "scripts/node_modules/commander/package.json")), tail(r.output));
      });

      test(`${name} rejects --stack-prs without --queued-stack with exit 64 (${shell.name})`, options, () => {
        const r = shell.run(`${prefix}scripts/watch-pr/watch-pr --stack-prs 1`, { cwd: skill });
        assert.equal(r.code, 64, tail(r.output));
        assert.match(r.output, /error: --stack-prs requires --queued-stack/);
      });
    }
});
