---
name: create-gh-pr
description: "Draft concise GitHub pull request descriptions or create and verify GitHub pull requests from branch changes. Use when asked to create/open a GitHub PR or generate a PR description."
---

# Create GitHub Pull Request

Subagents: always set Agent `model` to `sonnet` (`haiku` for trivial lookups/extraction); never opus or inherit. Do not fork context.

## Scope

- Description request: draft only; no push, create, or edit.
- Create/open request: push the committed branch if needed; do not commit uncommitted changes unless asked.
- Keep the user's repo, base, head, title, draft status. Never merge, change repo settings, or add reviewers unauthorized.
- Follow repo instructions and hooks; never `--no-verify`, skip hooks, or force-push. Inspect push hooks first; if a required hook conflicts with an explicit restriction, stop and explain.

## Inspect the Branch

1. Check working tree, branch, upstream, remotes. Keep unrelated/uncommitted work out; if requested changes are uncommitted, ask unless committing is authorized.
2. Resolve the repo from the remote; check `gh auth status`. Use `--repo OWNER/REPO`.
3. Resolve base from the request, repo guidance, recent PRs (`gh repo view --json defaultBranchRef`). Ask if ambiguous.
4. Inspect `git log BASE..HEAD` and `git diff BASE...HEAD`; confirm intended changes and at least one commit ahead.
5. Check `gh pr list` for an open PR with the same head/base; reuse it, no duplicate. Edit it only if the user asked or to fix this operation's own failed write.
6. Ticket: user arguments, then branch/commits. Reuse a verified tracker domain from repo guidance or an existing PR. Never invent a ticket URL; none -> Tickets `None`.

## Writing Rules

- Max 150 words (excluding labels, ticket links, media); more only for a migration, compatibility, security or verification gap.
- Description: 2-3 bullets (max 5 for separate changes), each the problem fixed or resulting behavior. Group details; no file inventories, commit histories, repeats.
- Testing: 1-2 sentences of relevant checks and results. Mention a failed/unrun check only if it leaves a material gap. State required deployment actions and breaking changes.
- Reuse verification evidence that applies to the final code. Omit session history, routine reruns, unused build commands, agent activity, tool setup (except a limitation explaining an unresolved gap).
- Cut every sentence that does not help the reviewer understand behavior, assess risk, verify, or deploy.

## Draft

Title: concise, repo-conventional, covering the combined change set. Build from commits and diff, not filenames.

- MUST spawn exactly one drafting subagent. Give it the commit/diff summary, modules, ticket link, conventions, exact verification results, the writing rules and format below. It returns only the Markdown description, no outer code fence.
- If it cannot launch or returns unusable output, stop and report; do not draft locally.
- Check the result against evidence and rules; have the same agent fix it, never spawn another.
- Leave the testing assurance unchecked if required tests were not run, verification is incomplete, or there are breaking changes. Do not claim browser verification from unit tests, builds, or API checks.

## Format

Keep these sections and separators unless the user asks otherwise. Check the assurance only when evidence supports it.

```markdown
# Description

- adds ...
- fixes ...

---

## Modules Affected

*<comma-separated list of affected modules>*

---

## Testing & Breaking Changes

<Relevant checks and results in 1 to 2 sentences. Add material gaps or breaking changes.>

- [x] **You assure that you have tested the modules properly and there are no breaking changes**

---

## Tickets

- [PROJECT-XXX](https://your-domain.atlassian.net/browse/PROJECT-XXX)
```

Draft-only: output it in a fenced `markdown` block and stop; no approval wait.

## Create

1. Save the draft as UTF-8 Markdown (real line breaks, no outer fence) in a task-specific temp dir outside the repo. No extra approval needed to publish it.
2. Pass it with `--body-file`; never `--body`, `echo`, double-quoted strings, or `JSON.stringify` (backticks/`$()` execute, escaped newlines become literal `\n`).
3. Push with normal hooks if the remote head is missing or behind; verify the push finished and the remote matches before creating. A running hook is not a completed push.
4. Create with explicit repo, base, head, title, body file; `--draft` only if requested or required by policy.

```bash
gh pr create --repo OWNER/REPO --base BASE --head HEAD \
  --title 'Concise repository-compliant title' \
  --body-file /absolute/path/to/temporary/pr-body.md
```

## Attach Images and Videos

`gh` can upload files (<https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli>). Never say it cannot; never commit screenshots or use an assets branch.

- `--attach PATH` on `gh pr create`, `gh pr edit`, `gh pr comment`; repeat per file, up to 50. Needs push access. Check support with `gh pr create --help`.
- To place an image, reference it in the body with the exact string passed to `--attach`, e.g. `![Alt text](./screenshots/TICKET/01-state.png)`; `gh` rewrites it to the `user-attachments` URL.
- Unreferenced files are appended in flag order; set alt text with `--attach 'PATH#Alt text'` (videos have none).
- Selected screenshots: each ticket's key states under `## Screenshots` between Description and Modules Affected, bold label per ticket, short captions, long galleries in `<details>`; keep an explicitly requested full set.
- On partial upload failure `gh` still creates the PR, exits non-zero, prints the URL. Read the PR back, then fix with `gh pr edit --attach`; no second PR.

```bash
gh pr create --repo OWNER/REPO --base BASE --head HEAD \
  --title 'Concise repository-compliant title' \
  --body-file /absolute/path/to/temporary/pr-body.md \
  --attach ./screenshots/TICKET/01-state.png \
  --attach ./screenshots/TICKET/02-state.png
```

## Verify the Live PR

A URL is not enough. Read it back:

```bash
gh pr view PR_NUMBER --repo OWNER/REPO \
  --json url,title,body,baseRefName,headRefName,state,isDraft
```

- Compare title, body, base, head, draft with intent. Body must match the temp file exactly (real line breaks, literal Markdown); only attached paths turning into `user-attachments` URLs may differ.
- With attachments: every referenced path rewritten, none left local, no unexpected appended images.
- Check for literal `\n`, stray output, missing sections, a published outer code fence.
- On timeout or uncertain result, query before retrying; no duplicates.
- Fix this operation's own mismatch with `gh pr edit PR_NUMBER --repo OWNER/REPO --body-file /absolute/path/to/temporary/pr-body.md` (plus `--title` if needed), then re-read. If it still fails, stop and report the actual state.
- After verification, remove only the task's temp file and dir.

Reply with the verified URL and brief status incl. any blocker. Show the full description in a `markdown` block only for draft-only or when asked.
