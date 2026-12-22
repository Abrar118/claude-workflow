---
name: create-gitlab-mr
description: "Create, update or draft a GitLab merge request from the current branch with glab: repo template, Jira link, test evidence and uploaded screenshots, read back after creation. Use when asked to create/open/raise an MR, push and open an MR, or write or update an MR description in a GitLab repo. For GitHub use create-gh-pr."
---

# Create GitLab Merge Request

## Limits

- Description request: draft only, no push or create.
- Create request: push the committed branch if needed. Commit uncommitted work only if the user asked for it; otherwise ask.
- Never merge, approve, retry jobs, or post comments. Add a reviewer only when the user names one.
- Never `--no-verify`, never force-push without asking.
- Run every `glab` command from inside the repo: it takes the project from the folder and fails elsewhere.

## 1. Look

1. `git status --short`, branch, upstream, `git fetch origin`. Name unrelated uncommitted files and leave them out.
2. Target: the user's word, else `development`. If the branch was cut from another open feature branch, it is **stacked**: target that branch, open as draft, and note "Depends on !N".
3. `git log origin/<target>..HEAD` and `git diff origin/<target>...HEAD --stat`, then read the diff. Every commit must belong to the change.
4. Existing MR: `glab api "projects/:id/merge_requests?state=opened&source_branch=<url-encoded branch>"`. If there is one, update it; never open a second.
5. Ticket: the user's word, else the branch name. None: ask.

## 2. Check

The evidence must be about the code being pushed. Run what is missing:

- lint and types on the changed code; every e2e and unit spec that touches it;
- for an API change, the live endpoint and Swagger on the local server.

If a spec fails, check it on clean `development` too before calling it unrelated, and say so in the MR. Screenshot the passing runs. Never write a check or count that was not run.

## 3. Write

Title: `type(TICKET): present-tense description`, at most 100 characters.

Write the body to `<scratchpad>/mr-<TICKET>.md`. Start from the repo's `.gitlab/merge_request_templates/Default.md` when it exists (its headings win); otherwise use this. About 150 words without links and images, for a reviewer: behaviour, not a file list or a story of the session.

```markdown
## Description of Change

<One or two sentences: the problem and what happens now.>

- <behaviour added or fixed>

**Modules affected:** <list>

**Breaking changes:** <None | what the client or deploy must do; name migrations and new env vars>

---

## Associated Ticket Link(s)

- <tracker link for TICKET; take the address from the repo's docs or an earlier MR, never invent one>

## Related Merge Request(s)

- <None | Depends on !N | frontend MR>

## Screenshots / Screen Recordings for the feature

<Images, or "No UI change". For an API: the live response or the Swagger entry.>

## Screenshot of the tests passing

- Unit: <n> passed
- E2E: <n> passed (<specs run>)

<Images>
```

**Images:** look at each one first: no tokens, cookies, real names, emails or phone numbers. Upload, then paste the returned `markdown` where it belongs:

```bash
glab api --method POST projects/:id/uploads --form "file=@/abs/path/tests.png" | jq -r .markdown
```

Never commit screenshots. If an upload fails, say which image the user must drag in.

Draft-only request: show the body in a `markdown` block and stop here.

## 4. Push and create

1. `git push -u origin <branch>` with hooks on. Wait for it, then check that `git ls-remote origin <branch>` equals `git rev-parse HEAD`.
2. Create:

```bash
glab mr create --source-branch <branch> --target-branch <target> \
  --title 'type(TICKET): ...' --description-file <scratchpad>/mr-<TICKET>.md \
  --assignee @me --squash-before-merge --remove-source-branch --yes
```

- Stacked or unfinished: add `--draft`.
- Long-lived feature branch, promotion or backmerge: leave out `--squash-before-merge` and `--remove-source-branch`.
- If it times out, look for the MR (step 1.4) before trying again.

Update: `glab mr update <N> --description-file <file>`. First read the live description and keep what others added, ticked boxes and images included.

## 5. Read it back

`glab mr view <N> -F json`: title, source, target, draft, squash and assignee are as meant, the description equals the file, and there is no literal `\n` or empty section. Fix a mismatch with `glab mr update`.

Reply with the MR link, its target, and anything not checked. With the `pipelines` mod, `/pipelines` follows the pipeline.
