---
name: changelog
description: "Generate user-facing release notes between git refs or tags, single repo or web/backend monorepo. Use for changelog and release-note requests."
---

# Changelog Generator

Generate a stakeholder-facing changelog between git refs while filtering low-signal technical commits.

---

## Instructions

1. Parse `$ARGUMENTS`:
- Accept `<from> <to> [--web|--backend|--both]`
- Accept `<from>..<to> [--web|--backend|--both]`
- If malformed or missing refs, stop and print:
`Usage: /changelog <from> <to> [--web|--backend|--both]`

2. Resolve target repository scope:
- If flag provided, respect it.
- If no flag, auto-detect from cwd path containing `web` or `backend`.
- If there is no flag and the current directory is one git repo with no sibling web/backend repo, use that repo.
- If still ambiguous, stop and ask user to specify `--web`, `--backend`, or `--both`.
- For monorepos, look for likely repo dirs in current directory and up to 3 parents:
  `core-platform-web`, `core-platform-backend`, `web`, `backend`.
- Verify each selected repo is a git repo.

3. Validate and normalize refs for each repo:
- Try ref as-is.
- Try adding leading `v`.
- If ref starts with `v`, try stripping `v`.
- If unresolved, stop with:
`Error: Tag/branch '<name>' not found`
- Include recent tags hint:
`git tag --sort=-version:refname --merged HEAD | head -5`

4. Pre-flight checks in each repo:
- Confirm git repo: `git rev-parse --git-dir`.
- Count commits in range: `git log --oneline <from>..<to> | wc -l`.
- If zero, report no commits found and stop early.

5. Extract commit data:
- Run `git log --stat --oneline <from>..<to>`.
- Keep newest-first order.
- For `--both`, process web then backend, then collapse all included items into a single output.

6. Filter for stakeholder-visible UI/workflow changes:
- Include commit when at least one is true:
  - Files touch UI/app surfaces (`pages/`, `components/`, `modules/`, `src/`, `app/`, `public/`, `*.tsx`, `*.jsx`, `*.css`, `*.scss`).
  - Message indicates clearly user-visible workflow impact (`fix`, `bug`, `improve`, `add`, `new`, `feature`, `workflow`, `import`, `export`, `activation`).
- Exclude commit when all true:
  - Only tests (`*.test.*`, `*.spec.*`) or
  - Message starts `chore:`, `refactor:`, `docs:` with no user-visible signal or
  - Only build/config churn (`package.json`, `tsconfig*`, `webpack*`, `.eslintrc*`, similar).
- Also exclude infra-only/internal-only changes with no clear end-user behavior change.

7. Categorize commits:
- `feat:` -> `New Features`
- `fix:` or `perf:` -> `Bug Fixes`
- No prefix:
  - If message implies new capability, use `New Features`
  - Otherwise use `Bug Fixes`

8. Rewrite descriptions for stakeholder release notes:
- Strip conventional prefix and ticket IDs.
- Write like a tired-but-clear product engineer summarizing real fixes for teammates, not like marketing copy or an AI release-note generator.
- Keep plain-language user impact focused on UI/workflow outcomes.
- Prefer natural verbs and concrete states: "shows up", "gets stuck", "turned off", "does not leak", "no longer appears".
- Avoid corporate polish such as "enhanced", "streamlined", "optimized", "seamless", "robust", "leveraged", "utilized", "improved user experience", or "across the platform" unless the commit truly says that.
- Avoid internal jargon, repo details, and implementation terminology.
- Keep each bullet concise, but allow a little human rhythm instead of compressing everything into generic noun phrases.

9. Format output as markdown code block:

```markdown
**Stakeholder Changelog**

**New Features**
- ...

**Bug Fixes**
- ...
```

- Never split output by repository.
- Always collapse eligible items across selected repos into the two sections above.

10. Error output format:
- Print explicit single-line error:
`Error: <reason>`
- Do not emit partial changelog when validation fails.

## Quality Checklist

- Accept both two-arg and range syntax.
- Normalize refs with/without `v`.
- Handle mono-repo `--both` extraction ordering (web first), while keeping final output collapsed.
- Exclude non-user-facing commit noise and infra-only/internal-only noise.
- Preserve newest-first ordering.
- Always return fenced markdown output on success.
- Output exactly two sections only: `New Features` and `Bug Fixes`.
