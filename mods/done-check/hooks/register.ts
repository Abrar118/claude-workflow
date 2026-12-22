import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Proof } from '../types'

const proof = atom({ plugin: 'done-check', key: 'proof' } as const, null as Proof | null)

// --- what counts as source, a check and a claim

export const isSource = (path: string): boolean =>
  /^src\/.+\.ts$/.test(path) && !/(\/__tests__\/|\.spec\.ts$|\.d\.ts$|\/migrations\/|\/seeders\/|\/scripts\/)/.test(path)

// Commands that move files between commits: what changes is not an edit.
const MOVES = /\bgit\b[^;&|\n]*?\s(stash|checkout|switch|pull|merge|rebase|reset|restore|cherry-pick|revert)\b/
const E2E = /\b(?:yarn|npm|npx|pnpm|bun)\b[^;&|\n]*?\b(?:test:e2e\S*|vitest\b[^;&|\n]*e2e\S*)([^;&|\n]*)/g
const DOCS = /\S*(?:api-docs|openapi|swagger)\S*/gi
const LOCAL = /(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?/
const REQUEST = /\b(curl|wget|https?|xh|fetch|requests|axios|urllib|Invoke-RestMethod|Invoke-WebRequest|irm|iwr)\b/i

/** The spec files or folders an e2e command runs: `*` for all (or a list it takes from a variable), none when `-t` narrows it. */
export const specsIn = (command: string): string[] =>
  [...command.matchAll(E2E)].flatMap(m => {
    const args = m[1] ?? ''
    if (/\s(-t|--testNamePattern)\b/.test(args)) return []
    const paths = args.replaceAll('\\', '/').match(/(?<![\w/])test\/[\w./-]*/g) ?? []
    return paths.length ? paths.map(p => p.replace(/\/$/, '')) : ['*']
  })

/** Whether a command (or a browser address) called the running API, and whether it read its Swagger document. */
export const callsIn = (command: string): { isLive: boolean; isSwagger: boolean } => {
  const isCall = (LOCAL.test(command) && REQUEST.test(command)) || /\bcurl\b[^;&|\n]*\$\{?\w+/.test(command)
  if (!isCall) return { isLive: false, isSwagger: false }
  return { isLive: /\/api\/v\d+\/\w|\$\{?\w+\}?\/\w/.test(command.replace(DOCS, '')), isSwagger: new RegExp(DOCS.source, 'i').test(command) }
}

export const claimsDone = (text: string): boolean =>
  /\b(done|completed?|finished|fixed|implemented|ready|passing|added|updated|works)\b/i.test(text) &&
  // A question hands the turn to the person, and an open gap already said needs no reminder.
  !/\?["'*_)`\s]*$/.test(text.trim()) &&
  !/\b(not|n't|un)\s?-?(yet )?(been )?(verified|checked|tested|run)\b/i.test(text)

/** The route a controller file serves, up to its first parameter; '' when it names none. */
export const routeOf = (source: string): string => {
  const m = /@Controller\(\s*(?:\{[^}]*?\bpath:\s*)?["'`]([^"'`]+)["'`]/.exec(source)
  return (m?.[1] ?? '').split('/:')[0]!.replace(/^\/|\/$/g, '')
}

export const isCovered = (spec: string, ran: string[]): boolean => ran.some(r => r === '*' || spec === r || spec.startsWith(`${r}/`) || (!r.endsWith('.ts') && spec.startsWith(r)))

// --- reading the repo

const git = async ($: EngineInterface, cwd: string, args: string[]): Promise<string | null> => {
  const r = await $.process.run(['git', '--no-optional-locks', '-C', cwd, ...args]).catch(() => null)
  return r && r.exitCode === 0 ? r.stdout : null
}

async function look($: EngineInterface): Promise<Pick<Proof, 'branch' | 'dirty'> | null> {
  const cwd = await $.session.cwd()
  const status = await git($, cwd, ['status', '--porcelain=v1', '--branch', '--untracked-files=all', '--', 'src'])
  if (status === null) return null
  const lines = status.split('\n').filter(Boolean)
  const branch = (lines.find(l => l.startsWith('## ')) ?? '').slice(3).split('...')[0]!
  const paths = lines
    .filter(l => !l.startsWith('## ') && !/^( D|D )/.test(l))
    .map(l => l.slice(3).split(' -> ').at(-1)!.replace(/^"|"$/g, ''))
    .filter(isSource)
    .slice(0, 200)
  const hashes = paths.length ? ((await git($, cwd, ['hash-object', '--', ...paths])) ?? '').split('\n') : []
  return { branch, dirty: Object.fromEntries(paths.map((p, i) => [p, hashes[i] ?? ''])) }
}

async function isNest($: EngineInterface): Promise<boolean> {
  const pkg = await ($.fs.read(`${await $.session.cwd()}/package.json`) as Promise<string>).catch(() => '')
  return pkg.includes('"@nestjs/core"')
}

const fresh = (now: Pick<Proof, 'branch' | 'dirty'>): Proof => ({
  ...now, touched: [], revision: 0, specs: [], hasFailures: false, isLive: false, isSwagger: false, toldAtStop: 0, toldAtRequest: 0,
})

// Every e2e spec that names a route of the modules that were edited.
async function affectedSpecs($: EngineInterface, touched: string[]): Promise<string[]> {
  const cwd = await $.session.cwd()
  const modules = [...new Set(touched.map(p => /^src\/modules\/[^/]+/.exec(p)?.[0]).filter((m): m is string => !!m))]
  if (modules.length === 0) return []
  const controllers = ((await git($, cwd, ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...modules])) ?? '').split('\n').filter(f => f.endsWith('.controller.ts'))
  // An edited controller speaks for itself; an edit below them can reach every route of the module.
  const edited = controllers.filter(c => touched.includes(c))
  const isOnlyControllers = touched.every(t => !t.startsWith('src/modules/') || t.endsWith('.controller.ts'))
  const routes = new Set<string>()
  for (const c of isOnlyControllers ? edited : controllers) {
    const route = routeOf(await ($.fs.read(`${cwd}/${c}`) as Promise<string>).catch(() => ''))
    if (route) routes.add(route)
  }
  if (routes.size === 0) return []
  const patterns = [...routes].flatMap(r => ['-e', `/${r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([/"'\`?$]|$)`])
  return ((await git($, cwd, ['grep', '-lE', '--untracked', ...patterns, '--', 'test'])) ?? '').split('\n').filter(f => /\.(e2e|int)[-.]spec\.ts$/.test(f))
}

/** What is still unchecked, as lines for Claude; empty when nothing is. */
async function missing($: EngineInterface, p: Proof): Promise<string[]> {
  const affected = await affectedSpecs($, p.touched)
  const left = affected.filter(s => !isCovered(s, p.specs))
  const isApi = p.touched.some(t => /\.controller\.ts$|\/dto\/|\.dto\.ts$|\.enums?\.ts$|\/entities\/|\.serializer\.ts$/.test(t))
  const out: string[] = []
  if (left.length) out.push(`Affected e2e specs not run since the last edit: ${left.slice(0, 8).join(', ')}${left.length > 8 ? ` and ${left.length - 8} more` : ''}.`)
  else if (affected.length === 0 && p.specs.length === 0) out.push('No e2e spec was run since the last edit.')
  if (p.hasFailures) out.push('The last e2e run had failures: fix them, or show that they also fail on clean `development`.')
  if (!p.isLive) out.push('No changed endpoint was called on the local dev server.')
  if (isApi && !p.isSwagger) out.push('Swagger was not checked for the changed routes or fields.')
  return out
}

async function note($: EngineInterface, command: string, output: string, isError: boolean): Promise<void> {
  const now = await look($)
  if (!now) return
  const isMove = MOVES.test(command)
  const specs = specsIn(command)
  const calls = callsIn(command)
  const tests = /^[ \t]*Tests[ \t]+.*$/m.exec(output)?.[0] ?? ''
  await update($, proof, held => {
    if (!held || held.branch !== now.branch) return fresh(now)
    const edited = isMove ? [] : Object.keys(now.dirty).filter(p => held.dirty[p] !== now.dirty[p])
    const base: Proof = edited.length
      ? { ...held, touched: [...new Set([...held.touched, ...edited])], revision: held.revision + 1, specs: [], hasFailures: false, isLive: false, isSwagger: false }
      : held
    return {
      ...base,
      dirty: now.dirty,
      specs: [...new Set([...base.specs, ...specs])],
      hasFailures: specs.length ? /\d+ failed/.test(tests) || (isError && !tests) : base.hasFailures,
      isLive: base.isLive || calls.isLive,
      isSwagger: base.isSwagger || calls.isSwagger,
    }
  })
}

const outputOf = (r: { text?: string; result?: unknown }): string => (typeof r.text === 'string' ? r.text : JSON.stringify(r.result ?? '').replace(/\\n/g, '\n'))

const REQUEST_CMD = /\b(glab\s+mr\s+create|gh\s+pr\s+create)\b/

const isShell = (tool: string): boolean => tool === 'Bash' || tool === 'PowerShell'

export const register: Register = on => {
  let isOn = false

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    isOn = await isNest($)
    const now = isOn ? await look($) : null
    // A reload keeps what this session already proved.
    if (now) await update($, proof, held => (held?.branch === now.branch ? held : fresh(now)))
    return started
  })

  on('tool.call', async ($, e, next) => {
    if (!isOn) return next(e)
    const rec = e as unknown as { command?: string; url?: string }
    const command = rec.command ?? ''
    if (isShell(e.tool) && REQUEST_CMD.test(command)) {
      const p = await read($, proof)
      if (p && p.touched.length > 0 && p.toldAtRequest !== p.revision) {
        const gaps = await missing($, p)
        if (gaps.length) {
          await update($, proof, h => (h ? { ...h, toldAtRequest: h.revision, toldAtStop: h.revision } : h))
          return { deny: `done-check: not opened yet.\n- ${gaps.join('\n- ')}\nDo these first. If one does not apply or was checked another way, say so in the description and run the command again: it will go through.` }
        }
      }
    }
    const result = await next(e)
    if (result.deny !== undefined) return result
    if (isShell(e.tool) || e.tool === 'Edit' || e.tool === 'Write') await note($, command, outputOf(result as never), result.isError === true)
    else if (/browser_navigate$/.test(e.tool) && LOCAL.test(rec.url ?? '')) await note($, `curl ${rec.url}`, '', false)
    return result
  })

  // Once per set of edits: a second stop always passes, so this can never loop.
  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)
    if (!isOn || e.stop_hook_active || result.block !== undefined) return result
    const p = await read($, proof)
    if (!p || p.touched.length === 0 || p.toldAtStop === p.revision || !claimsDone(e.last_assistant_message ?? '')) return result
    // Checks still running in the background will wake the session again.
    if ((e.background_tasks ?? []).length > 0) return result
    const gaps = await missing($, p)
    if (gaps.length === 0) return result
    await update($, proof, h => (h ? { ...h, toldAtStop: h.revision } : h))
    return { ...result, block: `done-check: before this counts as done:\n- ${gaps.join('\n- ')}\nDo these now. If the work is not finished, or one does not apply or was checked another way, tell the user plainly what is and isn't verified instead.` }
  })
}
