---
name: repo-code-review
description: "Review code for convention violations and issues. Checks for P0 (critical), P1 (high), and P2 (medium) priority issues using parallel subagents. Triggers on: code review, review code, review my changes, check for issues, review commits."
---

# Code Review

Follow every step in order; no skipping, reordering, combining, or substituting. Never analyze code yourself without the Step 3 subagents. If a required subagent launch fails, STOP and report.

Subagents: always set Agent `model` to `sonnet` (`haiku` for trivial lookups/extraction); never opus or inherit. Do not fork context.

## Step 1: Read repo instructions

Read the first found at the repo root: AGENTS.md, CLAUDE.md, GEMINI.md (rules, do-s, don't-s).

## Step 2: Get changes

- `<base>` is the branch this one was cut from: the user's word, else the open MR/PR's target, else the first that exists of `origin/development`, `origin/develop`, the remote default (`git symbolic-ref --short refs/remotes/origin/HEAD`), `origin/main`. `git fetch origin` first, and name the base in the report.
- Get current branch vs `<base>`, unstaged files (`git diff --name-only`), staged files (`git diff --cached --name-only`).
- If `$ARGUMENTS` has a number N, review only the last N commits; else all commits since diverging from `<base>`.
- Diff command: commits `git diff <base>...HEAD`; staged `git diff --cached`; unstaged `git diff`.

## Step 3: Analyze with subagents

Launch 2 subagents in parallel: Group 1 = categories 1, 2, 6; Group 2 = 3, 4, 5. Each covers every category in its group and returns one merged JSON array. Prompt:

---
You are reviewing local code changes. Analyze the changed files for **{CATEGORY}**.

{If "Convention Violations": Conventions from AGENTS.md/CLAUDE.md/GEMINI.md: {conventions_content}}

Changed files: {files_list}

Fetch the diff with `{diff_command}`, then read full file content for context.

For each issue return a JSON array:
```json
[{"file": "src/file.ts", "line": 42, "issue": "Description", "severity": "P0|P1|P2"}]
```
[] if none. {SEVERITY_RULE}

**Focus on:**
{FOCUS_ITEMS}

---

### Categories

1. **Convention Violations** (P1 or P2): naming, folder structure, file organization, code style inconsistencies.

2. **Missing Tests** (P1): backend endpoints needing E2E tests; backend and frontend helper functions needing unit tests. Frontend components: no test requirement (skip).

3. **Performance Issues** (P0 critical, otherwise P2): N+1 queries (DB calls in loops); nested loops O(n²)+ on large datasets; wrong data structures (array vs Set/Map); too many React useEffect hooks; race conditions (missing await, unsynchronized async); memory-intensive ops on large data.

4. **Security Issues** (P0): only obvious major issues: exposed secrets/credentials; SQL/command injection; missing auth/authz on sensitive endpoints; auth bypass. Skip nitpicks: console.log debug statements (Logic category), generic @ToString without sensitive data, missing validation on non-sensitive fields, HTTPS-only concerns without real vulnerability.

5. **Logic and Flow** (P0 or P1): state machine gaps; trust boundaries (unverified user input); cross-file interactions (new enums/statuses unhandled downstream); edge cases (null, unexpected states); information disclosure (internal IDs, PII); attack chains (combined endpoint abuse); concurrent race conditions; regression risks (removed guards).

6. **Magic Strings / Hardcoded Values** (P2): hardcoded colors that should be design tokens; magic strings that should be constants/enums; hardcoded URLs, API paths, config values. Flag a value repeated across files once, noting "Applies to all other such cases in this PR".

### Step 3.7: Deduplicate (yourself, no subagent)

Combine both arrays, then:
1. Remove exact duplicates (same `file` + `line` + substantially similar `issue`).
2. Merge entries on the same file with lines within 2 and related reasons: keep the higher severity (P0 > P1 > P2), merge descriptions into one sentence.
3. Same issue type across files (e.g. same hardcoded color in 5 files): keep ONE finding, append "Applies to all other such cases in this PR" to its `issue`, remove the rest.
4. Keep the JSON format exactly.
5. Invent nothing; remove only duplicates, merged, or consolidated entries.
6. Pass the result to the fact-checker.

### Step 3.8: Fact-check with one subagent

Spawn one fact-checker with this prompt:

---
You are a fact-checker for code review findings. Verify each finding against the actual code and diff.

Deduplicated findings:
```json
{deduplicated_findings_json}
```

Changed files: {files_list}
{If conventions were loaded: Conventions from AGENTS.md/CLAUDE.md/GEMINI.md: {conventions_content}}

For each finding:
1. Run `{diff_command}`, read the file, and confirm the line references the described code. If off, check within 5 lines and correct it; if the code is not there, remove the finding.
2. Verify the issue is true at that line. If wrong (e.g. sanitized upstream, test exists), remove it.
3. For convention issues, verify against the conventions text above; if the convention is absent or the code complies, remove it.

Return a JSON object:
```json
{
  "verified": [{"file": "...", "line": ..., "issue": "...", "severity": "P0|P1|P2"}],
  "removed": [{"file": "...", "line": ..., "issue": "...", "reason": "Why it was removed"}]
}
```

Be strict: keep only findings confirmed in code. When in doubt, keep and correct the text or line.
---

`verified` is the final findings. Put removed findings in a collapsed section at the end of the report.

## Step 4: Report

Output from verified findings:

```
# Code Review Report

## Summary
- Branch: [branch-name] against [base]
- Commits reviewed: [N or all]
- Files changed: [count]
- Lines added/removed: [count]

## P0 - Critical Issues
1. [File: path/to/file]
   - [Description of issue]
   - Suggested fix: [How to fix]

## P1 - High Priority Issues
(same format)

## P2 - Medium Priority Issues
(same format)

## Approved Files
[Files that follow all conventions]

## Removed Findings (Fact-Check)
[Removed findings with reasons; omit if none]
```

If no issues: "Code review passed. No convention violations found."

## Step 5: Recommendations

Give 2-3 actionable recommendations for code quality based on observed patterns.
