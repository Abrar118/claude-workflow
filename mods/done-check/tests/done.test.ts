import { expect, test } from 'claude-code/testing'

import { callsIn, claimsDone, isCovered, isSource, routeOf, specsIn } from '../hooks/register'

test('source, checks and claims are told apart', () => {
  expect(['src/modules/a/a.service.ts', 'src/db/migrations/M1.ts', 'src/a/__tests__/a.spec.ts', 'test/a.e2e-spec.ts'].map(isSource)).toEqual([true, false, false, false])
  expect(specsIn('yarn -s test:e2e test/ai/a.e2e-spec.ts test/wallet 2>&1 | tail')).toEqual(['test/ai/a.e2e-spec.ts', 'test/wallet'])
  expect(specsIn('yarn test:e2e')).toEqual(['*'])
  expect(specsIn('yarn test:e2e test/a.e2e-spec.ts -t "one"')).toEqual([])
  expect(specsIn('yarn test src/a.spec.ts')).toEqual([])
  expect(isCovered('test/wallet/w.e2e-spec.ts', ['test/wallet'])).toBe(true)
  expect(isCovered('test/ai/b.e2e-spec.ts', ['test/ai/a.e2e-spec.ts'])).toBe(false)
  expect(callsIn('curl -s http://localhost:5000/api/v1/users')).toEqual({ isLive: true, isSwagger: false })
  expect(callsIn('curl -s http://localhost:5000/api/v1/api-docs/openapi.json | jq .paths')).toEqual({ isLive: false, isSwagger: true })
  expect(callsIn('curl -s $B/admin/users')).toEqual({ isLive: true, isSwagger: false })
  expect(callsIn('Invoke-RestMethod http://localhost:5000/api/v1/users')).toEqual({ isLive: true, isSwagger: false })
  expect(specsIn('yarn test:e2e test\\ai\\a.e2e-spec.ts')).toEqual(['test/ai/a.e2e-spec.ts'])
  expect(callsIn('rg swagger src')).toEqual({ isLive: false, isSwagger: false })
  expect(claimsDone('The filter is implemented.')).toBe(true)
  expect(claimsDone('Implemented. The live endpoint was not checked.')).toBe(false)
  expect(claimsDone('Fixed one. Shall I do the other?')).toBe(false)
  expect(claimsDone('Here is how it works today: the guard reads the session.')).toBe(true)
  expect(routeOf('@Controller("admin/users/:id/deals")')).toBe('admin/users')
  expect(routeOf("@Controller({ version: '1', path: 'wallet' })")).toBe('wallet')
})

const world = async ($: never, on: never) => {
  const o = on as (name: string, fn: (...a: never[]) => unknown) => void
  const repo = { branch: 'X-1', files: {} as Record<string, string>, output: 'ok' }
  o('session.cwd', () => ({ value: '/be' }))
  o('session.start', () => ({ cwd: '/be' }))
  o('fs.read', (_: never, e: never) => ({ value: (e as { path: string }).path.endsWith('package.json') ? '{"dependencies":{"@nestjs/core":"10"}}' : '@Controller("users")' }))
  o('process.run', (_: never, e: never) => {
    const { argv } = e as { argv: string[] }
    const paths = Object.keys(repo.files)
    const stdout = argv.includes('status') ? [`## ${repo.branch}...origin/${repo.branch}`, ...paths.map(p => ` M ${p}`)].join('\n')
      : argv.includes('hash-object') ? argv.slice(argv.indexOf('--') + 1).map(p => repo.files[p]).join('\n')
      : argv.includes('ls-files') ? 'src/modules/users/users.controller.ts\nsrc/modules/users/users.service.ts'
      : argv.includes('grep') ? 'test/users/users.e2e-spec.ts\ntest/admin/admin.e2e-spec.ts' : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  o('tool.call', () => ({ result: repo.output, text: repo.output }))
  o('classic.Stop', () => ({}))
  const s = $ as { session: { start: (e: unknown) => Promise<unknown> }; tool: { call: (e: unknown) => Promise<{ deny?: string }> }; classic: { Stop: (e: unknown) => Promise<{ block?: string }> } }
  await s.session.start({ source: 'startup', cwd: '/be' })
  return {
    repo,
    run: (command: string) => s.tool.call({ tool: 'Bash', command }),
    stop: (text = 'All done.', extra = {}) => s.classic.Stop({ stop_hook_active: false, last_assistant_message: text, ...extra }),
  }
}

test('saying done after an edit is held once, naming what is missing; all checks clear it', async ($, on) => {
  const w = await world($ as never, on as never)
  expect((await w.stop()).block).toBeUndefined()
  w.repo.files['src/modules/users/dto/user.dto.ts'] = 'h1'
  await w.run("sed -i 's/a/b/' src/modules/users/dto/user.dto.ts")
  const first = (await w.stop()).block!
  for (const s of ['test/users/users.e2e-spec.ts, test/admin/admin.e2e-spec.ts', 'local dev server', 'Swagger']) expect(first).toContain(s)
  expect((await w.stop()).block).toBeUndefined()

  // Another edit starts over; what was run before it no longer counts.
  w.repo.files['src/modules/users/dto/user.dto.ts'] = 'h2'
  await w.run('yarn test:e2e test/users')
  await w.run('curl -s localhost:5000/api/v1/users')
  const second = (await w.stop()).block!
  expect(second).toContain('test/admin/admin.e2e-spec.ts')
  expect(second).not.toContain('test/users')
  expect(second).not.toContain('dev server')

  w.repo.files['src/modules/users/dto/user.dto.ts'] = 'h3'
  await w.run('yarn test:e2e')
  await w.run('curl -s localhost:5000/api/v1/users && curl -s localhost:5000/api/v1/api-docs/openapi.json')
  expect((await w.stop()).block).toBeUndefined()
})

test('an MR is held once; a branch change, a stash and running checks are not edits', async ($, on) => {
  const w = await world($ as never, on as never)
  w.repo.files['src/modules/users/users.service.ts'] = 'h1'
  await w.run('git stash pop')
  expect((await w.run('glab mr create --title x')).deny).toBeUndefined()
  w.repo.files['src/modules/users/users.service.ts'] = 'h2'
  await w.run('echo edit')
  expect((await w.stop('Done.', { background_tasks: [{ id: 'b' }] })).block).toBeUndefined()
  const held = (await w.run('glab mr create --title x')).deny!
  expect(held).toContain('not opened yet')
  expect(held).not.toContain('Swagger')
  expect((await w.run('glab mr create --title x')).deny).toBeUndefined()
  w.repo.branch = 'X-2'
  w.repo.files = { 'src/modules/users/users.service.ts': 'h9' }
  await w.run('git switch X-2')
  expect((await w.stop()).block).toBeUndefined()
})

test('checks and MRs from PowerShell count too', async ($, on) => {
  const w = await world($ as never, on as never)
  const ps = (command: string) => $.tool.call({ tool: 'PowerShell', command } as never) as Promise<{ deny?: string }>
  w.repo.files['src/modules/users/users.service.ts'] = 'h1'
  await ps('Set-Content src/modules/users/users.service.ts x')
  expect((await ps('gh pr create --title x')).deny).toContain('not opened yet')
  w.repo.files['src/modules/users/users.service.ts'] = 'h2'
  await ps('Set-Content src/modules/users/users.service.ts y')
  await ps('yarn test:e2e')
  await ps('irm http://localhost:5000/api/v1/users')
  expect((await w.stop()).block).toBeUndefined()
})

test('a failed e2e run is named', async ($, on) => {
  const w = await world($ as never, on as never)
  w.repo.files['src/modules/users/users.service.ts'] = 'h1'
  await w.run('echo edit')
  w.repo.output = ' Test Files  1 failed (2)\n      Tests  1 failed | 9 passed (10)'
  await w.run('yarn test:e2e')
  expect((await w.stop()).block).toContain('had failures')
})
