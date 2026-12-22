import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Git } from '../types'

const lastTurnAt = atom({ plugin: 'prompt-deck', key: 'lastTurnAt' } as const, 0)
const now = atom({ plugin: 'prompt-deck', key: 'now' } as const, 0)
const hint = atom({ plugin: 'prompt-deck', key: 'hint' } as const, '')
const git = atom({ plugin: 'prompt-deck', key: 'git' } as const, null as Git)
const compactAt = atom({ plugin: 'prompt-deck', key: 'compactAt' } as const, null as number | null)
// Read by agent-panel, which shows the cache countdown.
const ttl = atom({ plugin: 'prompt-deck', key: 'ttl' } as const, 0)

const PANE = 'limits'
const PANE_OPEN = { id: PANE, title: 'Usage & cache', backgroundColor: 'transparent', focus: true, closeOnEscape: true } as const

// Colors follow the Kitty theme (~/.config/kitty/current-theme.conf).
const C = {
  ok: '#8ff0a4',
  warn: '#ffa348',
  bad: '#f66151',
  git: '#dc8add',
  info: '#99c1f1',
  next: '#ff7800',
  muted: '#9a9996',
  edge: '#4f4f4f',
} as const

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`
const bar = (pct: number, w: number) => {
  const f = Math.max(0, Math.min(w, Math.round((pct / 100) * w)))
  return '▰'.repeat(f) + '▱'.repeat(w - f)
}
const tone = (pct: number) => (pct >= 85 ? C.bad : pct >= 60 ? C.warn : C.ok)
const kTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`)

// `git status --porcelain=v2 --branch` -> branch, upstream, ahead/behind, and the files by kind.
export const parseGit = (out: string): Git => {
  const g = { branch: '', ahead: 0, behind: 0, hasUpstream: false, staged: 0, unstaged: 0, untracked: 0, conflicts: 0 }
  for (const line of out.split('\n')) {
    if (line.startsWith('# branch.head ')) g.branch = line.slice(14).trim()
    else if (line.startsWith('# branch.upstream ')) g.hasUpstream = true
    else if (line.startsWith('# branch.ab ')) {
      const [a = '', b = ''] = line.slice(12).trim().split(' ')
      g.ahead = Number(a.slice(1)) || 0
      g.behind = Number(b.slice(1)) || 0
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      if (line[2] !== '.') g.staged += 1
      if (line[3] !== '.') g.unstaged += 1
    } else if (line.startsWith('u ')) g.conflicts += 1
    else if (line.startsWith('? ')) g.untracked += 1
  }
  return g.branch ? g : null
}

const dirtyOf = (g: NonNullable<Git>): number => g.staged + g.unstaged + g.untracked + g.conflicts

async function refreshGit($: EngineInterface) {
  const cwd = await $.session.cwd()
  const r = await $.process.run(['git', '--no-optional-locks', '-C', cwd, 'status', '--porcelain=v2', '--branch']).catch(() => null)
  const value = r && r.exitCode === 0 ? parseGit(r.stdout) : null
  await update($, git, () => value)
}

async function refreshCompactAt($: EngineInterface) {
  const u = await $.session.usage({ breakdown: 'summary' }).catch(() => null)
  const at = u?.context.breakdown?.autoCompactThreshold ?? null
  await update($, compactAt, () => at)
}

// --- the /limits pane's desktop cards: SVG in Claude's palette (flat color, warm neutrals, clay accent).

type Drawn = { svg: string; alt: string }
type Palette = Record<'card' | 'line' | 'well' | 'text' | 'muted' | 'clay' | 'sky' | 'olive' | 'fig' | 'heather' | 'gold', string>

const SANS = "-apple-system,'SF Pro Text','Inter','Segoe UI',system-ui,sans-serif"
const SERIF = "'Tiempos Headline','Iowan Old Style',Georgia,'Times New Roman',serif"
const DARK: Palette = {
  card: '#30302E', line: '#454540', well: '#3D3D3A', text: '#FAF9F5', muted: '#A6A39A',
  clay: '#E08A6B', sky: '#7FAEDB', olive: '#9DB27A', fig: '#D77D9A', heather: '#A9A3D6', gold: '#E0B060',
}
const LIGHT: Palette = {
  card: '#FAF9F5', line: '#E3DACC', well: '#EFEBE0', text: '#141413', muted: '#6B6A64',
  clay: '#C6613F', sky: '#4F7FB0', olive: '#5F7A45', fig: '#B04F73', heather: '#7C75B5', gold: '#A8741A',
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Text is cut by an estimated width: the SVG cannot measure it.
const fit = (s: string, px: number, size: number): string => {
  const max = Math.max(4, Math.floor(px / (size * 0.58)))
  return esc(s.length > max ? s.slice(0, max - 1) + '…' : s)
}

// The /limits pane as cards: plan limits, cache, context, each with its own meters.
const limitsCards = (
  P: Palette,
  W: number,
  d: {
    limits: { name: string; pct: number; note: string }[]
    cache: { name: string; pct: number; note: string; color: string }
    context: { tokens: string; window: string; pct: number }
    cats: { name: string; pct: number; tokens: string }[]
    cost?: number
    headline: string
  },
): Drawn[] => {
  const tone = (pct: number) => (pct >= 85 ? P.fig : pct >= 60 ? P.gold : P.olive)
  const ground = (H: number) =>
    `<rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="14" fill="${P.card}" stroke="${P.line}" stroke-width="1.5"/>`
  const title = (name: string, color: string, right = '') =>
    `<circle cx="22" cy="26" r="4" fill="${color}"/>` +
    `<text x="34" y="31" font-family="${SERIF}" font-size="16" font-weight="600" fill="${P.text}">${esc(name)}</text>` +
    (right ? `<text x="${W - 16}" y="31" font-size="12" text-anchor="end" fill="${P.muted}">${esc(right)}</text>` : '')
  // One labelled meter: name left, note right, bar under it with the percent beside it.
  const meter = (y: number, name: string, note: string, pct: number, color: string) => {
    const bw = W - 32 - 46
    const v = Math.max(0, Math.min(100, pct))
    return (
      `<text x="16" y="${y}" font-size="13" font-weight="600" fill="${P.text}">${fit(name, W / 2 - 16, 13)}</text>` +
      (note ? `<text x="${W - 16}" y="${y}" font-size="11.5" text-anchor="end" fill="${P.muted}">${fit(note, W / 2 - 16, 11.5)}</text>` : '') +
      `<rect x="16" y="${y + 9}" width="${bw}" height="8" rx="4" fill="${P.well}"/>` +
      (v > 0 ? `<rect x="16" y="${y + 9}" width="${Math.max(8, (bw * v) / 100)}" height="8" rx="4" fill="${color}"/>` : '') +
      `<text x="${W - 16}" y="${y + 17}" font-size="12" font-weight="700" text-anchor="end" fill="${color}">${Math.round(pct)}%</text>`
    )
  }
  const mk = (H: number, body: string, alt: string): Drawn => ({
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${SANS}">${ground(H)}${body}</svg>`,
    alt,
  })
  const out: Drawn[] = []

  const costPill = d.cost === undefined ? '' : `$${d.cost.toFixed(2)}`
  const pw = Math.round(costPill.length * 6.3 + 20)
  out.push(
    mk(
      72,
      `<text x="16" y="34" font-family="${SERIF}" font-size="20" font-weight="600" fill="${P.text}">Usage &amp; cache</text>` +
        `<text x="16" y="54" font-size="12" fill="${P.muted}">${esc(d.headline)}</text>` +
        (costPill
          ? `<rect x="${W - 16 - pw}" y="16" width="${pw}" height="22" rx="11" fill="${P.muted}" fill-opacity="0.16"/>` +
            `<text x="${W - 16 - pw / 2}" y="31" font-size="12" font-weight="600" text-anchor="middle" fill="${P.muted}">${costPill}</text>`
          : ''),
      `Usage and cache. ${d.headline}${costPill ? ` Session cost ${costPill}.` : ''}`,
    ),
  )

  if (d.limits.length === 0) {
    out.push(mk(76, title('Plan limits', P.clay) + `<text x="16" y="58" font-size="12" fill="${P.muted}">No reading yet. Send a prompt first.</text>`, 'Plan limits: no reading yet.'))
  } else {
    out.push(
      mk(
        48 + d.limits.length * 46,
        title('Plan limits', P.clay) + d.limits.map((r, i) => meter(60 + i * 46, r.name, r.note, r.pct, tone(r.pct))).join(''),
        `Plan limits: ${d.limits.map(r => `${r.name} ${Math.round(r.pct)}%${r.note ? `, ${r.note}` : ''}`).join('; ')}.`,
      ),
    )
  }

  out.push(
    mk(
      96,
      title('Cache', d.cache.color) + meter(60, d.cache.name, d.cache.note, d.cache.pct, d.cache.color),
      `Cache: ${d.cache.name}, ${d.cache.note}.`,
    ),
  )

  const hues = [P.clay, P.sky, P.olive, P.heather, P.gold, P.fig]
  out.push(
    mk(
      48 + 46 + d.cats.length * 38,
      title('Context', P.sky, `${d.context.tokens} of ${d.context.window}`) +
        meter(60, 'Window', '', d.context.pct, tone(d.context.pct)) +
        d.cats.map((c, i) => meter(112 + i * 38, c.name, c.tokens, c.pct, hues[i % hues.length]!)).join(''),
      `Context: ${d.context.tokens} of ${d.context.window}, ${Math.round(d.context.pct)}%. ${d.cats.map(c => `${c.name} ${c.tokens}`).join(', ')}.`,
    ),
  )
  return out
}

export const register: Register = (on, options) => {
  const TTL = (Number(options.cacheTtlMinutes) || 60) * 60_000
  // Warn 10 minutes out, or halfway on a short cache.
  const WARN = Math.min(10 * 60_000, TTL / 2)

  on('session.start', async ($, e, next) => {
    await refreshGit($)
    await refreshCompactAt($)
    await update($, ttl, () => TTL)
    // Picks up git changes made outside Claude.
    $.clock.every(15_000, () => refreshGit($))
    await $.command.register({ name: 'limits', description: 'Usage, limits, cache and context breakdown' })
    $.clock.every(5_000, async () => {
      const t = await $.clock.now()
      await update($, now, () => t)
      const last = await read($, lastTurnAt)
      const left = TTL - (t - last)
      // Kept in $.store so a hot reload doesn't toast again for the same turn.
      if (last && left > 0 && left <= WARN && (await $.store.get('cacheWarnedFor')) !== last) {
        await $.store.set('cacheWarnedFor', last)
        $.ui.toast(`Cache goes cold in ~${Math.round(left / 60_000)} min. Compact now (c in the band) if you're stepping away.`)
      }
    })
    return next(e)
  })

  on('command.run', { command: 'limits' }, async $ => {
    await $.ui.open(PANE_OPEN)
    return { text: 'Usage pane opened.' }
  })

  on('prompt.submit', async ($, e, next) => {
    await update($, hint, () => '')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // A subagent's turn doesn't keep the main conversation's cache warm.
    if (e.agentId) return next(e)
    const t = await $.clock.now()
    await update($, lastTurnAt, () => t)
    await refreshGit($)
    await refreshCompactAt($)
    return next(e)
  })

  // Claude Code's own next-prompt guess: shown in the band at no cost to the limits.
  on('prompt.suggest', async ($, e, next) => {
    const result = await next(e)
    if (e.origin.kind === 'suggestion') await update($, hint, () => e.text.trim())
    return result
  })

  // One row, and none when there is nothing to say: limits, model and branch are the status line's,
  // git, cost and pipelines the activity panel's.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const t = await read($, now)
    const last = await read($, lastTurnAt)
    const suggestion = await read($, hint)
    const repo = await read($, git)
    const limit = await read($, compactAt)
    const u = await $.session.usage()
    const queue = ((await $.state.get({ plugin: 'prompt-queue', key: 'items' } as never).catch(() => null)) as { value?: unknown[] } | null)?.value?.length ?? 0
    const { Box, Button, Text } = $.ui.resolve(e)
    // Terminal: draw `c: Compact` so the key to press is visible.
    const keyed = e.surface === 'terminal' ? (true as const) : undefined
    const isWide = e.props.bodyColumns >= 110

    // Measured against auto-compact when the engine gives it, so 100% is where compaction starts.
    const ctx = limit && u.context.tokens !== undefined ? Math.min(100, (u.context.tokens / limit) * 100) : (u.context.percent ?? 0)
    const isFull = ctx >= 85
    const left = last && t ? TTL - (t - last) : 0
    const isHot = last > 0 && left > 0 && left <= WARN
    const isCold = last > 0 && left <= 0
    const isIdle = !e.props.isWorking
    const canShip = isIdle && !!repo && (dirtyOf(repo) > 0 || repo.ahead > 0)

    const alerts = [
      ...(isFull ? [{ key: 'ctx', color: C.bad, text: `◔ compacts soon (${Math.round(ctx)}%)` }] : []),
      ...(isHot ? [{ key: 'cache', color: C.warn, text: `◷ cache ${mmss(left)}` }] : isCold ? [{ key: 'cache', color: C.bad, text: '◷ cache cold' }] : []),
      ...(queue ? [{ key: 'queue', color: C.info, text: `▤ ${queue} queued` }] : []),
    ]
    const hasOffer = isIdle && suggestion !== ''
    if (alerts.length === 0 && !hasOffer && !(isWide && canShip)) return next(e)

    return (
      <Box justifyContent="space-between" gap={2}>
        <Box flexShrink={1}>
          <Text wrap="truncate-end">
            {alerts.map(a => (
              <Text key={a.key} color={a.color}>{a.text}  </Text>
            ))}
            {hasOffer && <Text color={C.next}>✦ </Text>}
            {hasOffer && <Text italic>{suggestion}</Text>}
          </Text>
        </Box>
        <Box gap={1} flexShrink={0}>
          {hasOffer && <Button key="send" label="Send" hotkey="s" plain={keyed} onPress={() => $.prompt.submit({ text: suggestion })} />}
          {hasOffer && isWide && <Button key="edit" label="Edit" hotkey="e" plain={keyed} onPress={() => $.prompt.fill({ text: suggestion })} />}
          {canShip && isWide && (
            <Button
              key="ship"
              label={dirtyOf(repo) ? 'Commit & push' : 'Push'}
              hotkey="g" plain={keyed}
              onPress={() => $.prompt.submit({ text: dirtyOf(repo) ? 'commit and push' : 'push' })}
            />
          )}
          {(isHot || isFull || isWide) && (
            <Button
              key="compact"
              label="Compact"
              hotkey="c" plain={keyed}
              variant={isHot || isFull ? 'primary' : 'secondary'}
              onPress={async () => {
                $.ui.toast('Compacting...')
                await $.session.compact()
                await update($, lastTurnAt, () => 0)
              }}
            />
          )}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text } = els
    const t = await $.clock.now()
    const last = await read($, lastTurnAt)
    const u = await $.session.usage({ breakdown: 'summary' })
    const W = 16
    const resets = (iso?: string) => {
      if (!iso) return ''
      const m = Math.max(0, Math.round((Date.parse(iso) - t) / 60000))
      return m >= 60 ? `resets in ${Math.floor(m / 60)}h ${m % 60}m` : `resets in ${m}m`
    }
    const names: Record<string, string> = { five_hour: '5-hour', seven_day: 'Weekly', spend_limit: 'Spend' }
    const ctx = u.context.percent ?? 0
    const threshold = u.context.breakdown?.autoCompactThreshold
    const compactPct = threshold && u.context.tokens !== undefined ? Math.min(100, (u.context.tokens / threshold) * 100) : null
    const cats = [...(u.context.breakdown?.categories ?? [])].filter(c => c.tokens > 0).sort((a, b) => b.tokens - a.tokens)
    const left = last ? TTL - (t - last) : 0

    // The terminal's table names Svg too but cannot draw it; every other surface can.
    if ('Svg' in els && e.surface !== 'terminal') {
      const { Svg } = els
      const theme = (await $.config.list().catch(() => [])).find(r => r.key === 'theme')?.value
      const P = /light/i.test(String(theme)) ? LIGHT : DARK
      const W = Math.max(300, Math.min(560, e.props.bodyColumns * 8))
      const cache = !last
        ? { name: 'Unknown', pct: 0, note: 'starts after the next reply', color: P.muted }
        : left > 0
          ? { name: 'Warm', pct: (left / TTL) * 100, note: `${mmss(left)} of ${mmss(TTL)} left`, color: left <= WARN ? P.gold : P.olive }
          : { name: 'Cold', pct: 0, note: 'next prompt resends the whole conversation', color: P.fig }
      const worst = Math.max(0, ctx, ...u.rateLimits.map(r => r.percentUsed))
      const cards = limitsCards(P, W, {
        limits: u.rateLimits.map(r => ({ name: names[r.kind] ?? r.kind, pct: r.percentUsed, note: resets(r.resetsAt) })),
        cache,
        context: { tokens: kTok(u.context.tokens ?? 0), window: kTok(u.context.window), pct: ctx },
        cats: cats.slice(0, 8).map(c => ({ name: c.name, pct: (c.tokens / u.context.window) * 100, tokens: kTok(c.tokens) })),
        cost: u.cost?.usd,
        headline: worst >= 85 ? 'Something is nearly full.' : worst >= 60 ? 'Getting busy.' : 'Plenty of room.',
      })
      return (
        <Box flexDirection="column">
          {cards.map((c, i) => (
            <Box key={`c-${i}`} marginBottom={1}>
              <Svg source={c.svg} alt={c.alt} />
            </Box>
          ))}
          <Text dimColor>esc to close</Text>
        </Box>
      )
    }

    const Section = ({ title }: { title: string }) => (
      <Box marginTop={1}>
        <Text bold color={C.info}>{title}</Text>
      </Box>
    )
    const Row = ({ name, pct, note }: { name: string; pct: number; note: string }) => (
      <Box>
        <Box width={14}><Text>{name}</Text></Box>
        <Text color={tone(pct)}>{bar(pct, W)} </Text>
        <Box width={6}><Text color={tone(pct)} bold>{Math.round(pct)}%</Text></Box>
        <Text dimColor>{note}</Text>
      </Box>
    )

    return (
      <Box flexDirection="column" paddingX={1} width={e.props.bodyColumns} minHeight={e.props.scroll.bodyRows} backgroundColor="transparent">
        <Section title="PLAN LIMITS" />
        {u.rateLimits.length === 0 && <Text dimColor>No reading yet. Send a prompt first.</Text>}
        {u.rateLimits.map(r => (
          <Row key={r.kind} name={names[r.kind] ?? r.kind} pct={r.percentUsed} note={resets(r.resetsAt)} />
        ))}

        <Section title="CACHE" />
        <Row
          name={!last ? 'Unknown' : left > 0 ? 'Warm' : 'Cold'}
          pct={last && left > 0 ? (left / TTL) * 100 : 0}
          note={!last ? 'starts after the next reply' : left > 0 ? `${mmss(left)} of ${mmss(TTL)} left` : 'next prompt resends the whole conversation'}
        />

        <Section title="CONTEXT" />
        <Row name="Window" pct={ctx} note={`${kTok(u.context.tokens ?? 0)} / ${kTok(u.context.window)}`} />
        {compactPct !== null && <Row name="Auto-compact" pct={compactPct} note={`compacts at ${kTok(threshold!)}`} />}
        {cats.map(c => (
          <Row key={c.name} name={`  ${c.name}`} pct={(c.tokens / u.context.window) * 100} note={kTok(c.tokens)} />
        ))}

        {u.cost && (
          <>
            <Section title="SESSION COST" />
            <Text>${u.cost.usd.toFixed(2)}</Text>
          </>
        )}
        <Box marginTop={1}><Text dimColor>esc to close</Text></Box>
      </Box>
    )
  })
}
