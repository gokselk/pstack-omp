#!/usr/bin/env node

// Installs the working tree into the omp on PATH the way users install it, then checks that omp loads every skill
// URL and knows every setting the tree tells models to use. It needs no model or API key. Everything it checks comes
// from the shipped text, so a new reference is checked without editing this file.
// Usage: node scripts/check-omp-compat.mjs (or bun)
//
// It proves omp still resolves `skill://` and `cfg://` the way the tree says. It cannot prove model-facing contracts,
// such as the `task` schema's fields or `$PI_SESSION_FILE`. Those stay with the `omp -p` smoke runs in MAINTAINING.md.

import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TREE = join(ROOT, "plugins/pstack");
const MARKETPLACE = JSON.parse(readFileSync(join(ROOT, ".omp-plugin/marketplace.json"), "utf8"));
const PLUGIN = `${MARKETPLACE.plugins[0].name}@${MARKETPLACE.name}`;
// Each `omp read` takes about a second, mostly startup, and the tree names about 65 URLs.
const CONCURRENCY = 8;
const TIMEOUT_MS = 60_000;
// `<` keeps placeholders such as `skill://<name>/<path>` and `cfg://<key>/save` out, and cuts
// `cfg://modelPresets/<name>/save` to the setting before the placeholder.
const SKILL_URL = /skill:\/\/[a-z0-9][^\s`'"()<>[\]]*/g;
const CFG_URL = /cfg:\/\/([A-Za-z][^\s`'"()<>[\]]*)/g;
const DOTTED = /`([A-Za-z]\w*(?:\.\w+)+)`/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

const skills = readdirSync(join(TREE, "skills"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const docs = readdirSync(TREE, { recursive: true })
  .filter((path) => path.endsWith(".md"))
  .map((path) => readFileSync(join(TREE, path), "utf8"));
const urls = new Set(skills.map((skill) => `skill://${skill}`));
const cfgKeys = new Set();
for (const doc of docs) {
  for (const [url] of doc.matchAll(SKILL_URL)) urls.add(url.replace(TRAILING_PUNCTUATION, ""));
  for (const [, path] of doc.matchAll(CFG_URL)) {
    cfgKeys.add(path.replace(TRAILING_PUNCTUATION, "").replace(/\/save$/, "").replace(/\/+$/, "").replaceAll("/", "."));
  }
}
// A backticked `a.b` is a setting only under a namespace a `cfg://` URL names, which keeps file names such as
// `report.md` out.
const namespaces = new Set([...cfgKeys].map((key) => key.split(".")[0]));
const settings = new Set(cfgKeys);
for (const doc of docs) {
  for (const [, token] of doc.matchAll(DOTTED)) if (namespaces.has(token.split(".")[0])) settings.add(token);
}

// A fresh home keeps the user's own omp config and plugins out of the run, and the run out of them. Inherited PI_
// and OMP_ variables, set when this runs inside an omp session, could point omp back at the real config.
const home = realpathSync.native(mkdtempSync(join(tmpdir(), "pstack-omp-compat-")));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(PI|OMP)_/i.test(name)));
Object.assign(env, { HOME: home, USERPROFILE: home });

function omp(args) {
  return new Promise((resolve) => {
    const child = spawn("omp", args, { env, stdio: ["ignore", "pipe", "pipe"], timeout: TIMEOUT_MS });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => resolve({ code: null, stdout, stderr: String(error) }));
    child.on("close", (code, signal) => resolve({ code, stdout, stderr: signal ? `killed by ${signal}` : stderr }));
  });
}

const firstLine = ({ stdout, stderr }) => (stderr.trim() || stdout.trim()).split("\n")[0];

class SetupFailed extends Error {}
async function must(args) {
  const result = await omp(args);
  if (result.code !== 0) throw new SetupFailed(`omp ${args.join(" ")} exited ${result.code}: ${firstLine(result)}`);
  return result.stdout;
}

async function checkUrl(url) {
  const result = await omp(["read", url]);
  if (result.code !== 0) return `omp read ${url} exited ${result.code}: ${firstLine(result)}`;
  const path = result.stdout.match(/^\[Skill file: (.+)\]\r?$/m)?.[1];
  const inside = path && relative(home, path);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) {
    return `omp read ${url} did not name a file of the installed plugin: ${result.stdout.split("\n")[0]}`;
  }
}

const problems = [];
let version;
try {
  version = (await must(["--version"])).trim();
  await must(["plugin", "marketplace", "add", ROOT]);
  await must(["plugin", "install", PLUGIN]);
  const keys = Object.keys(JSON.parse(await must(["config", "list", "--json"])));
  for (const setting of settings) {
    if (!keys.some((key) => key === setting || key.startsWith(`${setting}.`))) {
      problems.push(`omp config list has no setting ${setting}`);
    }
  }
  const queue = [...urls];
  const results = new Array(queue.length);
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const index = next++;
      results[index] = await checkUrl(queue[index]);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  problems.push(...results.filter(Boolean));
} catch (error) {
  if (!(error instanceof SetupFailed)) throw error;
  problems.push(error.message);
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}

for (const problem of problems) console.log(`FAIL ${problem}`);
if (problems.length > 0) process.exit(1);
console.log(`${version}: ${PLUGIN} loads ${skills.length} skills, ${urls.size} skill URLs, and ${settings.size} settings`);
