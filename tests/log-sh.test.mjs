// show-me-your-work's `scripts/log.sh`, run the way its SKILL.md gives it, under omp's shell and the OS's own bash.

import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { missing, ompBash, scratch, SHELLS } from "./tools.mjs";

const LOG_SH = resolve("plugins/pstack/skills/show-me-your-work/scripts/log.sh").replaceAll("\\", "/");
const HEADER = "ts\tphase\tdecision\twhy\tevidence\tresult";

for (const shell of SHELLS) {
  describe(`log.sh (${shell.name})`, { skip: shell.run === ompBash && missing("omp") }, () => {
    let dir;
    before(() => {
      dir = scratch("log-sh");
    });
    after(() => rmSync(dir, { recursive: true, force: true }));

    // Arguments travel in environment variables, so `"$LOG_ARG1"` reaches the script with every byte intact: Git Bash
    // drops a carriage return written into the `-c` command line itself.
    const log = (file, ...cells) => {
      const args = [file, ...cells];
      const env = Object.fromEntries(args.map((arg, i) => [`LOG_ARG${i}`, arg]));
      const command = [`'${LOG_SH}'`, ...args.map((_, i) => `"$LOG_ARG${i}"`)].join(" ");
      const result = shell.run(command, { cwd: dir, env });
      return { ...result, rows: existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8").split("\n") : [] };
    };

    test("writes the header once and appends one row per call", () => {
      const first = log("decisions.tsv", "plan", "use X", "faster", "bench.txt", "ok");
      assert.equal(first.code, 0, first.output);
      const second = log("decisions.tsv", "build", "ship", "green", "ci", "done");
      assert.equal(second.code, 0, second.output);
      const [header, row1, row2, end, ...rest] = second.rows;
      assert.equal(header, HEADER);
      assert.match(row1, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\tplan\tuse X\tfaster\tbench\.txt\tok$/);
      assert.match(row2, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\tbuild\tship\tgreen\tci\tdone$/);
      assert.equal(end, "");
      assert.deepEqual(rest, []);
    });

    test("creates the log's missing folders", () => {
      const result = log("runs/today/log.tsv", "plan", "a", "b", "c", "d");
      assert.equal(result.code, 0, result.output);
      assert.deepEqual(result.rows.slice(0, 1), [HEADER]);
      assert.equal(result.rows.length, 3);
    });

    test("turns tabs, newlines, and carriage returns inside a cell into spaces", () => {
      const result = log("strip.tsv", "a\tb", "line1\nline2", "cr\rhere", "x\r\ny", "plain");
      assert.equal(result.code, 0, result.output);
      assert.equal(result.rows.length, 3, JSON.stringify(result.rows));
      assert.deepEqual(result.rows[1].split("\t").slice(1), ["a b", "line1 line2", "cr here", "x  y", "plain"]);
    });

    test("prefixes a cell that a spreadsheet would read as a formula with a quote", () => {
      const result = log("formula.tsv", "=SUM(A1:A9)", "+1", "-cmd", "@SUM(1)", "safe=1");
      assert.equal(result.code, 0, result.output);
      assert.deepEqual(result.rows[1].split("\t").slice(1), ["'=SUM(A1:A9)", "'+1", "'-cmd", "'@SUM(1)", "safe=1"]);
    });

    for (const cells of [[], ["plan", "a", "b", "c"], ["plan", "a", "b", "c", "d", "extra"]]) {
      test(`exits 1 with usage and writes nothing given ${cells.length + 1} arguments`, () => {
        const result = log("wrong.tsv", ...cells);
        assert.equal(result.code, 1, result.output);
        assert.match(result.output, /usage: log\.sh <logfile> <phase> <decision> <why> <evidence> <result>/);
        assert.equal(existsSync(join(dir, "wrong.tsv")), false);
      });
    }
  });
}
