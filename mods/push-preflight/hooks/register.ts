import type { EngineInterface, Register } from 'claude-code'

// The CI gates, in the order CI fails fastest on them.
const CHECKS = ['format:check', 'lint', 'typecheck']
// Options before the subcommand (`-C x`, `-c k=v`) and variables before git never hide a push.
const PUSH = /(^|[;&|\n]\s*)(?:\w+=\S*\s+)*git\s+(?:-[cC]\s+(?:"[^"]*"|'[^']*'|\S+)\s+)*push\b(?![^;&|\n]*--dry-run)/

export const isPush = (command: string): boolean => PUSH.test(command)

/** The folder the push runs in: git's -C, else the last `cd` before it, else the session's. Null when it is a variable. */
export const pushDir = (command: string, cwd: string, home = ''): string | null => {
  const at = PUSH.exec(command)
  if (!at) return cwd
  const c = /\s-C\s+(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(at[0])
  const cd = [...command.slice(0, at.index).matchAll(/(?:^|[;&|\n]\s*)(?:cd|chdir|sl|pushd|Set-Location|Push-Location)\s+(?:-(?:Literal)?Path\s+)?(?:"([^"]*)"|'([^']*)'|([^\s;&|]+))/gi)].at(-1)
  const m = c ?? cd
  const dir = (m ? (m[1] ?? m[2] ?? m[3] ?? '') : '').replace(/^~(?=[\\/]|$)/, () => home || '~')
  if (!dir) return cwd
  // A `~` left in front had no home to stand for; one inside is a Windows short name (`ABRARM~1`).
  if (/[$`]|^~/.test(dir)) return null
  // Git Bash spells C:\ as /c/, which nothing outside it can open.
  if (isWindowsPath(cwd) && /^\/[a-z](\/|$)/i.test(dir)) return `${dir[1]!.toUpperCase()}:/${dir.slice(3)}`
  const path = dir.replaceAll('\\', '/')
  return /^([A-Za-z]:)?\//.test(path) ? path : `${cwd}/${path}`
}

const LINTABLE = /\.[jt]sx?$/

// The branch's own changed files, so only what is being pushed is linted. Null when git can't tell what that is.
async function changedFiles($: EngineInterface, cwd: string, isCommitting: boolean): Promise<string[] | null> {
  const git = async (...args: string[]) => {
    const r = await $.process.run(['git', '-C', cwd, ...args]).catch(() => null)
    return r && r.exitCode === 0 ? r.stdout.trim() : null
  }
  for (const base of ['origin/development', 'origin/develop', 'origin/main', 'origin/master']) {
    const from = await git('merge-base', base, 'HEAD')
    if (!from) continue
    // `git commit … && git push`: the commit is not made yet, so its files are read off the working tree.
    const out = await git('diff', '--name-only', '--relative', '--diff-filter=d', from, ...(isCommitting ? [] : ['HEAD']))
    const fresh = isCommitting ? await git('ls-files', '--others', '--exclude-standard') : ''
    if (out === null) return null
    return [...new Set(`${out}\n${fresh ?? ''}`.split('\n').filter(f => LINTABLE.test(f)))]
  }
  return null
}

// Windows caps a command line at 32,767 characters.
export const inChunks = (files: string[], limit = 24_000): string[][] => {
  const out: string[][] = [[]]
  let size = 0
  for (const f of files) {
    if (size + f.length + 3 > limit && out.at(-1)!.length > 0) {
      out.push([])
      size = 0
    }
    out.at(-1)!.push(f)
    size += f.length + 3
  }
  return out
}

/** Whether a lint script is ESLint, which can run on the changed files alone and without its `--fix`. */
export const isEslint = (script: string): boolean => /^eslint(\s|$)/.test(script.trim())

/** The scripts of a package.json this repo defines, in check order. */
export const checksIn = (pkgJson: string): string[] => {
  try {
    const scripts = (JSON.parse(pkgJson) as { scripts?: Record<string, string> }).scripts ?? {}
    return CHECKS.filter(c => scripts[c])
  } catch {
    return []
  }
}

export const isWindowsPath = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path)

/** The argv to spawn: npm is a .cmd shim on Windows, which only cmd.exe can start. */
export const shimArgv = (argv: string[], isWindows: boolean): string[] => (isWindows ? ['cmd.exe', '/d', '/c', ...argv] : argv)

const tail = (s: string, n: number) => s.trim().split(/\r?\n/).slice(-n).join('\n')

export const register: Register = on => {
  on('tool.call', { tool: /^(Bash|PowerShell)$/ }, async ($, e, next) => {
    const command = e.tool === 'Bash' || e.tool === 'PowerShell' ? e.command : ''
    if (!isPush(command)) return next(e)
    const cwd = pushDir(command, (await $.session.cwd()).replaceAll('\\', '/'), command.includes('~') ? ((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '') : '')
    if (cwd === null) return next(e)
    const pkg = await ($.fs.read(`${cwd}/package.json`) as Promise<string>).catch(() => '')
    const checks = checksIn(pkg)
    if (checks.length === 0) return next(e)
    if (!(await $.fs.exists(`${cwd}/node_modules`))) {
      $.ui.toast('push-preflight: node_modules missing, checks skipped (npm install to enable)')
      return next(e)
    }
    const isWindows = isWindowsPath(cwd)
    for (const check of checks) {
      let runs = [shimArgv(['npm', 'run', '-s', check], isWindows)]
      let isWholeScript = true
      const script = (JSON.parse(pkg) as { scripts: Record<string, string> }).scripts[check]!
      if (check === 'lint' && isEslint(script)) {
        const files = await changedFiles($, cwd, /\bcommit\b/.test(command))
        if (files?.length === 0) continue
        // Through node, not `.bin/eslint`: that is a .cmd shim on Windows.
        const eslint = `${cwd}/node_modules/eslint/bin/eslint.js`
        if (files && (await $.fs.exists(eslint))) {
          runs = inChunks(files).map(some => ['node', eslint, '--quiet', ...some])
          isWholeScript = false
        }
      }
      // Never a check that rewrites files: the push would leave them changed and uncommitted.
      if (isWholeScript && /\s--(fix|write)\b/.test(script)) continue
      $.ui.status(`push-preflight: ${check}…`)
      let r: Awaited<ReturnType<typeof $.process.run>> | null = null
      for (const argv of runs) {
        r = await $.process.run(argv, { cwd, timeoutMs: 300_000 }).catch(() => null)
        if (!r || r.exitCode !== 0) break
      }
      if (!r || r.exitCode !== 0) {
        $.ui.status(undefined)
        $.ui.toast(`push-preflight: ${check} failed, push blocked`)
        const out = r ? tail(`${r.stdout}\n${r.stderr}`, 30) : 'could not run it'
        return { deny: `push-preflight: \`npm run ${check}\` failed, so the push was blocked (CI would fail too). Fix it, then push again.\n${out}` }
      }
    }
    $.ui.status(undefined)
    return next(e)
  })
}
