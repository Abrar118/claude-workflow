import { expect, test } from 'claude-code/testing'

import { isEslint, isPush, pushDir } from '../hooks/register'

test('a push is seen through -C, -c and variables, in the folder it runs in', () => {
  for (const c of ['git -C /x push', 'git -c a=b push origin X', 'HUSKY=0 git push', 'git add .\ngit push']) expect(isPush(c)).toBe(true)
  expect(isPush('git stash push -u')).toBe(false)
  expect(pushDir('git -C /x push', '/s')).toBe('/x')
  expect(pushDir('cd /a && git add . && git push', '/s')).toBe('/a')
  expect(pushDir('cd web && git push', '/s')).toBe('/s/web')
  expect(pushDir('cd $D && git push', '/s')).toBeNull()
  expect(pushDir('cd ~/w && git push', '/s', '/home/me')).toBe('/home/me/w')
  expect(pushDir('git push', '/s')).toBe('/s')
  expect(isEslint('eslint "src/**/*.ts" --fix')).toBe(true)
  expect(isEslint('expo lint')).toBe(false)
})

const setup = (on: never, script: string, diff: string) => {
  const o = on as (name: string, fn: (...a: never[]) => unknown) => void
  const ran: string[][] = []
  o('session.cwd', () => ({ value: '/be' }))
  o('fs.read', () => ({ value: JSON.stringify({ scripts: { lint: script } }) }))
  o('fs.exists', () => ({ value: true }))
  o('process.run', (_: never, e: never) => {
    const argv = (e as { argv: string[] }).argv
    ran.push(argv)
    const out = argv.includes('merge-base') ? 'abc' : argv.includes('diff') ? diff : ''
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  o('tool.call', () => ({ result: 'pushed' }))
  return ran
}

test('ESLint runs on the changed files, without the script --fix', async ($, on) => {
  const ran = setup(on as never, 'eslint "src/**/*.ts" --fix', 'src/a.ts\nREADME.md\ntest/b.ts')
  await $.tool.call({ tool: 'Bash', command: 'git push' } as never)
  const lint = ran.at(-1)!
  expect(lint.slice(-3)).toEqual(['--quiet', 'src/a.ts', 'test/b.ts'])
  expect(lint.join(' ')).not.toContain('--fix')
})

test('nothing to lint, or a lint script that only rewrites: the push goes on', async ($, on) => {
  const ran = setup(on as never, 'biome check --write .', '')
  const r = await $.tool.call({ tool: 'Bash', command: 'git push' } as never)
  expect(JSON.stringify(r)).toContain('pushed')
  expect(ran.some(a => a.includes('npm'))).toBe(false)
})
