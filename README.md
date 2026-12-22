# claude-workflow

My Claude Code setup: 12 mods I built, the skills I wrote, my global `CLAUDE.md`, my status line, and the third-party plugins I use. Copy all of it with one script, or install only the parts you want.

![Overview: chat on the left, activity pane on the right, one-row band above the prompt](docs/screenshots/overview.png)

*The screenshots show an earlier layout: the band is now one row at most, and the side pane starts at Session, then Tasks.*

## Quick start (everything)

```sh
git clone https://github.com/Abrar118/claude-workflow.git
cd claude-workflow
./install.sh
```

The script:
- adds this repo as a plugin marketplace and installs every mod and skill
- installs the third-party plugins listed below
- copies the status line script
- copies `CLAUDE.md`, but only if you don't already have one; otherwise it's saved next to yours as `CLAUDE.workflow.md`

Then merge the `statusLine` and `skillOverrides` blocks from [`settings.example.json`](settings.example.json) into `~/.claude/settings.json`, plus any other settings you want, and restart Claude Code.

A step-by-step guide with screenshots is in [`docs/setup-guide.pdf`](docs/setup-guide.pdf).

### On Windows

Run `./install.sh` from Git Bash. It installs everything the same way, and copies the PowerShell status line ([below](#status-line)) instead of the shell one.

The mods work with both of Claude Code's shells on Windows, Bash (Git Bash) and PowerShell:
- safety-guard also catches PowerShell and `cmd` deletes (`Remove-Item -Recurse`, `rd /s`), PowerShell writes to `.env` (`Set-Content`, `Out-File`) and `C:\` paths.
- push-preflight and format-on-edit start `npm`, `dart` and `gradlew` the Windows way, and push-preflight follows `Set-Location` and Git Bash's `/c/...` folders.
- pipelines and done-check also watch commands run in PowerShell.
- agent-panel shows background jobs' output and the file tree for `C:\` paths.
- Deletes inside Claude's scratchpad still ask on Windows, because it lies in your profile folder. On macOS and Linux they don't.

## Install one mod

This repo is a Claude Code plugin marketplace. At the Claude Code prompt:

```
/plugin install agent-panel --marketplace Abrar118/claude-workflow
```

Answer `y` to add the marketplace, then pick a scope (user is the default). From a shell:

```sh
claude plugin install agent-panel --marketplace Abrar118/claude-workflow
```

## My mods

Mods are Claude Code plugins that change the interface or hook into what Claude does.

| Mod | What it does |
|---|---|
| **agent-panel** | Side pane (`/subagents`) with tasks, a Session section drawn as bars (git, pipeline, prompt cache), background jobs, agents (model, effort, context use) and a live file tree. Adds a progress bar above the prompt and `progress`/`step` tools Claude uses to report its plan. |
| **assumption-log** | Claude logs assumptions that would be costly if wrong with an `assume` tool. The Assumptions pane (`/assumptions`) lets you mark each one right or wrong, or ask for a change. |
| **progress-guard** | Keeps agent-panel's task list honest: reminds Claude after 5 tool calls with no list, then after every 10 without an update, and shows a toast when a turn ends with the list still open. Needs agent-panel. |
| **prompt-deck** | At most one row above the prompt: a suggested next prompt, Commit & push, Compact, and a warning when the prompt cache or the context is about to run out. Nothing to say, no row. `/limits` opens a pane. |
| **prompt-queue** | `/aq` (or `/add-queue`) saves a prompt while Claude works; start it with `! ` to put it first. `/queue` opens a pane to send, reorder, edit or discard them, or send them one after another. Each project has its own queue, shared by its open sessions. |
| **pipelines** | A Pipelines tab (`/pipelines`): the branch's GitLab or GitHub pipeline by job, its MR or PR, your other open ones, a button that hands a failed job to Claude, and a toast when a run ends. Needs `glab` or `gh`, signed in. |
| **turn-meter** | Time, tool calls and cost for each turn, shown in agent-panel, plus a toast when a turn costs far more than usual. |
| **limit-guard** | Warns as the 5-hour limit fills up, and asks before starting subagents when it is nearly used up. |
| **safety-guard** | Asks before force pushes, pushes to main or development, merges into main, PR and MR merges (`gh`, `glab`, the GitHub tool), git commands that skip hooks, `rm -rf` outside Claude's scratchpad, hard resets, `DROP`/`TRUNCATE`, `migration:fresh`, Docker volume deletes, `flyway clean` and `.env` edits or shell writes. Block is the default answer. |
| **push-preflight** | Before `git push`, runs the repo's `format:check`, `lint` and `typecheck` scripts, and blocks the push if one fails. ESLint runs only on the branch's changed files, and never with `--fix`. |
| **format-on-edit** | After each edit, runs the project's own formatter (Prettier, `dart format` or Spotless), only where the project already uses one. |
| **done-check** | In NestJS repos, holds Claude back once from saying "done" or opening an MR until the affected e2e specs ran, a live endpoint was called and Swagger was checked after the last source edit. |

<p>
  <img src="docs/screenshots/agent-panel.png" width="32%" alt="agent-panel with three agents running">
  <img src="docs/screenshots/assumption-log.png" width="32%" alt="assumption-log pane">
  <img src="docs/screenshots/agents-running.png" width="32%" alt="Full view with agents running">
</p>

**About the theme:** the panes use colors from my Kitty terminal theme (background `#1d1d20`), set in each mod's `hooks/register.tsx`. Change them there to match your terminal.

**The mods share what they know:** agent-panel's Session section shows what turn-meter, prompt-deck and pipelines measure. Each works alone; a row is left out when its mod isn't installed.

**No longer here:** venv-auto and debug-on-paste, which I stopped using. They are still in the git history.

## My skills

**verify-outside-feedback**: when you paste a review, critique or list of suggestions, Claude splits it into points, checks each one, and sorts them into Fix, Skip, Ask or Your call, with evidence such as `file:line`, test output or a quoted source. Then it asks before changing anything.

```
/plugin install verify-outside-feedback --marketplace Abrar118/claude-workflow
```

**workflow-skills** bundles four more:
- **create-gitlab-mr** opens or updates a GitLab MR with `glab`: repo template, test evidence, uploaded screenshots, read back afterwards.
- **create-gh-pr** does the same for GitHub with `gh`.
- **repo-code-review** reviews the branch against the repo's own conventions with two reviewers and a fact-checker.
- **changelog** writes user-facing release notes between two git refs.

```
/plugin install workflow-skills --marketplace Abrar118/claude-workflow
```

## Status line

![Status line](docs/screenshots/statusline.png)

[`statusline/statusline-command.sh`](statusline/statusline-command.sh) shows the model and effort, repo or folder, git branch, a context bar, 5h usage with reset time and weekly usage. It needs `jq`. The open PR or MR moved to the Pipelines tab, so the line no longer makes a network call.

```sh
cp statusline/statusline-command.sh ~/.claude/
```

```json
"statusLine": { "type": "command", "command": "sh ~/.claude/statusline-command.sh" }
```

On Windows, [`statusline/statusline.ps1`](statusline/statusline.ps1) draws the same line in the same colors, set as 24-bit colors so it looks the same in Windows Terminal. It needs nothing else installed. Copy it to `~/.claude/` (`%USERPROFILE%\.claude\`), then:

```json
"statusLine": { "type": "command", "command": "powershell -NoProfile -ExecutionPolicy Bypass -File C:/Users/<you>/.claude/statusline.ps1" }
```

`powershell` (Windows PowerShell 5.1) ran this about twice as fast as a Microsoft Store `pwsh` (0.4 s against 0.9 s), which matters because the line redraws often.

## Pi agent

The status line and the agent panel also exist for the [Pi coding agent](https://pi.dev), in `pi/`:

```bash
pi install git:github.com/Abrar118/claude-workflow   # or, from a clone: pi install /path/to/claude-workflow
```

![Pi with the agent panel above the prompt and the status line below it](docs/screenshots/pi-agent-panel.png)

| | What you get | Switch |
| --- | --- | --- |
| **statusline** | Model and thinking level, repo and branch, context bar. The 5-hour and weekly use show only when the provider reports them in its response headers. | `/statusline` |
| **agent-panel** | Tasks, session (git, prompt cache, last turn, cost), running tools, subagents, tests and builds, changed files. While it is closed, one row above the editor shows the current task. | `/panel` or `Alt+A` |

- The panel sits above the prompt and takes at most a third of the screen, in one to three columns by width, because Pi has no side pane. The chat moves up for it; nothing is covered.
- Both use the same colors as the Claude Code mods, whatever Pi theme is on.
- The model fills Tasks through a `progress` tool; the list comes back when you resume or fork a session.
- Pi has no subagents of its own. The Agents section shows those run by Pi's example `subagent` extension, or any tool with the same result shape.
- On macOS, `Alt+A` needs Option set to act as Meta in your terminal; `/panel` always works.

Needs Node 22.19 or newer. Run the tests with `npm install && npm test`.

## CLAUDE.md

[`CLAUDE.md`](CLAUDE.md) is my global instructions file (`~/.claude/CLAUDE.md`): short answers, no over-engineering, simplest code that works, read before claiming, and run outside feedback through the skill above.

## Third-party plugins and skills I use

These aren't mine and aren't included here. Install them from their sources.

| Plugin / skill | By | Why I use it | Install |
|---|---|---|---|
| [superpowers](https://github.com/anthropics/claude-plugins-official) | official marketplace | Brainstorm → plan → TDD → debug → review process | `/plugin install superpowers@claude-plugins-official` |
| frontend-design | official marketplace | Distinctive UI, not template defaults | `/plugin install frontend-design@claude-plugins-official` |
| security-guidance | official marketplace | Security warnings while editing | `/plugin install security-guidance@claude-plugins-official` |
| claude-md-management | official marketplace | Audit and update CLAUDE.md files | `/plugin install claude-md-management@claude-plugins-official` |
| claude-code-setup | official marketplace | Suggests hooks, skills and MCP servers for a repo | `/plugin install claude-code-setup@claude-plugins-official` |
| remember | official marketplace | Saves session state between sessions | `/plugin install remember@claude-plugins-official` |
| github | official marketplace | GitHub MCP tools | `/plugin install github@claude-plugins-official` |
| [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | nextlevelbuilder | Searchable styles, palettes and font pairings | `/plugin install ui-ux-pro-max --marketplace nextlevelbuilder/ui-ux-pro-max-skill` |
| [impeccable](https://github.com/pbakaus/impeccable) | pbakaus ([impeccable.style](https://impeccable.style)) | Design direction, critique, polish and audits for frontend UI | See its README |
| design-system | claudekit, via the [ui-ux-pro-max CLI](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Design tokens and component specs | `npm i -g ui-ux-pro-max-cli && uipro init --global` |
| [Uncodixfy](https://github.com/cyxzdev/Uncodixfy) | cyxzdev | Optional cleanup for restrained UI; invoke with `/uncodixfy` | `git clone https://github.com/cyxzdev/Uncodixfy ~/.claude/skills/uncodixfy`, then apply `skillOverrides` below |

Also installed but used less often: `feature-dev`, `code-review`, `pr-review-toolkit`, `code-simplifier` and `swift-lsp` from the official marketplace.

### Keep Uncodixfy opt-in

Merge this into `~/.claude/settings.json` so Claude only loads Uncodixfy when you invoke `/uncodixfy`:

```json
"skillOverrides": {
  "uncodixfy": "user-invocable-only"
}
```

Use it for a requested cleanup pass. Choose one primary design skill per task to avoid conflicting style rules. The override preserves the upstream skill files when you update them.

## Antigravity CLI

The parts that also work in Google's [Antigravity CLI](https://antigravity.google/docs/cli/plugins) (`agy`) install as one plugin, from a clone:

```bash
node antigravity/install.mjs
```

It needs Node 22.13 or newer. Run it again after a `git pull` to update. It prints the few lines to add to `settings.json` for the status line.

| | In Antigravity |
| --- | --- |
| **safety-guard** | Blocks the same risky commands, `.env` edits and PR merges. `agy` skips a hook's question when tool permission is `always-proceed`, so it blocks and tells you what to reply, such as `allow force push`. That covers your next turn only, and only that kind of action. |
| **push-preflight** | Same: a push whose format, lint or type checks fail is blocked. |
| **format-on-edit** | Same: runs the project's own formatter after each edit. |
| **done-check** | Same: in NestJS repos, asks once for the e2e specs, a live endpoint and Swagger before "done" or a PR. |
| **Status line** | Repo and branch, context bar, 5-hour and weekly use of the model you are on. `agy` shows the model itself. |
| **Skills** | All five: changelog, create-gh-pr, create-gitlab-mr, repo-code-review, verify-outside-feedback. |

The plugin runs the same mod files as Claude Code, through a small adapter (`antigravity/run.mjs`), so a fix in `mods/` reaches both. Turn one off with `"enabled": false` under its name in the plugin's `hooks.json`.

Not ported: `agent-panel`, `prompt-deck`, `prompt-queue`, `pipelines`, `assumption-log`, `turn-meter` and `limit-guard` draw on the screen or need Claude Code's own events, which `agy` plugins do not have. `progress-guard` is not needed: `agy` shows its own step list.

Tests: `node --test antigravity/tests/*.test.mjs`

## How I use it all

See [WORKFLOW.md](WORKFLOW.md).

## Repo layout

```
.claude-plugin/marketplace.json   makes this repo installable with /plugin
mods/<name>/                      one folder per mod (manifest, hooks, tests)
plugins/<name>/                   my skills, packaged as plugins
antigravity/                      the Antigravity CLI plugin: adapter, status line, installer
statusline/                       status line scripts (sh, and PowerShell for Windows)
CLAUDE.md                         my global instructions
settings.example.json             the relevant parts of my settings.json
install.sh                        installs everything
pi/                               the Pi agent versions of the status line and agent panel
docs/                             screenshots, the PDF setup guide and its HTML source
```

## Developing the mods

Each mod has tests: `claude plugin test mods/<name>`. To run a mod from a local folder without installing it, start Claude Code with `claude --plugin-dir mods/<name>`.

## License

MIT for my own files (see [LICENSE](LICENSE)). The third-party plugins and skills above belong to their authors and are under their own licenses.
