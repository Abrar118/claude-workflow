# My workflow

How I work with Claude Code day to day, and where each mod, skill and plugin fits.

## The loop

| Step | What happens | What helps |
|---|---|---|
| 1. Idea | I describe what I want, often by voice. Claude asks questions until the goal is clear. | `superpowers:brainstorming` |
| 2. Plan | Claude writes a plan with numbered tasks. The tasks show up in the side pane with a progress bar. | `superpowers:writing-plans`, **agent-panel**, **progress-guard** |
| 3. Build | Claude works through the tasks test-first. It logs the guesses that would be costly if wrong, so I can mark them without stopping it. | `superpowers:test-driven-development`, **assumption-log** |
| 4. Queue | New ideas while Claude is busy go into a queue instead of interrupting. | **prompt-queue** (`/aq`) |
| 5. Debug | When I paste an error, Claude debugs step by step instead of guessing. | `superpowers:systematic-debugging` |
| 6. Review | Claude reviews the diff. If I paste outside feedback, every claim gets checked with evidence before anything changes. | `/code-review`, **verify-outside-feedback** |
| 7. Verify | Before Claude says done in a NestJS repo, the affected e2e specs, a live endpoint and Swagger must be checked. | **done-check** |
| 8. Ship | Formatting runs on every edit. Lint, typecheck and format checks run before a push. Risky commands, pushes to main or development and any merge need my OK. The pipeline shows in its own tab. | **format-on-edit**, **push-preflight**, **safety-guard**, **create-gitlab-mr**, **create-gh-pr**, **pipelines** |

## Watching cost and limits

- **prompt-deck** stays out of the way until the prompt cache or the context is about to run out, or it has a next prompt to suggest.
- **agent-panel**'s Session section shows git state, the pipeline and the cache as bars.
- **turn-meter** adds the time, tool calls and cost of each turn there, and shows a toast when a turn costs far more than usual.
- **limit-guard** warns as the 5-hour limit fills up, and asks before starting subagents when it is nearly used up.
- The **status line** shows the model, effort, repo, branch, context bar and limits at a glance.

## Habits (from my CLAUDE.md)

- Short answers. No unrequested features, refactors or abstractions.
- The simplest code that works: reuse what's in the codebase, then the standard library, then dependencies that are already installed.
- Read the code before making claims about it.
- Use subagents only when fanning out across many items.
- Use `rg` instead of `grep`.

## Setup

- Terminal: [Kitty](https://sw.kovidgoyal.net/kitty/) with a dark theme (background `#1d1d20`). The mod panes use the same colors, hardcoded.
- Claude Code in fullscreen TUI mode, with voice input on.
- Model: Opus by default; Sonnet for lighter sessions.
