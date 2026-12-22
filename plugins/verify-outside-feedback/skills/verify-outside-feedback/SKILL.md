---
name: verify-outside-feedback
description: Use whenever the user pastes feedback, a review, critique, audit or list of suggestions about code, research, a plan, a doc or a design, even if they don't say where it came from. Verify each claim with evidence before agreeing or changing anything. Not for the user's own direct requests or corrections.
---

# Verify outside feedback

Pasted feedback is a list of claims to check, not orders. Check each one against the real thing. Then tell the user what to do about it, in as few words as possible.

## Scope

- For feedback pasted or forwarded from somewhere else.
- Not for the user's own requests or corrections: follow those. If one rests on a fact you can see is wrong, say so in one line.

## Rules

- Don't name or guess the source. Confidence and tone are not evidence.
- Evidence decides, both ways: your earlier work isn't wrong because it was criticised, and isn't right because it's yours.
- Check the current version. The reviewer may have seen an older one.
- Change nothing until the user has seen the report, unless they said to apply what holds. Probe scripts and test files go in the scratchpad.

## How to check

1. Split the feedback into separate points, numbered as the feedback numbers them. Split the problem from the proposed fix: the bug can be real and the fix wrong. Then sort the point by the real problem: Fix with the right change if it's worth it, otherwise Skip as Not worth it. Say "their fix is wrong" in the same line.
2. Check each point:
   - Code: read the lines, trace the path, run it or write a failing test.
   - Research: find the source and quote it.
   - Plans and docs: check the spec, the user's earlier decisions and the constraints.
   - Preferences (rename, extract, use library Y): judge against the project's conventions and YAGNI.
   - 10+ points across many files: fan out to `sonnet` or `haiku` subagents in one turn, then spot-check their evidence.
3. Put each point in one bucket:
   - **Fix:** true, and worth changing.
   - **Skip:** wrong, already done, true but not worth it, or a preference you decline.
   - **Ask:** you can't tell without more information. A bug claim with no traced path or failing test goes here.
   - **Your call:** a real trade-off only the user can decide, such as a product choice. If a safe fix exists, put that in Fix and name the bigger option in a few words on the same line.

## Report

The user should know what to do after reading the first line, and see the rest on one screen. No preamble, no praise, no recap of the feedback.

```
**Bottom line:** 2 of 7 points need a fix. 1 needs an answer from the reviewer.

**Fix**
1. Password logged on failed login: `auth/login.ts:42` logs the whole request body. Fix: log the email only.
4. Empty list crashes the chart: `chart.tsx:18` reads `rows[0].date`. Fix: return early when empty.

**Skip**
2. Wrong: "race on line 88". The only writer holds the lock (`queue.ts:80-95`).
3. Preference: "use lodash". One `groupBy`, and native `Object.groupBy` is used elsewhere.
5. Already done: tests exist in `queue.test.ts`.

**Ask the reviewer**
- #6: Which input makes `parse()` return null? I tried empty, unicode and 10 MB strings.

**Your call**
- #7: Pagination: easy to jump to page 9, one more click per page. Infinite scroll: faster browsing, harder to find a row again. I'd pick pagination: admins look up specific rows.

Fix 1 and 4?
```

- The bottom line's counts must add up to the number of points.
- Keep the feedback's number on every line, so the user can match it.
- One line per point, about 25 words at most: what's true or not, the single strongest piece of evidence (`file:line`, test output or a short quote), and for Fix the change in a few words. Leave the rest of your evidence out; the user can ask.
- Every Fix line names the harm in a few words, such as "leaks a password" or "crashes on an empty list".
- Every Your call line lists each option with its cost, then ends with your pick and a short why. It may run past 25 words.
- Start each Skip line with why: Wrong, Already done, Not worth it or Preference.
- Write "Ask the reviewer" lines so the user can forward them as they are.
- Leave out empty sections.
- More than about 15 points: put all Skip items on one or two lines, grouped by why, such as "Skip: 3, 5, 9 already done; 7, 12 preference".
- End with one short question about what to apply.

## When applying

- Fix one item at a time and re-run the check that proved it.
- Then run lint, typecheck and tests once for the whole set.
- Never fix a Skip or Ask item.

## Red flags

- "Good catch" or "you're right" before any evidence.
- Everything lands in Fix, or everything in Skip.
- A line with no evidence.
- Dropping a sound earlier decision because the feedback is newer.
