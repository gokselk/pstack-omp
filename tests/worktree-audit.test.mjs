// poteto-mode's worktree-audit.sh, run as the worktree-cleanup playbook runs it, under omp's shell and the OS's bash.
// Its omp-specific job is LAST_CHAT: the newest chat in the worktree's own session folder, or in the main repo's
// folder when that chat names the worktree. The fixture names each folder as omp's session-paths.ts does.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { after, before, test } from "node:test";
import { missing, scratch, SHELLS } from "./tools.mjs";

const SCRIPT = resolve("plugins/pstack/skills/poteto-mode/scripts/worktree-audit.sh").replaceAll("\\", "/");
const DAY = 86_400;

// omp's encoding of a canonical cwd: `-tmp-<relative>` under the temp root, `-<relative>` under home, and
// `--<absolute>--` elsewhere, with "/", "\" and ":" turned into "-".
function sessionFolder(cwd, { home, tmp }) {
  const under = (rel) => rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  const named = (prefix, rel) => {
    const encoded = rel.replace(/[/\\:]/g, "-");
    return encoded ? (prefix.endsWith("-") ? prefix + encoded : `${prefix}-${encoded}`) : prefix;
  };
  if (under(relative(tmp, cwd))) return named("-tmp", relative(tmp, cwd));
  if (under(relative(home, cwd))) return named("-", relative(home, cwd));
  return `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

const localDay = (seconds) => {
  const d = new Date(seconds * 1000);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

const skip = missing("omp", "git", "rg");
const dirs = [];
let fx;

before(() => {
  if (skip) return;
  // Home, the temp root, and a third folder outside both, so each of omp's three folder spellings occurs.
  const [home, tmp, elsewhere] = ["wta-home", "wta-tmp", "wta-abs"].map((p) => scratch(p));
  dirs.push(home, tmp, elsewhere);
  const roots = { home, tmp };
  const gitConfig = join(home, "gitconfig");
  writeFileSync(gitConfig, "[user]\n\tname = t\n\temail = t@example.com\n[commit]\n\tgpgsign = false\n");
  const git = (cwd, ...args) =>
    execFileSync("git", args, {
      cwd,
      env: { ...process.env, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: "1" },
      stdio: "pipe",
    });

  const repo = join(home, "projects", "app");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "README.md"), "app\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");

  const worktrees = {
    ownTmp: join(tmp, "own"),
    ownAbs: join(elsewhere, "own"),
    named: join(elsewhere, "named"),
    // A prefix of `named`, so a chat naming `named` must not count for it.
    name: join(elsewhere, "name"),
  };
  for (const [branch, path] of Object.entries(worktrees)) git(repo, "worktree", "add", "-q", "-b", branch, path);

  const now = Math.floor(Date.now() / 1000);
  const sessions = join(home, ".omp", "agent", "sessions");
  const chat = (cwd, ageDays, text) => {
    const folder = join(sessions, sessionFolder(cwd, roots));
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `2026-01-01T00-00-00-000Z_${ageDays}.jsonl`);
    const lines = [
      { type: "title", title: "t" },
      { type: "session", id: String(ageDays), cwd },
      { type: "message", message: { role: "assistant", content: [{ type: "text", text }] } },
    ];
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const mtime = now - ageDays * DAY - 3600;
    utimesSync(file, mtime, mtime);
    return localDay(mtime);
  };

  fx = {
    home,
    tmp,
    repo,
    worktrees,
    lastChat: {
      ownTmp: chat(worktrees.ownTmp, 1, "started here"),
      ownAbs: chat(worktrees.ownAbs, 2, "started here"),
      // A path as the chat's JSON stores it: with "\\" on Windows.
      named: chat(repo, 3, `Edited ${join(worktrees.named, "src", "a.txt")}`),
      name: "-",
    },
  };
  // The main repo's newest chat names no worktree, and another workspace's chat names `name`: neither counts.
  chat(repo, 0, `Edited ${join(repo, "README.md")}`);
  chat(join(home, "projects", "other"), 0, `Edited ${join(worktrees.name, "a.txt")}`);
});

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

for (const shell of SHELLS) {
  test(`fills LAST_CHAT from omp session folders and buckets by it (${shell.name})`, { skip }, () => {
    const { code, output } = shell.run(`'${SCRIPT}' -b main '${fx.repo.replaceAll("\\", "/")}'`, {
      cwd: fx.repo,
      home: fx.home,
      env: { TMPDIR: fx.tmp, TMP: fx.tmp, TEMP: fx.tmp },
    });
    assert.equal(code, 0, output);

    const lines = output.split(/\r?\n/);
    assert.ok(lines.includes("# base: main"), output);
    const columns = lines.find((line) => line.startsWith("SIZE\t"))?.split("\t") ?? [];
    const rows = lines.filter((line) => line.split("\t").length === columns.length && !line.startsWith("SIZE\t"));
    const byPath = new Map(
      rows.map((row) => {
        const cells = Object.fromEntries(row.split("\t").map((cell, i) => [columns[i], cell]));
        return [resolve(cells.WORKTREE), cells];
      }),
    );
    const report = Object.fromEntries(
      Object.entries(fx.worktrees).map(([key, path]) => {
        const row = byPath.get(path);
        return [key, row ? { LAST_CHAT: row.LAST_CHAT, BUCKET: row.BUCKET } : "no row"];
      }),
    );
    // Every worktree is clean and merged into main, so only a chat in the last 4 days keeps it out of `safe`.
    const expected = Object.fromEntries(
      Object.entries(fx.lastChat).map(([key, day]) => [
        key,
        { LAST_CHAT: day, BUCKET: day === "-" ? "safe" : "verify-recent-chat" },
      ]),
    );
    assert.deepEqual(report, expected, output);
    assert.equal(rows.length, 4, output);
  });
}
