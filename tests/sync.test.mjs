// scripts/sync-upstream.mjs is a no-op while upstream's object ids match upstream/UPSTREAM.json, so a plain run never
// writes. This forces its write path in a clone and checks that it reproduces the committed upstream/ exactly.
// Needs network access to github.com.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { missing, scratch } from "./tools.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// The sync's fetch retries for up to 150s when github.com rate-limits it.
test("a forced sync at the recorded commit reproduces upstream/, modes included", { skip: missing("git"), timeout: 300_000 }, () => {
  const dir = scratch("sync");
  try {
    const clone = join(dir, "repo");
    // In a container the mounted checkout belongs to another user, and git reads it only when the global config
    // trusts it in safe.directory. A scratch global config does that and leaves the real one alone.
    const config = join(dir, "gitconfig");
    writeFileSync(config, "[safe]\n\tdirectory = *\n");
    execFileSync("git", ["clone", "--quiet", "--no-local", ROOT, clone], {
      env: { ...process.env, GIT_CONFIG_GLOBAL: config },
      stdio: "pipe",
    });
    const git = (...args) => execFileSync("git", args, { cwd: clone, encoding: "utf8", stdio: "pipe" }).trim();
    // Test the script as it is in the checkout, committed or not.
    copyFileSync(join(ROOT, "scripts", "sync-upstream.mjs"), join(clone, "scripts", "sync-upstream.mjs"));

    const record = join(clone, "upstream", "UPSTREAM.json");
    const recorded = JSON.parse(readFileSync(record, "utf8"));
    // With no object ids on record, the sync cannot find every path unchanged, so it rewrites upstream/.
    const { objects: _, ...withoutObjects } = recorded;
    writeFileSync(record, `${JSON.stringify(withoutObjects, null, 2)}\n`);

    // Empty the index under upstream/, then mark one of upstream's plain files executable there. A sync on Windows,
    // where the file system has no executable bit, must then set the bit on upstream's executables and clear it on
    // that file. Elsewhere the copied files' own modes decide.
    git("rm", "-r", "--cached", "--quiet", "--", "upstream");
    const plain = git("ls-tree", "-r", "HEAD", "--", "upstream")
      .split("\n")
      .find((line) => line.startsWith("100644 blob ") && !line.endsWith("/UPSTREAM.json"));
    const [blob, path] = plain.slice("100644 blob ".length).split("\t");
    git("update-index", "--add", "--cacheinfo", `100755,${blob},${path}`);

    const sync = spawnSync(process.execPath, [join("scripts", "sync-upstream.mjs"), recorded.commit], {
      cwd: clone,
      encoding: "utf8",
    });
    assert.equal(sync.status, 0, `${sync.stdout}\n${sync.stderr}`);
    assert.match(sync.stdout, /upstream\/ synced to cursor\/plugins@/);

    // Stage upstream/ as a commit of the sync would. -f: upstream's own .gitignore must not hide a written file.
    git("add", "-A", "-f", "--", "upstream");
    const tree = git("write-tree");
    for (const [vendored, id] of Object.entries(recorded.objects)) {
      assert.equal(git("rev-parse", `${tree}:upstream/${vendored}`), id, `upstream/${vendored}`);
    }
    // The record differs only in naming the commit it was asked for, and nothing else under upstream/ differs at all.
    assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), { ...recorded, ref: recorded.commit });
    assert.deepEqual(git("diff", "--cached", "--name-status", "HEAD", "--", "upstream").split("\n"), [
      "M\tupstream/UPSTREAM.json",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
