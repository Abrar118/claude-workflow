import { expect, test } from 'claude-code/testing'

import { inChunks, isPush, isWindowsPath, pushDir, shimArgv } from '../hooks/register'

// On macOS/Linux the engine resolves `C:/x` against its own folder (`/repo/C:/x`), so drop what comes before the drive.
const slashed = (p: string) => p.replaceAll('\\', '/').replace(/^.*?\/(?=[A-Za-z]:\/)/, '')

test('npm is started through cmd.exe on Windows only', () => {
  expect(isWindowsPath('C:\\Users\\me\\fe')).toBe(true)
  expect(isWindowsPath('d:/fe')).toBe(true)
  expect(isWindowsPath('/fe')).toBe(false)
  expect(shimArgv(['npm', 'run', '-s', 'lint'], true)).toEqual(['cmd.exe', '/d', '/c', 'npm', 'run', '-s', 'lint'])
  expect(shimArgv(['npm', 'run', '-s', 'lint'], false)).toEqual(['npm', 'run', '-s', 'lint'])
  expect(isPush('cd C:\\repo; git push origin feat')).toBe(true)
})

test('on a C:\\ folder the checks run through cmd.exe, and a push from PowerShell is checked too', async ($, on) => {
  on('session.cwd', () => ({ value: 'C:\\Users\\me\\fe' }))
  const paths: string[] = []
  on('fs.read', ($, e) => {
    paths.push((e as unknown as { path: string }).path)
    return { value: '{"scripts":{"lint":"eslint .","typecheck":"tsc"}}' } as never
  })
  on('fs.exists', ($, e) => {
    paths.push((e as unknown as { path: string }).path)
    return { value: true } as never
  })
  const runs: unknown[] = []
  on('process.run', ($, e) => {
    const { argv, init } = e as unknown as { argv: string[]; init?: { cwd?: string } }
    runs.push({ argv, cwd: slashed(init?.cwd ?? '') })
    const failed = argv.at(-1) === 'typecheck'
    return { value: { exitCode: failed ? 2 : 0, stdout: failed ? 'a.ts(1,1): error TS2304\r\nFound 1 error.\r\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  let pushed = false
  on('tool.call', () => {
    pushed = true
    return { result: 'ok' }
  })
  const r = await $.tool.call({ tool: 'PowerShell', command: 'git push origin feat' } as never)
  // The engine hands fs hooks the native form of the path, so compare without slash direction.
  expect(paths.map(slashed)).toEqual(['C:/Users/me/fe/package.json', 'C:/Users/me/fe/node_modules'])
  expect(runs.filter(r => (r as { argv: string[] }).argv[0] !== 'git')).toEqual([
    { argv: ['cmd.exe', '/d', '/c', 'npm', 'run', '-s', 'lint'], cwd: 'C:/Users/me/fe' },
    { argv: ['cmd.exe', '/d', '/c', 'npm', 'run', '-s', 'typecheck'], cwd: 'C:/Users/me/fe' },
  ])
  expect(pushed).toBe(false)
  // CRLF output is split into lines, so the tail reads cleanly.
  expect(JSON.stringify(r)).toContain('error TS2304\\nFound 1 error.')
})

test('the push folder is found in Git Bash, PowerShell and ~ spellings', () => {
  const cwd = 'C:/Users/me/fe'
  expect(pushDir('cd /c/Users/me/be && git push', cwd)).toBe('C:/Users/me/be')
  expect(pushDir('git -C /d/be push', cwd)).toBe('D:/be')
  expect(pushDir('Set-Location -Path "C:\\My Repos\\be"; git push', cwd)).toBe('C:/My Repos/be')
  expect(pushDir('sl ..\\be; git push', cwd)).toBe('C:/Users/me/fe/../be')
  expect(pushDir('cd ~\\be; git push', cwd, 'C:\\Users\\me')).toBe('C:/Users/me/be')
  expect(pushDir('cd C:/Users/ABRARM~1/be; git push', cwd)).toBe('C:/Users/ABRARM~1/be')
  expect(pushDir('cd $env:REPO; git push', cwd)).toBeNull()
  // On macOS and Linux /c/x is a folder like any other.
  expect(pushDir('cd /c/x && git push', '/home/me')).toBe('/c/x')
  expect(inChunks(['aaaa', 'bbbb', 'cccc'], 15)).toEqual([['aaaa', 'bbbb'], ['cccc']])
})

test('an `eslint --fix` script still lints on Windows: node on the changed files, no .cmd shim', async ($, on) => {
  on('session.cwd', () => ({ value: 'C:\\be' }))
  on('fs.read', () => ({ value: '{"scripts":{"lint":"eslint src --fix"}}' }) as never)
  on('fs.exists', () => ({ value: true }) as never)
  const runs: string[][] = []
  on('process.run', ($, e) => {
    const { argv } = e as unknown as { argv: string[] }
    if (argv[0] !== 'git') runs.push(argv)
    const stdout = argv.includes('merge-base') ? 'abc\n' : argv.includes('diff') ? 'src/a.ts\n' : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', () => ({ result: 'ok' }))
  await $.tool.call({ tool: 'PowerShell', command: 'git push' } as never)
  expect(runs).toEqual([['node', 'C:/be/node_modules/eslint/bin/eslint.js', '--quiet', 'src/a.ts']])
})
