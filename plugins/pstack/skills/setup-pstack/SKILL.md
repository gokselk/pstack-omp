---
name: setup-pstack
description: Configure which models pstack uses per role and at what reasoning budget. Detects your available models and writes an always-applied rule that overrides the skill defaults. Use for /setup-pstack, "configure pstack models", "pstack budget", or changing pstack's model choices.
disable-model-invocation: true
---

# Setup pstack

In omp, map the Cursor names in this skill with these rows. `skill://pstack-omp-adapter` has the full map. If a Cursor field has no row in either, drop it and say so. Never pass a field or value the tool schema rejects. Write the omp name, never the Cursor one, in replies, briefs, and questions to the user.

When the `task` description lists approved per-call models, set `model` on every item whose role line names a model. A value such as `@pstack-feature` names an omp role: find the list's line that ends in `(pstack-feature)` and send the selector on that line, such as `anthropic/claude-opus-5-5:high`. That selector is the role's value everywhere the skill uses it, as in a family or vendor check. The role follows the session's model preset, so take it from this session's list every time. When no line names the role, run it as `inherit-parent`. Send any other value unchanged. The list appears only when `task.perCallModel` is on. A `model` field in the schema alone is not enough, because the bundled seance agent adds it too. Without the list, leave `model` off, say so once per session, and tell the user that `/skill:setup-pstack` turns per-role models on.

| Cursor | omp |
| --- | --- |
| `Task` | `task`. With the batch schema, send `{ context, tasks: [{ agent, model, name, task, solutionSpace }] }`: `context` is shared background and each `task` is self-contained. |
| `AskQuestion` | `ask`, one HTML form: radio inputs for one-of, checkboxes for many-of, the recommended option preselected. In `-p` mode and in subagents it is absent or fails, so ask in plain text, or put the question in your final answer. |
| Run another pstack skill (`/name` or "the **name** skill") | `read skill://<name>` and follow it. When you tell the user to type it, write `/skill:<name>`. |
| `subagent_type: generalPurpose` | Omit `agent`. The default `task` agent runs. |
| A pstack file in a `Task` brief, such as a reference prompt or a playbook | Name it as `skill://<name>/<path>`, such as `skill://poteto-mode/playbooks/feature.md`. Subagents resolve it as you do; a relative or `plugins/pstack/...` path sends them searching the disk. When the brief has them follow a pstack skill or reference prompt, also tell them to read `skill://pstack-omp-adapter` first. |
| `claude-<family>-<version>-<effort>[-fast]`, such as `claude-opus-5-5-xhigh-fast` | `model: "<provider>/<model-id>:<effort>"`, such as `anthropic/claude-opus-5-5:xhigh`. Take `<provider>/<model-id>` exactly as `omp models` lists it. Drop `-fast`. |
| A `gemini-*` or other slug | The same shape, with the selector `omp models` lists for that model, such as `google/gemini-4-neon:xhigh`. If none is listed, omit `model` and say so. |
| `auto` or `inherit-parent` | Omit `model`. pstack for omp ships `poteto-agent` without a model of its own, so it runs on the session model too. |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | `~/.omp/agent/rules/pstack-models.md`. It is an always-applied rule, so its role lines are already in your system prompt. If they are not, read the file. Its role values are `@pstack-<role>` omp roles, resolved as above, or `<provider>/<model-id>:<effort>` selectors written by an older setup. If the file or the role's line is missing, use the skill's default slug. omp also loads `~/.cursor/rules/*.mdc`, so map any Cursor slug you find there with the rows above. |
| The `Task` tool rejects the slug | Preflight fails with `Per-call model … is not approved` or `not available`. If you sent an `@pstack-<role>` value as it is, resolve it as above and send the item again. Otherwise handle it as the skill's rejected-slug case. If preflight says `task.perCallModel` does not allow the call, omit `model` for the rest of the session and say so once. |
| `.cursor/rules/*.mdc`, always-applied rules | `AGENTS.md`, or a `.omp/rules/<name>.md` rule with `alwaysApply: true`. User-wide rules go in `~/.omp/agent/rules/`. The model rule is the exception. See Models. |

omp injects every `alwaysApply: true` rule in `~/.omp/agent/rules/` into each new session, so `setup-pstack` writes its rule there. Follow its steps with these changes:

- Detect. Run `omp models --json` in `bash`. The detected models are its chat models, each written `<provider>/<model-id>:<effort>` with an effort the model supports, such as `anthropic/claude-opus-5-5:xhigh`. The `:<effort>` suffix is the effort token, so the budget step works as written.
- Target. Model presets (`/modelpreset`) override `modelRoles`, so each preset can give pstack its own models. `read` `cfg://modelPreset` and `cfg://modelPresets`. When the user has presets, ask which one this run sets up: the base config, which every preset that sets no `pstack-*` role uses, or one preset by name. Preselect the preset `cfg://modelPreset` names, or the base config when it names none. That is the preset new sessions start on; a session started with `--preset` is on another one and `cfg://` does not say which. When targeting the base config, list any presets that omit `pstack-*` roles (they inherit the base config and will change with it) and warn if the base config's `default` role and `pstack-*` roles use different vendors. If the user asks to preserve the current `pstack-*` roles in a preset before replacing the base config, save them to that preset first.
- Load. An `@pstack-<role>` value in the rule is the selector the target gives that role: for a preset whose `modelRoles` owns the key, that value (`null` means pinned to `inherit-parent`, not inheriting the base config); otherwise `modelRoles` in `~/.omp/agent/config.yml`, or `inherit-parent` when unset there. For a preset, remember which roles it sets (including `null` entries) and which it leaves out: only a role it leaves out follows the base config. The rule's `# budget` line is shared across presets, so when targeting a preset do not assume it reflects that preset's current effort tier. A selector written in the rule itself comes from an older setup and is the base config's choice for its role, whatever the target: once the rule names `@pstack-<role>` instead, the role needs that selector in the base config, or every session that takes the role from the base config loses its model. Match the slug patterns in step 2, such as `grok-*`, `claude-opus-*`, and `gemini-4-*`, against the `<model-id>` of a value, so `xai/grok-4.7:xhigh` is an old slug. A whole slug there, such as `gemini-4-neon-high`, is the selector the Models rows map it to, `google/gemini-4-neon:high`.
- Confirm. For a preset, step 3 also offers each role `base config`, naming the base config's model or `inherit-parent`, and preselects it for each role the preset leaves out. Picking a concrete model or `inherit-parent` pins the role in the preset even when it currently matches the base config; only picking `base config` leaves it inheriting. All presets share the rule's panel lines (`arena runners`, `arena cross-judge pool`, `interrogate reviewers`), so changing a panel's length affects every preset; before shrinking a panel, check other presets in `~/.omp/agent/config.yml` for higher-index `pstack-*-<n>` roles and warn the user.
- Defaults. Map each default slug with the Models rows when its model is detected: `claude-opus-5-5-xhigh-fast` is `anthropic/claude-opus-5-5:xhigh`, `claude-opus-5-5-high-fast` is `anthropic/claude-opus-5-5:high`, `claude-fable-5-2-high` is `anthropic/claude-fable-5-2:high`, and `gemini-4-neon-xhigh` is `google/gemini-4-neon:xhigh`. A default whose model is not detected is `inherit-parent`.
- Write. Do this after the Approve step, and only when its writes landed: a rule that names `@pstack-<role>` before its roles exist leaves every pstack role without a model. When a write fails, leave the rule as it is. Write `~/.omp/agent/rules/pstack-models.md` with the frontmatter `description: pstack per-role model choices (overrides skill defaults)` and `alwaysApply: true`, then the comment lines, the `# defaults: 3` line, the `# budget` line, and one line per role from step 5. In each role line, replace every model with `@pstack-<role>`. `<role>` is the line's label up to its first comma, with each space as `-`, and in a list its entry's number from 1 goes last: `feature, refactoring: @pstack-feature`, `arena runners: @pstack-arena-runners-1, @pstack-arena-runners-2`. An `inherit-parent` or `auto` entry gets its `@pstack-<role>` too, and the Approve step gives that role no model, so each preset can run any seat on a model or on the parent. The selectors go into the target in the Approve step, so every preset shares this one rule. Write the `inherit-parent` comment line without its parenthesized aside. Overwrite the whole file. Never put the role lines in `AGENTS.md`.
- Approve. omp runs a per-call `model` only when three things hold. `task.perCallModel` is `on`. A chat role in `modelRoles` names the same `<provider>/<model-id>`, at any effort. If `task.perCallModelAllow` is not empty, it lists that `<provider>/<model-id>`. Project settings never approve a model. `read` `cfg://task` and `cfg://modelRoles`. They show this session's values, and those decide approval. A value whose `source` is `session override` holds for this session only, as when `--model` replaces the `default` role. A save writes the value you send to the global config and to this session. So build each value you save from the global one in `~/.omp/agent/config.yml`, never from a session override. Then change only what differs, each change a `write` to a `cfg://` path:
  - If `task.perCallModel` is not `on`, write `on` to `cfg://task/perCallModel/save`.
  - setup-pstack owns every `modelRoles` role whose name starts with `pstack-`, and no other role. The pstack set is one role for each `@pstack-<role>` whose entry runs on a model, with the role's chosen selector as its value, such as `pstack-feature: anthropic/claude-opus-5-5:high`. A role in `modelRoles` also approves its model, so the set is the approval as well. An entry that runs on the parent model has no role in the set; in a preset it is `null` when the base config gives it a model, since a preset's `null` unsets a role (omitting `model` on `task` also keeps omp's retry fallback, context promotion, and agent prewalk on). Never write `inherit-parent` or `auto` as a role's value: omp resolves a bare `auto` to a model, such as `openrouter/openrouter/auto`. When the rule held selectors and the target is a preset, the base config gets those as its set first, and the preset's own set after. Before writing to `cfg://modelRoles/save` for the base config, check whether `cfg://modelPreset` names a preset that defines any `pstack-*` role (including `null`) or `cfg://modelRoles` has `source: session override`: omp applies `modelRoles` record writes entry-by-entry and diverts masked keys into session-only edits while writing unmasked keys to `config.yml`, so tell the user to run `/modelpreset clear` first and stop before mutating. For the base config, when the saved `pstack-*` roles differ from the set, write to `cfg://modelRoles/save` a record of each role of the set that differs, plus `null` for each saved `pstack-*` role that is not in the set, such as one named in an older form like `pstack-anthropic-claude-opus-5-5`. A record write changes only the roles it names. For a preset, write `{"<name>": <entry>}` to `cfg://modelPresets/save`, where the entry keeps every other saved field unchanged (such as `defaultThinkingLevel`), and replaces every `pstack-*` role in its saved `modelRoles` with every pinned role of the set — every role given a concrete model (even when it currently matches the base config), plus `null` for every role explicitly set to `inherit-parent` when the base config gives it a model. omp has no `cfg://` path for one preset, and the write replaces only the preset it names, whole, so send the whole entry. Omit a role only when the user explicitly chose `base config` for it, so pinned presets stay self-contained when the base config changes. Never add, edit, or remove a role whose name does not start with `pstack-`.
  - If the allowlist is not empty and leaves the model out, ask the user first, because the allowlist is a limit they chose. If they agree, write the whole list with the model added to `cfg://task/perCallModelAllow/save`.
  - If a chosen effort is above `task.maxEffort` or a matching `task.maxEffortByModel` cap, tell the user that the role runs at that cap.
  omp asks the user to approve each write, so do not ask before a write, except about the allowlist. Never add an allowlist the user has not set. Never edit `config.yml` or run `omp config set`.
  - Then check the write result for diverted-key notices and read `~/.omp/agent/config.yml` to check that each value landed. While a session is on a preset (including via `--preset`) or `modelRoleStorage` is `session`, omp keeps a `modelRoles` write to a masked role for this session only, and the file shows the old value. When a value did not land, tell the user to run `/modelpreset clear` and this skill again, and stop before the Write step.
- Check. For each selector the set gained, spawn one `task` with that `model` and the task "reply ok". A `not approved` error names the setting that is still missing. Skip the check when the target is a preset this session is not on (tell the user to run `/modelpreset switch <name>` first) or when the target is the base config while the session is on a preset. Note that while `cfg://` writes update preflight approval live, both `~/.omp/agent/rules/pstack-models.md` and `task`'s approved-model list stay frozen in the current session until `/reload` or a new session (the same holds after a mid-session `/modelpreset switch`).
- Under `omp -p`, or anywhere else without an interactive session, `cfg://` writes fail. Print the settings for the user to set, and stop.
- Environment. Last, even under `omp -p`, check what pstack's scripts need. Suggest each fix and name the skill that needs it. Never install or change anything. `read` `cfg://shellPath`. Unset, omp runs its built-in shell, which has `rg`, `jq`, and coreutils in-process. Git Bash and other POSIX shells also work. Suggest unsetting a `shellPath` that names PowerShell or `cmd`, since the scripts are shell scripts. Then in `bash`, run each tool below with `--version`, and suggest each one missing or too old. `poteto-mode` needs `git`, and `bun` for `watch-pr`. `statechart` needs Node 22.18 or later, or `bun`. Its TLC checks need `mise`, or Java 11 or later and `TLA2TOOLS` set to the path of `tla2tools.jar`. `pstack-skill-creator` needs Python 3.10 or later, and `uv`, which runs its validator with PyYAML without installing anything into Python. Suggest `uv` rather than a PyYAML install, and never `pip install --break-system-packages`.

Write `~/.omp/agent/rules/pstack-models.md`, an always-applied rule that sets pstack's model per role.

## Steps

### 1. Detect available models

Enumerate the model slugs you can pass to a `Task` subagent in this session. That is the dependable source. If Cursor also exposes a models API or CLI that lists the user's entitled models, prefer it for completeness. If you cannot detect any, ask the user to paste the slugs they have access to. Never write a real slug you have not confirmed is available. The aliases `inherit-parent` and `auto` are always valid even though they are not detected slugs.

### 2. Load current state

The default role-to-model mapping is the rule shape shown in step 5 below. If `~/.omp/agent/rules/pstack-models.md` already exists, read it and treat its `# budget` line and its role values as the current choices. Otherwise start from those defaults. A line whose role is not in step 5, such as `hardest tasks`, `architect runners`, `reflect tooling`, or `why investigators`, is from a retired role. Drop it.

Older defaults put another Gemini model, then `gemini-4-neon-high`, in the panel seat. So in any rule, a `gemini-4-neon-high` entry, or a `gemini-4-*` entry other than `gemini-4-neon-*`, in a panel role (`arena runners`, `arena cross-judge pool`, `interrogate reviewers`) is an old default. Each one becomes `gemini-4-neon-xhigh`. A Gemini 4 Neon entry at any other level is the user's choice and stays. Tell the user which entries you replaced.

A rule without the `# defaults: 3` line comes from an older setup. That setup wrote a line for every role, so some of its values are old defaults, not choices. Before step 3, replace these values:

- An `arena cross-judge pool` list of exactly one `claude-fable-*` entry, one `claude-opus-*` entry, and one `gemini-*` entry, in any order, takes the role's step 5 list. Fable and Opus are one vendor, so the Fable entry could judge only where the Opus entry also could.
- A `# budget: unlimited` line becomes `large`, because no role runs above `xhigh`.
- If the rule has no `# defaults: 2` line either, an old slug is one that matches `grok-*`. An old slug in `feature, refactoring`, `bug-fix`, `perf-issue`, `hillclimb`, or `swarm workers` takes the role's step 5 default. In a panel role (`arena runners`, `arena cross-judge pool`, `interrogate reviewers`), a list of exactly one `claude-opus-*` entry and one old slug, in either order, takes the role's step 5 list. In any other list, each old slug becomes `claude-opus-5-5-high-fast`.

Every other value is the user's choice and stays, including an old slug in any other role and every `inherit-parent` or `auto` value. Tell the user which values you replaced.

### 3. Budget, map, and confirm

**(a) Ask for a budget.** Prefer AskQuestion over free text. Offer these three options with these exact labels, and name the current budget when the rule records one. With no rule, say that `large` matches the skill defaults.

- `large — xhigh reasoning`
- `medium — high reasoning`
- `small — medium reasoning`

**(b) Apply it.** Build the working table from the skill defaults, and on a re-run keep any role you changed by family, list, or alias (`inherit-parent`, `auto`). Families are the ones Phase A of the **arena** skill defines, so Fable is its own family. Each role has a target effort, which is its default's effort moved by the budget. `large` keeps it, `medium` lowers it one step, and `small` lowers it two steps, on the ladder `xhigh` > `high` > `medium` > `low`. No role runs above `xhigh`, and a target at the bottom of the ladder stays there. Most defaults are at `xhigh`, and each budget label names where those land. Set the effort token of every real slug in the role, panel entries included, to the role's target. The effort token is the last token, or the one before a trailing `fast`. If the result is not a detected slug, use the same family's detected slug with the highest effort at or below the target, else mark the role as needing a choice. `inherit-parent` and `auto` do not change. So `medium` turns `claude-opus-5-5-xhigh-fast` into `claude-opus-5-5-high-fast` and `claude-opus-5-5-high-fast` into `claude-opus-5-5-medium-fast`, and `small` turns them into `claude-opus-5-5-medium-fast` and `claude-opus-5-5-low-fast`. Opus 5.5 always runs its `-fast` slug, so every Opus 5.5 value ends in `-fast`. Fable 5.2 and Gemini have no fast slug, so never write one. Gemini 4 Neon slugs run from `low` to `xhigh` with no `max` or `fast` slug, so its seat runs at `gemini-4-neon-xhigh`, its top slug. A Gemini 4 Neon entry in a panel role takes its own target, `xhigh` moved by the budget, so `large` keeps `gemini-4-neon-xhigh`, `medium` writes `gemini-4-neon-high`, and `small` writes `gemini-4-neon-medium`.

**(c) Show the roles and confirm.** Show every role with its model, marking any real slug not in the detected set as needing a choice. Also list each line step 2 dropped. Ask whether to accept as-is or change specific roles, offering the detected models at `xhigh` or below plus `inherit-parent` and `auto` (both mean: this role runs on the parent chat model, which is how Auto users stay on Auto) as the options. Prefer AskQuestion over free text. For panel roles (arena runners, interrogate reviewers) the value is a list, and one subagent runs per entry, alias entries included, so the list length sets the count. `arena cross-judge pool` is also a list, but Arena runs one judge. It tries only values from a vendor other than the parent's, in list order, so order it by preference. Fable and the other Claude models are one vendor. An `inherit-parent` or `auto` value never judges. `swarm workers` is the default model for every worker unless a race or comparison assigns another model per arm.

### 4. Validate

Every real slug written must be in the detected set and at `xhigh` or below. `inherit-parent` and `auto` always pass. If a chosen real slug is not available, stop and ask again.

### 5. Write the rule

Write `~/.omp/agent/rules/pstack-models.md` with `alwaysApply: true`, the `# defaults: 3` line, a `# budget` line with the chosen label and the effort that label names, and one line per role, using the same labels poteto-mode uses. Overwrite the whole file so re-runs stay idempotent. Shape:

```
---
description: pstack per-role model choices (overrides skill defaults)
alwaysApply: true
---
# pstack model configuration. One line per role. Delete a line to fall back to the skill default.
# `inherit-parent` or `auto` as a value: the role runs on the parent chat model (omit Task `model` and spawn `generalPurpose`). Alias entries in a panel list still count toward its fan-out.
# defaults: 3
# budget: large (xhigh)
feature, refactoring: claude-opus-5-5-xhigh-fast
bug-fix: claude-opus-5-5-xhigh-fast
perf-issue: claude-opus-5-5-xhigh-fast
hillclimb: claude-opus-5-5-xhigh-fast
judgment and prose: claude-opus-5-5-xhigh-fast
arena runners: claude-fable-5-2-high, claude-opus-5-5-high-fast, gemini-4-neon-xhigh
arena cross-judge pool: claude-opus-5-5-high-fast, gemini-4-neon-xhigh
swarm workers: claude-opus-5-5-high-fast
interrogate reviewers: claude-fable-5-2-high, claude-opus-5-5-high-fast, gemini-4-neon-xhigh
```

### 6. Confirm

Tell the user the rule was written and that it applies to new sessions. Re-running this skill updates it.

### 7. Offer a verification skill (optional)

Check whether the project has a way to drive the real app for proof (a `verify-*` skill, or an existing harness). If not, offer once: "want a project-local verification skill, so agents can drive the app the way a user does and prove changes work? I can generate one with /create-verification-skill." On yes, invoke `/create-verification-skill` (resolves wherever pstack is installed: workspace, user, or plugin). On no, move on without pushing.

### 8. Offer a formal verification skill (optional)

Check whether the project already has a formal verification skill (a project skill that runs a model checker, a proof, or another verifier against the code). If not, offer once: "want a formal verification skill, so agents can prove a key property of your code holds in every case in scope, not only the cases tests reach? I can generate one with /create-formal-verification-skill." On yes, invoke `/create-formal-verification-skill` (resolves wherever pstack is installed: workspace, user, or plugin). On no, move on without pushing.
