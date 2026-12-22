import { expect, test } from 'claude-code/testing'

import { isScratchDelete, risk } from '../hooks/register'

test('GitLab merges, skipped hooks and pushes to development are caught', () => {
  for (const c of ['glab mr merge 12 --yes', 'glab mr accept 12', 'glab api -X PUT projects/1/merge_requests/2/merge']) expect(risk(c)).toBe('MR merge')
  for (const c of ['glab mr create --title x', 'glab mr view 12', 'glab api projects/1/merge_requests/2']) expect(risk(c)).toBeUndefined()
  for (const c of ['git commit --no-verify -m x', 'git commit -nm x'.replace('-nm', '-n -m'), 'git push --no-verify', 'HUSKY=0 git push -u origin X-1', '$env:HUSKY = "0"; git push', '$env:HUSKY=0; git commit -m x'])
    expect(risk(c)).toBe('git command that skips its hooks')
  expect(risk('git commit -m "x"')).toBeUndefined()
  expect(risk('git push origin development')).toBe('push to development')
  expect(risk('git push origin HEAD:develop')).toBe('push to development')
  expect(risk('git push -u origin ABC-1-development-fix')).toBeUndefined()
  expect(risk('git fetch origin development')).toBeUndefined()
})

test('database and volume wipes are caught; the test database is free', () => {
  expect(risk('yarn db:migration:fresh:dev')).toBe('database wipe')
  expect(risk('npx mikro-orm migration:fresh')).toBe('database wipe')
  expect(risk('yarn -s db:migration:fresh:test && yarn test:e2e')).toBeUndefined()
  expect(risk('dotenv -e ./.env.test.local -- mikro-orm migration:fresh')).toBeUndefined()
  expect(risk('rg "migration:fresh" package.json')).toBeUndefined()
  expect(risk('docker compose down -v')).toBe('docker volume delete')
  expect(risk('docker volume rm pg')).toBe('docker volume delete')
  expect(risk('docker compose down')).toBeUndefined()
})

test('deletes inside the scratchpad pass; anything unclear still asks', () => {
  const S = '/tmp/claude-1002/s/0470999/scratchpad'
  for (const c of [`rm -rf ${S}/out`, `cd ${S} && rm -rf src build.log && ls`, `rm -rf "${S}/a" ${S}/b 2>/dev/null`, 'rm -rf /private/tmp/claude-501/-Users-me-app/0f3c-11/scratchpad/out']) {
    expect(isScratchDelete(c)).toBe(true)
    expect(risk(c)).toBeUndefined()
  }
  for (const c of [
    `rm -rf ${S}`, `rm -rf ${S}/`, `rm -rf ${S}/../../x`, `rm -rf ${S}/a ~/work`, `rm -rf ${S}/a; rm -rf src`,
    `cd ${S} && rm -rf /home/me`, `cd ${S} && cd /home/me && rm -rf src`, `cd ${S} && rm -rf *`, 'S=/tmp/x; rm -rf $S/a', `ls ${S} | xargs rm -rf`,
    'rm -rf /private/tmp/other', 'Remove-Item -Recurse C:\\Users\\me\\AppData\\Local\\Temp\\claude\\x\\y\\scratchpad\\out',
  ])
    expect(risk(c)).toBe('recursive delete')
  expect(risk(`rm -rf ${S}/a && git reset --hard`)).toBe('hard reset')
})
