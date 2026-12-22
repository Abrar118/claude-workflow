import type { EngineInterface, Register } from 'claude-code'

const RISKY: [RegExp, string][] = [
  // Every git rule reads `git ... <subcommand>`: options before the subcommand (`-C x`, `-c k=v`) never hide it.
  // -f alone or in a cluster (`-fu`), --force, --force-with-lease, or a +refspec (`git push origin +main`)
  [/\bgit\b[^;&|\n]*?\spush\b[^;&|\n]*(\s--force\b|\s-[a-zA-Z]*f[a-zA-Z]*(?![\w-])|--force-with-lease|\s\+[\w./-])/, 'force push'],
  // -r / -R / -rf / -Rf / -r -f / --recursive anywhere in the flags; not `git rm`, not `docker run --rm`
  [/(?<![\w.-])(?<!\bgit\s)rm\s(?:[^;&|\n]*\s)?(-[fiIdv]*[rR][fiIrRdv]*|--recursive)(?![\w-])/, 'recursive delete'],
  // PowerShell: Remove-Item and its aliases with -Recurse or any prefix of it, gci -Recurse | Remove-Item, .NET
  [/(?<![\w.-])(?<!\bgit\s)(Remove-Item|rm|ri|del|erase|rmdir|rd)\s(?:[^;&|\n]*\s)?-(r|re|rec|recu|recur|recurs|recurse)(?![\w-])/i, 'recursive delete'],
  [/\b(Get-ChildItem|gci|dir|ls)\b[^;\n]*\s-(r|re|rec|recu|recur|recurs|recurse)(?![\w-])[^;\n]*\|\s*(Remove-Item|rm|ri|del|erase)\b/i, 'recursive delete'],
  [/\[(System\.)?IO\.Directory\]::Delete\([^)]*,\s*\$true\s*\)/i, 'recursive delete'],
  // cmd: rd /s, rmdir /s, del /s (also glued, as in /q/s)
  [/(?<![\w.-])(rd|rmdir|del|erase)\s[^;&|\n]*?(?<=\s|\/[a-z])\/s(?!\w)/i, 'recursive delete'],
  [/\bgit\b[^;&|\n]*?\sreset\s+--hard\b/, 'hard reset'],
  [/\bgit\b[^;&|\n]*?\s(clean\s+-[a-zA-Z]*f|checkout\s+--\s+\.)/, 'discard local files'],
  [/\b(DROP|TRUNCATE)\s+(TABLE|DATABASE|SCHEMA)\b/i, 'destructive SQL'],
  [/\bflyway\s*clean\b|\bflyway\b.*\bclean\b|flywayClean/i, 'flyway clean'],
  // the branch name must end there: `main-menu` and `master-plan` are not main
  [/\bgit\b[^;&|\n]*?\spush\b[^;&|\n]*\s\+?(\S+:)?(refs\/heads\/)?(main|master)(?![\w./-])/, 'push to main'],
  // Merging a PR lands it on its base branch, usually main: always ask.
  [/\bgh\b[^;&|\n]*?\spr\s+merge\b|\bgh\b[^;&|\n]*?\sapi\b[^;&|\n]*\/(pulls\/\d+\/merge|merges)\b/, 'PR merge'],
  // GitLab: `glab mr merge` (alias `accept`), or the API's merge endpoint.
  [/\bglab\b[^;&|\n]*?\smr\s+(merge|accept)\b|\bglab\b[^;&|\n]*?\sapi\b[^;&|\n]*\/merge_requests\/[^\s/]+\/merge(?![\w-])/, 'MR merge'],
  // The shared branch: work reaches it through a merge request.
  [/\bgit\b[^;&|\n]*?\spush\b[^;&|\n]*\s\+?(\S+:)?(refs\/heads\/)?(development|develop)(?![\w./-])/, 'push to development'],
  [/\bgit\b[^;&|\n]*?\s(commit|push|merge|rebase|am)\b[^;&|\n]*\s--no-verify\b|\bgit\b[^;&|\n]*?\scommit\s(?:[^;&|\n]*\s)?-[aqsv]*n[aqsv]*(?![\w-])|\bHUSKY\s*=\s*["']?0(?!\d)/i, 'git command that skips its hooks'],
  // Wipes a database; the test, CI and eval ones are made to be wiped.
  [/(?<!\.env\.(test|eval)\.local[^;&|\n]*)\b(yarn|npm|npx|pnpm|bun|mikro-orm)\b[^;&|\n]*\bmigration:fresh(?!:(test|ci)\b)/, 'database wipe'],
  [/\bdocker[- ]compose\b[^;&|\n]*\sdown\b[^;&|\n]*\s(-v|--volumes)\b|\bdocker\s+volume\s+(rm|remove|prune)\b|\bdocker\s+system\s+prune\b[^;&|\n]*--volumes\b/, 'docker volume delete'],
  // Switching to main and merging in one command.
  [/\bgit\b[^;&|\n]*?\s(checkout|switch)\s+(main|master)(?![\w./-])[^\n]*\bgit\b[^;&|\n]*?\smerge(?![\w-])/, 'merge into main'],
]
// A merge that changes the current branch: not `git merge --abort`/`--quit` (only right after merge), not `git merge-base`.
const MERGE = /\bgit\b[^;&|\n]*?\smerge(?![\w-])(?!\s+--(abort|quit)\b)/
// Where a shell redirect or tee writes: `> .env`, `>> /p/.env.local`, `tee -a ".env"`. Not `2>&1`.
const WRITE_TARGET = /(?:[^<>&\d]>>?|\btee(?:\s+-a)?)\s*["']?([^\s;&|"'<>]+)/g
// PowerShell's writing cmdlets and the arguments after them, up to the next command.
const PS_WRITE = /\b(?:Set-Content|Add-Content|Out-File|Tee-Object)\b([^;|\n]*)/gi
// `docker compose up` on the default file, or a named file that is not the dev one.
const PROD_COMPOSE = /(^|[;&|(]\s*|\bsudo\s+)docker[- ]compose\b(?![^;&|]*\s-f\s+\S*dev)[^;&|]*\bup\b/
// No refspec named, so it pushes the current branch: any flags or remote, optional HEAD and redirects.
const BARE_PUSH = /\bgit\b[^;&|\n]*?\spush(\s+-\S+)*(\s+(?!-)[^\s;&|]+(\s+HEAD)?)?(\s+[12]?>>?&?\s*\S+)*\s*($|[;&|\n])/
// .env and .env.local etc. on either slash, but not the committed .env.example / .sample / .template
const ENV_FILE = /(^|[\\/])\.env(?!\.(example|sample|template)$)(\.[^\\/]+)?$/i
export const isEnvFile = (path: string) => ENV_FILE.test(path)

// Bash `\` and PowerShell backtick line continuations join one command.
const joined = (command: string) => command.replace(/[`\\]\r?\n/g, ' ')
// Separators inside quotes don't end a command: blank them so `git -c "a;b" push` still reads as one command.
// Checks run on both forms and a match on either counts, so blanking can only widen what is caught.
const flat = (command: string) => command.replace(/"[^"]*"|'[^']*'/g, q => q.replace(/[;&|\n]/g, ' '))
const either = (r: RegExp, command: string) => {
  const c = joined(command)
  return r.test(c) || r.test(flat(c))
}

const unquote = (s: string) => s.replace(/^["']|["']$/g, '')
export const writesEnvFile = (command: string) => {
  const c = joined(command)
  return (
    [...c.matchAll(WRITE_TARGET)].some(m => isEnvFile(m[1]!)) ||
    [...c.matchAll(PS_WRITE)].some(m => m[1]!.split(/\s+/).some(arg => isEnvFile(unquote(arg))))
  )
}
export const isMerge = (command: string) => either(MERGE, command)
// A session's scratch folder: `/tmp/claude-<uid>/<…>/<id>/scratchpad/`, which macOS spells `/private/tmp`. On Windows
// it lies in the person's own profile folder, so a delete there still asks.
const SCRATCH = /^(?:\/private)?\/tmp\/claude-\d+\/[\w.-]+\/[\w-]+\/scratchpad(\/|$)/
const CD_SCRATCH = /^\s*cd\s+["']?((?:\/private)?\/tmp\/claude-\d+\/[\w.-]+\/[\w-]+\/scratchpad[^\s"';&|]*)["']?\s*&&/
/** Whether every recursive delete in the command stays inside a scratch folder. Anything it can't read plainly is not. */
export const isScratchDelete = (command: string): boolean => {
  const c = flat(joined(command))
  if (/\.\.|[$`(){}]/.test(c)) return false
  const inScratch = CD_SCRATCH.test(c) && (c.match(/(?<![\w.-])(cd|pushd|popd)(?![\w.-])/g) ?? []).length === 1
  const deletes = c.split(/[;&|\n]+/).filter(s => RISKY.some(([r, name]) => name === 'recursive delete' && r.test(s)))
  return (
    deletes.length > 0 &&
    deletes.every(s => {
      const m = /^\s*rm\s+(.+)$/.exec(s)
      const targets = (m?.[1] ?? '').trim().split(/\s+/).filter(t => !t.startsWith('-') && !/^\d?>/.test(t)).map(unquote)
      return targets.length > 0 && targets.every(t => (SCRATCH.test(t) ? !/scratchpad\/?$/.test(t) : inScratch && /^[\w.*-]/.test(t) && !/^[.*]+\/?$/.test(t)))
    })
  )
}
export const risk = (command: string) => {
  const isScratch = isScratchDelete(command)
  return (
    RISKY.find(([r, name]) => !(isScratch && name === 'recursive delete') && either(r, command))?.[1] ??
    (writesEnvFile(command) ? '.env write' : undefined)
  )
}
export const isProdCompose = (command: string) => PROD_COMPOSE.test(joined(command))
export const isBarePush = (command: string) => either(BARE_PUSH, command)

// Risks that depend on where the command runs: the branch it pushes, or a folder with a dev compose file.
// The folder the command runs in: one leading `cd <dir> &&`, else the session's folder.
// Null (unknown, so the guard asks) for any other way of changing folder or repo:
// a later or second cd, pushd, any -C or --chdir (git -C, env -C), --git-dir, --work-tree, GIT_DIR or GIT_WORK_TREE,
// and PowerShell's Set-Location / Push-Location (and their aliases) or $env:GIT_DIR.
const ELSEWHERE = /\bpushd\b|\s-C\b|--chdir\b|--git-dir\b|--work-tree\b|\bGIT_(DIR|WORK_TREE)=|\$env:GIT_(DIR|WORK_TREE)\b/
// git's -C is case-sensitive (-c sets config); the PowerShell cmdlets are not.
const ELSEWHERE_PS = /(?<![\w.-])(Push-Location|Set-Location|sl|chdir)(?![\w.-])/i
const toSlash = (p: string) => p.replace(/\\/g, '/').replace(/(.)\/+$/, '$1')
export const dirOf = (command: string, cwd: string): string | null => {
  const c = joined(command)
  const cds = (c.match(/(?<![\w.-])cd(?![\w.-])/gi) ?? []).length
  // cmd's `cd /d D:\x` changes drive too.
  const m = /^\s*cd\s+(?:\/d\s+)?("([^"]+)"|'([^']+)'|(\S+))\s*&&/i.exec(c)
  if (ELSEWHERE.test(c) || ELSEWHERE_PS.test(c) || cds > 1 || (cds === 1 && !m)) return null
  const dir = m ? toSlash(m[2] ?? m[3] ?? m[4]!) : ''
  return !dir ? cwd : /^([A-Za-z]:)?\//.test(dir) ? dir : `${cwd}/${dir}`
}

// The checked-out branch, or null when git can't tell.
async function branchIn($: EngineInterface, dir: string | null): Promise<string | null> {
  if (dir === null) return null
  const r = await $.process.run(['git', '-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null)
  return r && r.exitCode === 0 ? r.stdout.trim() : null
}

async function contextRisk($: EngineInterface, command: string): Promise<string | undefined> {
  const cwd = toSlash(await $.session.cwd())
  const dir = dirOf(command, cwd)
  if (isBarePush(command)) {
    const branch = await branchIn($, dir)
    if (branch === null) return 'push (could not tell which branch it pushes)'
    if (/^(main|master)$/.test(branch)) return 'push to main'
    if (/^(development|develop)$/.test(branch)) return 'push to development'
  }
  if (isMerge(command)) {
    const branch = await branchIn($, dir)
    if (branch === null) return 'merge (could not tell which branch it merges into)'
    if (/^(main|master)$/.test(branch)) return 'merge into main'
  }
  if (isProdCompose(command) && (await $.fs.exists(`${cwd}/docker-compose-dev.yml`).catch(() => false))) return 'production docker compose up (this folder has docker-compose-dev.yml)'
  return undefined
}

export const register: Register = on => {
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const what = risk(e.command) ?? (await contextRisk($, e.command))
    if (!what) return next(e)
    // Block first: it is the focused option, so a reflexive Enter is the safe answer.
    const answer = await $.ui.ask(`Claude wants to run a ${what}: ${e.command.slice(0, 160)}. Allow it?`, ['Block', 'Allow']).catch(() => 'Block')
    return answer === 'Allow' ? next(e) : { deny: `safety-guard: the user blocked this ${what}.` }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'safety-guard: its check failed, so the command was blocked. Ask the user to run it.' }))

  on('tool.call', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
    if (!ENV_FILE.test(e.file_path)) return next(e)
    const answer = await $.ui.ask(`Claude wants to change ${e.file_path}. Allow it?`, ['Block', 'Allow']).catch(() => 'Block')
    return answer === 'Allow' ? next(e) : { deny: `safety-guard: the user blocked editing ${e.file_path}.` }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'safety-guard: its check failed, so the edit was blocked.' }))

  // The GitHub MCP server's merge tool: merging a PR always needs the person's OK.
  on('tool.call', { tool: /merge_pull_request$/ }, async ($, e, next) => {
    const pr = e as unknown as { owner?: string; repo?: string; pullNumber?: number }
    const which = pr.repo ? ` ${pr.owner}/${pr.repo}#${pr.pullNumber}` : ''
    const answer = await $.ui.ask(`Claude wants to merge pull request${which}. Allow it?`, ['Block', 'Allow']).catch(() => 'Block')
    return answer === 'Allow' ? next(e) : { deny: `safety-guard: the user blocked merging pull request${which}.` }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'safety-guard: its check failed, so the merge was blocked.' }))
}
