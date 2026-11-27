# 🛡️ JERRY

A local guardian and agent harness for **Claude Code** and VS Code.
**One installation. Every project. Zero project footprint.**

JERRY watches what Claude Code does in your repositories, keeps every decision with you, and shows it all in a
local dashboard. It never changes your code and never touches Git: you do all Git operations yourself.

---

## ✨ What JERRY does for you

| | |
|---|---|
| 📋 **Plans you approve** | Claude drafts a plan for each change (goal, scope, steps, tests, risks). You approve the exact version. |
| 👀 **Monitoring, not blocking** | Edits without an approved plan, or outside its scope, go through but are recorded as deviations, and Claude and you are warned. Files a shell command visibly writes (`>`, `tee`, `touch`, `Set-Content`, `Out-File`…) are checked against the scope too. |
| ⛔ **Hard rules, always enforced** | No Git command that changes anything, no writes inside `.git`, no tampering with JERRY's data or the settings that enable it, no reading JERRY's tokens, settings, database or logs, no approving its own work. These hold even when Core is down. |
| 🔎 **Analysis before the plan** | Up to three read-only analysts (architecture, risk, quality) study the repository, as many as the kind of change needs, each on the model you pick; the plan cites their evidence. |
| 🐞 **Continuous quality** | JERRY checks the lines Claude changed (naming, error handling, test quality, security) and tells Claude about new findings. |
| 🔍 **Independent review, when you want it** | Three read-only reviewers check every changed file. It is optional by default: you ask for it when you accept a report, or make it required for all projects or one. Fixes need your approval, and the same reviewers check again. Each finding reaches you as a decision card in plain language: what is wrong, what happens if it is left, what will be changed. |
| 📄 **Reports from facts** | Implementation and final reports are built from what JERRY recorded, not from what Claude says: real test results, deviations, risks, and QA scenarios. They open with a change story in Polish or English (your setting): how it worked before, how it works now, and who notices. The story is Claude's account, bound to the changed files and accepted by you with the report; JERRY's own evidence stays next to it. |
| 📊 **Evals** | Golden cases run as real Claude Code sessions in throwaway fixtures, compared with a baseline to catch regressions. |
| 🎨 **Optional Artifact** | After a task is done, Claude can create a presentation or diagram in your claude.ai account, only if you say yes: switch it on (with its kind) when you approve the plan or later on the task page, or answer Claude's question while it plans. When the task is done, JERRY tells Claude to create it without asking again. |

### 🔄 The life of a task

```text
🔎 analysis → 📋 plan → ⏳ your approval → 🛠️ implementation → 📄 report → ⏳ your acceptance → 🏁 DONE
                                                  (optional) → 🔍 independent review → 🛠️ fixes you approve → 🏁 DONE
```

JERRY Core moves the task between states; only you approve, accept, waive, pause or cancel. When you accept a
report you choose whether it goes to independent review; with review required (globally or for a project) it always
does. A task already in review finishes when the review passes or when you skip it.

⏩ You decide in the dashboard (or the CLI) and Claude carries on by itself: after submitting a plan or a report, Claude
waits for your decision (up to about 6 minutes) and continues when you approve, or revises when you reject. You do
not have to type "go" in Claude.

🏁 Before DONE, Core runs its final checks. Files changed after the report block DONE, unless another approved task
changed them as part of its own work; those are listed in the final report as "Changed later by other tasks". When a
task is held back, re-run the checks with **Re-run final checks** on its tile or `jerry task recheck <id>`. When what
blocks it is acceptable (a failed check that was the expected red run before the fix, a critical risk you accept,
files changed after the report), you can **Complete anyway** with your reason (`jerry task complete <id>`). Only you
can, with the task ID typed; the checks stay marked as failed, and your reason and the waived blockers are recorded
in the history and the final report. Blockers about your own decisions (the approved plan and report versions, the
review) cannot be waived.

### 🗣️ Reports and findings in plain language

You do not have to read code to decide.

- 📖 **Change story.** A report opens with up to 8 points, one per behaviour that changed: how it worked before,
  how it works now, and who notices (a user of the product, an admin, an API client, a developer, or nobody). Each
  point names the changed files it rests on. The story is **Claude's account** and is labelled as such: you accept
  it together with the report, and the final report shows the story you accepted. JERRY binds it to the facts: it
  refuses a point that names a file the report did not change, lists the changed files no point explains, and
  flags a "nobody notices" point whose files have open findings. JERRY's own evidence stays next to the story: the
  list of changed files (folded underneath), the check results and the recorded deviations.
- 📇 **Decision cards.** Review findings and JERRY's own quality findings are shown as cards: what is wrong in one
  plain sentence, what happens if it is left, what will be changed, and the effort as the card's author (the
  reviewer or the rule) estimates it. The recommendation on a card is JERRY's own, computed from the severity:
  *fix now* for P1, P2 and every security finding, *fix before the review can pass* for a P3 review finding, *can
  wait* for the rest. Neither Claude nor a reviewer writes it, and no card recommends rejecting a finding:
  dismissing one stays your decision. The code evidence is folded under the card.
- 🚦 **Severity as a word.** The dashboard and `jerry findings show` put a word next to the code: Severe (P1),
  Serious (P2), Moderate (P3), Minor (P4); in Polish: Bardzo poważne, Poważne, Umiarkowane, Drobne. P1–P4 stay the
  values JERRY stores and Claude sees, and the review still passes only without an open P1–P3 review finding.
- 🌐 **Your language.** The story, the cards, the QA scenarios and the labels around them follow one setting,
  Polish (the default) or English: **⚙️ Settings** in the dashboard, or `jerry settings set qa.language pl|en`.
  Paths, commands and code stay as they are, and the technical side of a finding (title, evidence, fix) stays in
  English.
- 🔄 **After updating JERRY**, update the plugin and Core together: run `jerry install` and restart Core
  (`jerry core stop`, then `jerry core start`). An older Core accepts reports and reviews from the new plugin but
  drops the story and the cards without an error.

---

## 🚀 Getting started

Requirements: **Node.js ≥ 22.13** (built-in `node:sqlite`), **Claude Code**, and corepack (it fetches pnpm; no global install needed).

```powershell
corepack pnpm install
corepack pnpm build
node dist/cli/jerry.mjs install     # installs the plugin and Core for your Claude Code user
node dist/cli/jerry.mjs doctor      # checks that everything is in place
```

Then restart your Claude Code sessions and **add the projects JERRY should work in**:

```powershell
cd D:\path\to\your\project
jerry project add                   # asks you to type the path to confirm
```

📁 JERRY monitors only projects you added. In any other repository only the hard rules apply (no Git changes, no
tampering with JERRY), nothing is recorded, and Core is not contacted. JERRY starts its Core automatically.

🗂️ Working on several repositories together (say `api`, `shop` and `admin`)? Group them into a **workspace**, like a
VS Code workspace with several folders: **Projects → New workspace** (paste the folders, or let JERRY find the Git
repositories in a parent folder), or `jerry workspace create shop D:\Work\api D:\Work\shop D:\Work\admin`
(`--scan D:\Work` finds them). They become projects, the workspace gets its own page with the open tasks of all of
them, Tasks can be filtered by it, and a Claude Code session in any of them, or in their common folder, is told about
the workspace. Each repository keeps its own plans and tasks; deleting a workspace keeps the projects.

🔀 One feature that touches several of a workspace's repositories is **one task with one plan**: Claude plans it
from the repository that leads the change, gives every other repository its own scope (`repositoryScopes`) and names
the repository of each change and step, so each repository gets only its own changes. You approve the plan once.
JERRY then checks edits in each repository against that repository's scope, takes a Git baseline in each, keeps the
report's evidence and the final checks per repository, and lists the task in every repository it covers (a task bar
shows `+2` for two more). Only repositories of the same workspace that are projects can join a plan. A command that
changes files run in the workspace's parent folder, rather than inside a repository, is recorded as a deviation of the
workspace's open tasks.

Open the dashboard with `jerry ui`.

---

## 💬 In Claude Code: skills

| Skill | What it does |
|---|---|
| `/jerry:analyze` | 🔎 Runs the read-only analysts the change needs (up to three) and collects their evidence. |
| `/jerry:plan` | 📋 Drafts the plan from the real repository and submits it for your approval. |
| `/jerry:implement` | 🛠️ Implements the approved plan, alone or with up to three implementers on separate files. |
| `/jerry:report` | 📄 Writes the implementation report for your acceptance: the change story in your language, real check results, QA scenarios. |
| `/jerry:review` | 🔍 Runs the independent review with three reviewers, plans fixes, and re-reviews. |
| `/jerry:commit-message` | ✍️ Proposes commit messages in your repository's style. You commit. |
| `/jerry:artifact` | 🎨 Asks whether you want an Artifact for a finished task, and creates it only on yes. |
| `/jerry:flows` | 🧭 Proposes business flows of a project, asks which to describe, and has up to three flow analysts write them as drafts on the project map (see 🗺️ Project map). |

🔌 Claude talks to JERRY through the MCP server **`plugin:jerry:guardian`** (see `/mcp`). Its tools show up as
"Plugin Jerry Guardian [get_state]", "[submit_plan]" and so on, and each answer starts with a one-line summary such as
`📋 JRY-0012 plan v1 submitted · ⏳ waiting for your approval`. For permission rules, the tool ids are
`mcp__plugin_jerry_guardian__<tool>`. None of the tools can approve, accept or waive anything.

### ✨ Your own skills

Besides JERRY's `/jerry:*` skills you can add any Claude Code skill, for example one from GitHub. Open **Skills**
in the dashboard (or the Jerry app), click **Add skill** and give a GitHub URL (repository, folder or `SKILL.md`),
a `.zip`/`.skill` file or a local folder.

- 📂 From GitHub JERRY downloads only the skill's folder at one commit, never the whole repository, so a skill in a
  big repository (e.g. `https://github.com/Leonxlnx/taste-skill/tree/main/skills/taste-skill`) installs fine.
- 🧭 A repository URL with several skills lists them; pick one (in a terminal: one `jerry skill add <folder URL>`
  line per skill).
- 📏 A skill may have up to 50 MB and 5000 files (an uploaded zip up to 50 MB). Above 2 MB or 200 files the preview
  marks it as a large skill and sums up its scripts: read it with that in mind.
- 🏷️ A `name` in `SKILL.md` that Claude Code would not load (e.g. `laravel:eloquent-relationships`) is installed
  under its normalized form (`laravel-eloquent-relationships`); JERRY changes only that line and says so in the
  preview.

Skills you add are started only by JERRY, by task state, and used by Claude:

- 🎯 On the skill's page you tick the task states it belongs to (for example **Code review** and **Re-verification**).
  While a task is in one of them, JERRY's next action tells Claude to use the skill, and Claude runs it.
- 🏷️ You can also tick the **kinds of change** it is for (the plan's classification: `frontend`, `ui-ux`,
  `api-backend`, `database`, `security`, …). JERRY then starts it only for tasks whose plan is one of those kinds, so
  a React skill stays out of a Laravel API task. None ticked: every change. A task without a classification yet
  (before its plan) gets every skill of its state.
- 🧾 The skill list shows one full-width row per skill; a click opens its page with the scan, the task states and
  **Recent uses**: when Claude ran it, in which task, and whether that was in its states or a recorded deviation.
- 🙈 JERRY adds `user-invocable: false` to the skill's `SKILL.md`, so it is not in the `/` menu, and sets
  `skillOverrides` to `name-only`, so Claude sees only its name and never picks it on its own.
- ⚠️ If Claude uses the skill in another state, JERRY warns and records a deviation; it does not block.
- 🔁 A skill added before this is converted when you first choose its states (its folder is backed up first).

- 🔍 JERRY shows every file before installing, with its checksum, and flags risky content: instructions that try to
  steer Claude, scripts and binaries, network calls, secrets, and `allowed-tools` with shell access. Nothing is run.
- 📌 GitHub skills are pinned to the commit you saw; **Update** shows what changed and installs only after you confirm.
- 📁 Skills go to `~/.claude/skills/<name>`. JERRY never overwrites a skill it did not install.
- 🔀 The switch turns a skill off through Claude Code's own `skillOverrides` setting, without moving files. **Remove**
  keeps a backup in JERRY's data.
- ⌨️ The same from a terminal: `jerry skill list|show|add|enable|disable|update|remove`, and
  `jerry skill states <name> CODE_REVIEW REVERIFICATION` (or `--clear`) for the task states (changes are yours only 🔐).

---

## ⌨️ CLI: `jerry`

Run `jerry --help` or `jerry <command> --help` for every option. 🔐 marks decisions only you can make: they
need an interactive terminal, and Claude is not allowed to run them.

### 🩺 Setup and health

| Command | Purpose |
|---|---|
| `jerry install` | Install or update the plugin and Core for your Claude Code user. 🔐 |
| `jerry uninstall [--purge-data]` | Remove JERRY. Your data stays unless you pass `--purge-data`. 🔐 |
| `jerry doctor` | Full diagnostics: installation, hooks, Core, database, settings. |
| `jerry status` | Short summary: guard state, plans, today's deviations. |
| `jerry usage status` / `enable` / `disable` | 📊 Claude usage collection (status line + telemetry): what arrives from where. `enable`/`disable` 🔐 |
| `jerry statusline status` / `enable` / `disable` | Only the status line part. `enable`/`disable` 🔐 |
| `jerry ui` | Open the dashboard with a one-time login link. 🔐 |
| `jerry core start` / `stop` / `status` | Manage the local Core process. `start`/`stop` 🔐 |

**🪵 When Core stopped and you do not know why**, read `JERRY_HOME\logs\core.log` (`core.log.1` is the previous
one). Every line starts with its time (UTC). The log records:

- who started Core: a Claude Code hook or JERRY's MCP server, `jerry core start`, or the desktop app;
- who stopped it and why: `shutdown requested via API by cli: jerry core stop`, `by desktop`, `by evals`, or
  `(requester not given)` for older clients;
- signals (`SIGINT`, `SIGTERM`, `SIGHUP`, `SIGBREAK`), an uncaught exception with its stack (Core then exits
  with code 1), an unhandled promise rejection with its stack (Core keeps running), and `exited with code N`.

When Core ends without any of these, the next Core reports it at start: `the previous JERRY Core (pid …, last
seen alive …) ended without a clean stop`. Something outside JERRY ended it (Task Manager, `taskkill`, the
process tree that started it closing, a Windows restart or sign-out) or Node crashed natively; for a native
crash look in Windows Event Viewer, Windows Logs › Application, for entries about `node.exe` near that time.
Core writes its heartbeat to `run\core-alive.json` every minute and removes it on a clean stop.

### 🗂️ Tasks and plans

| Command | Purpose |
|---|---|
| `jerry task list` | Open tasks and their state. |
| `jerry task show <id>` | A task's state, plan, decisions and history. |
| `jerry task create` | Create a task with plan version 1. |
| `jerry task pause` / `resume` / `cancel <id>` | Pause, resume or cancel a task. 🔐 |
| `jerry task recheck <id>` | 🏁 Re-run the final checks of a task Core held back. 🔐 |
| `jerry task complete <id> [--reason]` | 🏁 Complete a task despite its failed final checks, with your reason (recorded as your waiver). 🔐 |
| `jerry plan diff <id>` | What changed between plan versions. |
| `jerry plan revise <id> --scope <glob>` | Create the next plan version with a new scope. |
| `jerry approve <id> --stage plan\|implementation\|review-fix --version <n>` | ✅ Approve a plan, accept a report (`--review` / `--no-review`), or approve review fixes. 🔐 |
| `jerry settings` / `settings set review.mode optional\|required [--project <path>]` / `settings set qa.language pl\|en` | ⚙️ Show or change JERRY's settings. `qa.language` is the language of the human text in reports and findings: the change story, the finding cards and the QA scenarios. `set` 🔐 |
| `jerry reject <id> --stage … --version <n> --comment "…"` | ❌ Reject, or ask for changes. 🔐 |

### 🔍 Quality, review and reports

| Command | Purpose |
|---|---|
| `jerry findings` / `findings show <id>` | 🐞 Quality findings and their evidence. `show` prints one as a decision card: the severity as a word next to its code, the plain sentence, what happens if it is left, what will be changed, the effort and JERRY's recommendation. |
| `jerry findings set <id> <status>` | Accept, dismiss as false positive or won't fix, with a reason. 🔐 |
| `jerry review show <id>` | Review rounds, coverage, reviewer independence, open findings. |
| `jerry review skip <id>` | Waive the review, with a reason. 🔐 |
| `jerry report <id>` | 📄 The final report of a task (a draft until it is done). It opens with the change story you accepted with the implementation report. |
| `jerry events` | The latest recorded session events. |

### 📁 Projects and repositories

| Command | Purpose |
|---|---|
| `jerry project add [path]` | Add a project: JERRY works there from now on (default: the current repository). 🔐 |
| `jerry project remove <path>` | Stop working in a project; its open tasks stay. 🔐 |
| `jerry project list` | Your projects, their open tasks and last activity. |
| `jerry workspace list\|show <name>` | Workspaces: several repositories under one name, with their open tasks. |
| `jerry workspace create <name> <folder>… [--scan <folder>]` | Create a workspace; its repositories become projects. 🔐 |
| `jerry workspace add\|remove <name> <folder>`, `rename <name> <new>`, `delete <name>` | Change a workspace; removing and deleting keep the projects. 🔐 |
| `jerry repo scan [path]` | What JERRY detects: languages, commands, CI, API schemas, migrations. |
| `jerry repo profile [path]` | The project profile JERRY keeps, with commands as they run on this machine. |
| `jerry repo graph` | Links between your repositories (shared packages, API contracts). |
| `jerry repo map [path] [--search <words>] [--through <name>] [--json]` | 🗺️ The project map of a project (see 🗺️ Project map below): a summary; `--search` lists matching items, `--through` prints every path through one item as text chains. |
| `jerry workspace map <name> [--search <words>] [--through <name>] [--json]` | 🗺️ The joined map of a workspace's repositories, with the same options. |
| `jerry repo include` / `exclude <path>`, `repo list` | Older names for `project add` / `remove` / `list`. |

### 📊 Evals

| Command | Purpose |
|---|---|
| `jerry eval list` | The golden cases. |
| `jerry eval run` | Run cases as real Claude Code sessions (costs tokens) and compare with the baseline. |
| `jerry eval runs` / `show <runId>` / `status` | Runs, comparisons, calibration. |
| `jerry eval baseline <runId>` | Make a run the baseline. 🔐 |
| `jerry eval label …` | Your verdict on a rubric result, for calibration. 🔐 |
| `jerry eval plugin` | Claude Code's plugin evals for the JERRY plugin, never published. |

📏 **What a run measures.** Every attempt records, from the session's own transcript, its tokens (input, output,
cache reads and writes, subagents included), turns, tool calls by tool (Read/Grep/Glob separately from JERRY's own
tools) and cost. A run shows per case and variant the pass rate and mean (min–max) of each, and the change in mean
cost and tokens against the baseline; that change is information, only PASS → FAIL is a regression. Use
`--repeats 3` (or more) before reading anything into a difference: models vary.

⚖️ **Comparing variants.** A case can name variants: without JERRY's plugin (`"plugin": false`), with a JERRY tool
turned off (`"disallowedTools": ["mcp__plugin_jerry_guardian__get_history"]`), or on another model. `jerry eval run
--variants` (or **Compare variants** in the dashboard) runs them all; without it only the first runs. Graders can
apply to some variants only (`"variants": ["jerry"]`). The `history-reuse` case seeds an earlier JERRY task
(`setup.history`) and compares JERRY with and without `get_history` and Claude Code without JERRY. A comparison
runs variants × repeats real sessions (`history-reuse`: 3 × 3 on Sonnet, each capped at $1).

🧪 **Isolation.** Eval sessions run with `--setting-sources project,local` and `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`,
so your own settings, plugins and CLAUDE.md stay out while your Claude login still works. The session's init event
is checked: another plugin is reported with the attempt, and an attempt whose JERRY plugin did not load is an error.

### 💾 Your data

| Command | Purpose |
|---|---|
| `jerry data` | What JERRY stores and how much space it takes: per category, per project, backups, logs. |
| `jerry data prune [--done-older-than N] [--events-older-than N] [--evals-older-than N] [--backups-keep N]` | Delete old data: shows exactly what would go, then asks you to type `delete`. 🔐 |
| `jerry data forget <path>` | Delete everything JERRY knows about one project (not while it has open tasks). 🔐 |
| `jerry db backup` / `backups` | Back up the database now, or list backups. |
| `jerry db restore <file>` | Restore a backup (Core stopped). 🔐 |

🛟 Prune and forget always take a backup first (`pre-prune` / `pre-forget`), delete in one transaction and give the
space back. Open tasks and eval baselines are never pruned. Session events are removed automatically after 90 days;
everything else stays until you prune it, which is fine: JERRY's data is usually a few dozen MB.

💡 If your terminal shows boxes instead of emoji, set `JERRY_NO_EMOJI=1` for plain CLI output.

---

## 🖥️ Dashboard: JERRY Control Center

`jerry ui` opens `http://127.0.0.1:47823` in your browser. It shows:
- **Overview:** the guard state and what needs you;
- **Tasks:** tiles with filters (active, waiting for you, in review, finished, cancelled). A tile expands to the key
  facts and the decisions its state allows; a click opens the task's page with its plan, analysis, report, review,
  final report and history;
- **Projects:** your projects as tiles, each with its own page (profile, tasks, project map, links, data, review
  setting), and other repositories you can add;
- **Timeline:** session events;
- **Skills:** JERRY's skills and the ones you added: add, preview, switch off, update, remove; tabs filter the added
  skills by kind of change (a skill with no kind ticked shows under every kind);
- **Data:** what JERRY stores, with preview-first clean-up;
- **Evals:** where things stand (baseline, what changed since it, calibration) and the runs as rows; a click opens a
  run's own page with its cases against the baseline and **Make baseline**. **Run evals** starts `jerry eval run` in
  the background (after a confirmation: it starts real Claude Code sessions); its closable progress panel shows the
  output, can stop the run and opens the recorded run. It uses the CLI, plugin and cases that `jerry install` puts next
  to the installed Core; after updating from an older install, run `jerry install` once and restart Core;
- **⚙️ Settings** (bottom of the sidebar): review optional or required, the language of reports and findings (Polish
  or English: the change story, the finding cards, the QA scenarios and their labels), how decisions are confirmed,
  Claude usage collection and the usage bar, theme; inside the Jerry app also its own settings (start with Windows,
  notifications).

✅ Decisions are one click by default: approving or rejecting a plan, accepting a report or requesting changes,
approving or rejecting a fix plan, skipping the review, cancelling a task, adding or removing a project, deleting data,
forgetting a repository, installing or removing a skill and choosing an eval baseline each open a confirmation dialog
that shows what you decide, with the decision button ready (Enter confirms, Escape cancels); pause and resume act at
once. To type what a decision is about (the task ID, the path, the skill name or `delete`), turn on
**⚙️ Settings → Workflow → Type the ID or name to confirm decisions**. The `jerry` CLI follows the same switch: a y/N
question, or the typed ID, path or name.

📋 Tasks are listed as full-width bars: ID and state, title, project and last activity in one row; the chevron unfolds
the facts and the decisions in place.

🎨 It uses the shadcn/ui look with the Geist font, in light, dark or your system's theme. It is reachable only from
your machine and needs the one-time login link.

---

## 🗺️ Project map

How a project is built, for people who do not read code: the parts of the system (admin, seller, shop customer,
public, sign-in), the modules in each, every data model with its relations and database table, every API route
with the controller action and the services and other classes behind it, the front-end pages and the functions
that call the API, and every path through one item: *all paths through Order* runs from a shop page through the
request, the API route, the controller action and the service to the Order model and its table.

🧭 **What it shows.** Laravel (routes, controllers, models, relations, tables, services, jobs, observers…) and
Next.js (pages, imported files, API request functions, endpoint lists). In a workspace the front-end requests are
linked to the API routes they call, across the repositories. Every item and link says where it is written
(`file:line`) and how sure the scanner is: **exact** (read as written), **inferred** (derived by a rule, such as a
naming convention) or **uncertain** (a guess to check).

🔒 **How it is built.** Statically and read-only: JERRY reads the source files, runs no project command, never reads
`.env` files or configuration values and writes nothing into the repositories. It keeps structure only (names, paths,
relations, file:line), never code or values, in its own database, and rescans only the files that changed (by size,
time stamp and hash).

🤔 **What it cannot know.** Runtime behaviour, who is allowed to do what, and routes, classes or calls that the code
builds at runtime (an address put together from variables, a class chosen from configuration). That is why uncertain
links are marked, and why everything the scanner saw but could not resolve is listed with its file, line and reason
instead of being dropped; front-end requests that match no API route, and routes no front end calls, have their own
list.

🖥️ **In the dashboard.** A **Project map** card on a project's page and on a workspace's page shows the counts and
when the map was scanned; **Open the map** leads to its levels: the parts of the system, one part's modules (routes
by address, classes by role, models, pages, request functions), one item (what it is, where, how sure, its links in
plain words) and **Show all paths through this**, as readable chains and as a diagram with columns from pages to
tables. Search, a filter by part, a legend, a table view of the same items, and full keyboard use (Enter opens,
Escape goes up a level, arrow keys move through the diagram). Where you are is in the address, so Back works and a
link shows the same place. Labels follow the language setting (Polish or English). **Rescan** starts a new scan;
out-of-date, incomplete and truncated maps are marked.

🤖 **For Claude.** The read-only `get_project_map` tool answers one scoped question (a search, one item with its
neighbours, or every path through an item), capped in size and marked as data from the repository.

⌨️ **In a terminal.** `jerry repo map` and `jerry workspace map <name>` print the summary; `--search <words>` lists
matching items, `--through <name>` prints every path through one item as text chains, and `--json` gives the answer
as JSON.

### 🧭 Business flows

The map shows how a project is built; a business flow tells how something in it works: *placing an order and
paying*, *refunds*, *delivery*, *managing the menu*. A flow is Claude's account, in plain language (Polish or English,
your language setting): a title, a short summary, who takes part (customer, admin, seller, the system, an external
service) and a flowchart: up to 20 blocks joined by up to 30 arrows. A flow has one **start**, the screens and
forms a person sees or fills in (**input**), what the system or a person does (**action**), the places where it
branches (**decision**, a question with labelled arrows such as *Tak* / *Nie*) and one or more **ends**. Arrows may
lead back, so loops are drawn as they are: *wrong password* goes back to the login page. Each block says who acts
and what happens, without class or file names; every block other than the start and the ends rests on items of the
map and on the lines Claude read (`file:line`) as evidence, and a decision cites the line where its condition is
checked. Failure paths and branches are part of the chart; every flow also lists what it still does not cover
(other roles, rare paths).

▶️ **How to start it.** Run `/jerry:flows` in Claude Code. Claude proposes up to eight flows from the map, marks
the ones that already exist and asks which to describe; for each one you pick, a read-only flow analyst reads the
code and submits the flow to JERRY, at most three at a time. Nothing runs automatically: no flow is written unless
you ask.

✔️ **What JERRY checks.** Before it stores a flow: every item it names exists in the current map, every evidence
line is in range in a file the map tracks, and the chart is well formed: exactly one start and at least one end,
every block reachable from the start and able to reach an end, only decisions branch, and every arrow out of a
decision has its own label. An arrow between two blocks that rest on map items is joined by a link on the map
(directly or through one item) or explains why the flow
continues there (a queued job, a webhook, a return to an earlier screen). The text of blocks and arrows keeps to its
length limits, and nothing in it looks like an instruction to Claude or like a secret. What JERRY cannot check is
whether the story is true or complete: read it with the evidence next to it.

🏷️ **States.** A new flow is a **draft**. It becomes **accepted** when you accept it, bound to the exact text you
saw. When a cited file changes or a cited item disappears from the map, the flow is marked as **out of date** with the
files and items that changed; it is not rewritten on its own, and `/jerry:flows` redoes it only when you ask. Flows
written before flowcharts (an ordered list of steps) keep their text and their acceptance and are read as a straight
chain of blocks. An accepted flow is never replaced: to redo it under the same title, delete the old one first (or
give the new one another title).

🔐 **Only you accept or delete.** In the dashboard, on the project's map under **Flows**, each flow has its own page
with its story in words, the flowchart drawn top to bottom in the dashboard's own style, light and dark (rounded
start and end, slanted input blocks, rectangles for actions, diamonds for decisions, labelled arrows, dashed arrows
for loops back), the items and lines each block rests on, and **Accept** and **Delete**. Claude and its agents
cannot accept or delete a flow.

🤖 **For Claude.** `get_project_map` returns the flows of the items it answers about, or the flows you ask for:
accepted ones with their blocks and arrows, drafts only as a title and counts without their text, always labelled as Claude's account and as data. The flow
analyst runs on Sonnet 5.5 (medium) by default; change its model on the `/jerry:flows` skill page in the dashboard.

---

## 📊 Claude usage

JERRY shows your Claude usage like Claude's `/usage`: two small bars (`23%` · *5h session*, `41%` · *Week session*) at the top of every dashboard view
(and in the Jerry tray tooltip), and a **Usage** card on the Overview with plan limits, tokens and estimated cost per
day, model, project and VS Code vs terminal, plus how much JERRY itself adds.

Where the numbers come from (documented Claude Code features only; JERRY never reads your conversations or your
Claude login):
- **Plan limits** (5-hour and weekly %): Claude Code passes them only to its **status line**, which runs in terminal
  sessions. The VS Code extension does not run it, so JERRY shows the **last known** values with the time they were
  read. The limits are account-wide: one message in a terminal session refreshes them. Per-model weekly limits are not
  available from Claude Code. Readings older than 30 minutes are shown greyed out as "stale".
  - 💡 **Live limits while you work in VS Code:** turn on the Claude Code extension setting **Use Terminal**
    (`"claudeCode.useTerminal": true`). Claude then runs in the VS Code terminal, the status line works, and JERRY
    gets fresh limits after every answer. The extension needs the Claude Code CLI on your PATH: install it with
    `irm https://claude.ai/install.ps1 | iex` and add `%USERPROFILE%\.local\bin` to your user PATH if the installer
    did not, then restart VS Code.
  - 🔤 For a readable terminal: `"terminal.integrated.fontFamily": "Cascadia Code"` (or Geist Mono),
    `"terminal.integrated.fontSize": 14`, `"terminal.integrated.lineHeight": 1.3`; `/theme` and `/terminal-setup` in
    Claude. Windows Terminal is a good alternative outside VS Code.
- **Tokens and cost**: Claude Code's **OpenTelemetry** metrics, sent every minute to the local JERRY Core on
  `127.0.0.1` with a per-install key. Cost is an estimate at list price, not your bill.

In a terminal session, JERRY's part of the status line reads `🛡️ JERRY · Opus · high · 5h 23% · week 41% · $1.20`:
the session's model and reasoning effort (the session's own, not a subagent's; no effort for a model without
it), your plan's 5-hour and weekly limits (account-wide), and this session's estimated cost at list price as Claude
Code computes it (not your bill on a Pro/Max plan; back to $0 after `/clear`). Parts Claude Code does not pass are
left out.

⏱️ Claude Code passes the limits only after the first answer of a session. Until then JERRY shows the last values it
read in one of your projects, marked `~` (`5h ~23% · week ~41%`): they may have moved since, for example through
the VS Code extension or another device. The first answer replaces them with live values. A window that has reset
since it was read is left out. JERRY keeps only the two percentages with their reset and read times for this
(`JERRY_HOME\run\statusline-limits.json`), and nothing while it is paused with `jerry core stop`.

`jerry install` turns both on, after backing up `~/.claude/settings.json`. It writes only `statusLine` and a few
`env` keys (`CLAUDE_CODE_ENABLE_TELEMETRY`, `OTEL_*`). If you already have your own status line, it keeps running
next to JERRY's. If you have your own OpenTelemetry setup, JERRY leaves it alone and does not collect tokens.
Turn it off in **⚙️ Settings → Usage**, with `jerry usage disable`, or by installing with `--no-usage`; your previous
settings come back exactly. Only sessions in your projects are stored, apart from the account-wide limit
percentages.

### 🪙 Fewer tokens for the same work

- 🤖 **A model per subagent.** Each read-only analyst and reviewer runs on its own model and reasoning effort.
  Defaults: architecture and risk analysts, correctness and security reviewers on Opus 5.5 (high); quality
  analyst and design reviewer on Sonnet 5.5 (medium). Change them on the page of `/jerry:analyze` or
  `/jerry:review` in **Skills** (also in the Jerry app). Core writes the choice into the `model:`/`effort:` lines
  of the installed plugin's agent files, again after every `jerry install`; new sessions, or `/reload-plugins`,
  pick it up. *Session model* and *Session effort* follow the session. The implementer always uses the session's
  model.
- 🔎 **Analysis sized to the change.** `start_task` takes the kind of change, and JERRY suggests only the
  analysts it needs: none for docs, the quality analyst for tests or tooling, architecture and quality for
  backend work, all three for security, database, infrastructure, several repositories, or a focus on API
  schemas or migrations. All three when you ask for the full analysis. If the plan turns out to be a bigger
  change, the completeness check says which analysts did not run.
- 🔕 **Warnings once.** "No approved plan" reaches Claude once per session, subagent and repository (again after
  it worked under a plan). Every occurrence is still recorded as a deviation, and you still see the line each time.
- 📝 **Report drafts.** `/jerry:report` starts from `draft_report`: the files changed since the plan was
  approved (kind from Git, description from the plan where it names the file, out-of-scope files flagged), the
  latest recorded run of each test command, the plan's commit subjects and the report's language, plus the
  deviations JERRY recorded. Claude writes only the summary, the change story, missing descriptions, risks and QA
  scenarios, and runs the checks again. Output tokens are the expensive ones.
- 🧾 **Models for routine skills.** `/jerry:commit-message` (Sonnet 5.5, low) and `/jerry:artifact` (Sonnet 5.5,
  medium) run on a smaller model by default; `/jerry:report` keeps the session's. Change them on each skill's page
  (a **Model** card). A skill's model lasts from the moment it starts to the end of that turn, so whatever Claude
  does after it in the same turn runs on it too.
- 🔍 **Review sized to the change.** The correctness reviewer always reviews; the security reviewer joins for
  security, database, infrastructure or API work; the design reviewer for UI or refactoring; all three for more than
  10 changed files, several repositories, or a plan without a classification. A round completes when its reviewers
  reported; a reviewer you ask for in addition is welcome.
- 🧪 **The right test command.** Targeted tests use the test command of the package that holds all changed files
  (else the repository root's), not the first one the scan found.
- 🧠 **Project history for Claude.** JERRY gives Claude what it recorded about earlier work through the
  `get_history` tool: for the files, folders or words Claude names, the earlier tasks with what they changed in
  each file and why, the approach of their plans, deviations, your comments on plans and reports, findings you
  dismissed or that keep coming back, and analysts' observations with `path:line` evidence. Each file is marked
  `unchanged`, `changed` or `unknown` since then (content hashes), so Claude reuses fresh patterns and checks the
  rest. A new analysis reuses earlier analyst reports whose files have not changed. Claude asks for it on demand:
  the session start adds only one line when the repository has finished tasks. It covers the time JERRY has
  monitored the project; `jerry data prune` and `forget` clean it up with the rest.
- 📖 **Reading is not editing.** `sed -n …p`, `cut`, `nl`, `tac`, `tr`, `uniq` (one file), `tree` (no `-o`/`-R`)
  and PowerShell's `Compare-Object`, `Group-Object`, `Get-Member`, `Format-Wide` count as read-only commands.

---

## 🪟 Jerry, the desktop app (optional, Windows)

A small desktop app around the same dashboard. JERRY works fine without it.

- 🖥️ **Dashboard window**, signed in automatically. Closing the window hides it to the tray.
- 🛡️ **Tray icon** with JERRY's state and how many things wait for you. Menu: Open dashboard, Start Core / Stop Core,
  Settings…, Quit.
- ⚙️ **Settings** are part of the dashboard's **⚙️ Settings** page, in a **Desktop app** card below Appearance (start
  with Windows, notifications, sound, test notification), saved as you change them. The tray's Settings… opens that
  page. The dashboard may call only these three settings commands of the app; while Core is not reachable the app
  shows its own settings page instead.
- 🔔 **Notifications** when a plan, a report or a fix plan waits for your decision, when a task is done or blocked,
  and when Core stops unexpectedly. Clicking one (while it is on screen) opens that task's page. Pick the sound in
  Settings: the Windows notification sounds or none (Windows does not allow custom sound files for this kind of app).
- ⚙️ **Settings**:
  - 🚀 launch with Windows (off by default);
  - open the window at start;
  - notifications on or off, per type, with or without sound, plus a test notification.

If you installed the earlier "JERRY Desktop", uninstall it once in Windows Settings → Apps; Jerry keeps its settings.

**Install** from the release package: run `desktop/Jerry-<version>-x64-setup.exe`. It installs for your
Windows user, no admin needed. The installer is not code-signed, so Windows SmartScreen may ask once; check
`SHA256SUMS` first.

**Build it yourself** (needs Rust from [rustup.rs](https://rustup.rs) and Visual Studio Build Tools with
"Desktop development with C++"):

```powershell
corepack pnpm desktop:build                 # dist/desktop/Jerry-<version>-x64-setup.exe
corepack pnpm release --with-desktop        # the release package with the installer inside
corepack pnpm desktop:test                  # the app's Rust tests
```

🔒 The app talks to Core only on `127.0.0.1`, keeps the Core token in its own process, and gives the dashboard page no
access to the app. Links to other sites open in your browser. Its settings live in the app's own folder, not in
JERRY's data.

---

## 🧩 What is in this repository

```text
apps/core               🧠 JERRY Core: local HTTP API on 127.0.0.1, state, gate decisions, quality checks
apps/hook-bridge        🪝 Claude Code hook adapter: forwards tool calls to Core and enforces hard rules
apps/mcp-server         🔌 MCP server: Claude's tools for state, plans, reports, reviews
apps/dashboard          🖥️ JERRY Control Center (Vue 3, TSX, Vite), served by Core
apps/cli                ⌨️ the jerry command line
apps/desktop            🪟 Jerry, the desktop app (Tauri): tray, notifications and the dashboard (optional)
packages/contracts      📐 shared schemas and constants (Zod), the emoji vocabulary
packages/database       💾 SQLite (node:sqlite + Kysely): schema, migrations, backup and restore
packages/platform       🧰 JERRY_HOME, Core client, Claude Code discovery, safe file writes
packages/policy-engine  ⚖️ gate logic: paths, shell command classification, hard rules
packages/trace-engine   🧾 session events, data minimization and redaction
packages/workflow       🔄 task states and the transitions Core validates
packages/discovery      🔎 read-only repository scanner, project profile, repository graph
packages/quality        🐞 quality rule packs and targeted test selection
packages/evals          📊 golden cases, graders, eval runner, baselines
claude-plugin/          🧩 plugin files: manifest, hooks, skills, agents, plugin evals
evals/cases/            🧪 golden eval cases
tests/                  ✅ integration and end-to-end tests
scripts/                🛠️ build, release, live Claude Code check, hook benchmark
```

### 🗄️ Where JERRY keeps its data

Everything lives in `JERRY_HOME` (on Windows `%LOCALAPPDATA%\JERRY`): the database, logs, backups, project
profiles and the list of your projects. Nothing is written into your repositories, `.git` included. `jerry data`
shows what is there.

🔑 **Two tokens.** While Core runs it writes two credentials into `JERRY_HOME\run`:

- `core.json` holds the **agent token**. Claude Code's hooks, JERRY's MCP server and the status line use it. It
  only reaches what agents need (gate checks, events, plans and reports Claude submits, read-only views).
- `core-user.json` holds the **user token**. The `jerry` CLI and the desktop app use it. It is required for every
  decision (approvals, review skip, completing a task anyway, finding decisions, settings, projects, data), for
  dashboard login links and for stopping Core. The dashboard uses its own session.

Agents are blocked from reading JERRY's data folders and from running the user-only `jerry` commands, and such
attempts are recorded. A program running under your Windows account could still read these files, so treat this as
raising the bar, not as a sandbox. After updating JERRY, run `jerry install` (and rebuild the desktop app):
an older CLI or desktop app cannot make decisions with a newer Core.

---

## 👩‍💻 Development

```powershell
corepack pnpm install
corepack pnpm build          # dist/plugin, dist/core, dist/cli
corepack pnpm check          # typecheck + all tests
corepack pnpm release        # dist/release/jerry-<version>.tar.gz with checksums (--with-desktop adds the app)
node dist/cli/jerry.mjs --help
```

- 🧪 Install tests use an isolated `CLAUDE_CONFIG_DIR` and check that the real `~/.claude` does not change.
- 🤖 `node scripts/e2e-live.mjs` runs real Claude Code sessions (haiku) with the plugin loaded through
  `--plugin-dir`, without changing any settings.
- 🔐 No secret-shaped literals in the source, not even fake ones: tests build credential-like fixtures from
  fragments at runtime.
- 📝 Code, comments and this README are in English.
