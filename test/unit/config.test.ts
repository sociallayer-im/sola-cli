import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_API, loadSession } from '../../src/config.ts'

async function tempConfig(content?: unknown): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'sola-cli-test-')), 'config.json')
  if (content !== undefined) await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content))
  return path
}

const A = 'http://a.test/api/v2'
const B = 'http://b.test/api/v2'

test('defaults: profile "default", the default API, no token', async () => {
  const s = await loadSession({}, { SOLA_CONFIG: await tempConfig() })
  assert.equal(s.profile, 'default')
  assert.equal(s.api, DEFAULT_API)
  assert.equal(s.token, undefined)
})

test('API precedence: --api, then SOLA_API, then the saved profile', async () => {
  const SOLA_CONFIG = await tempConfig({ profiles: { default: { api: A, token: 't' } } })
  assert.equal((await loadSession({}, { SOLA_CONFIG })).api, A)
  assert.equal((await loadSession({}, { SOLA_CONFIG, SOLA_API: B })).api, B)
  assert.equal((await loadSession({ api: `${A}/` }, { SOLA_CONFIG, SOLA_API: B })).api, A)
})

test('the token is only used against the API that issued it', async () => {
  const SOLA_CONFIG = await tempConfig({ profiles: { default: { api: A, token: 'tok-a' } } })
  assert.equal((await loadSession({}, { SOLA_CONFIG })).token, 'tok-a')
  assert.equal((await loadSession({ api: `${A}/` }, { SOLA_CONFIG })).token, 'tok-a')
  assert.equal((await loadSession({ api: B }, { SOLA_CONFIG })).token, undefined)
})

test('a bare origin and origin/api/v2 are the same API; other ports and prefixes are not', async () => {
  const SOLA_CONFIG = await tempConfig({ profiles: { default: { api: A, token: 'tok-a' } } })
  assert.equal((await loadSession({ api: 'http://a.test' }, { SOLA_CONFIG })).token, 'tok-a')
  assert.equal((await loadSession({ api: 'http://a.test/' }, { SOLA_CONFIG })).api, A)
  assert.equal((await loadSession({ api: 'http://a.test:8080/api/v2' }, { SOLA_CONFIG })).token, undefined)
  assert.equal((await loadSession({ api: 'http://a.test/other/api/v2' }, { SOLA_CONFIG })).token, undefined)
})

test('profiles via --profile or SOLA_PROFILE', async () => {
  const SOLA_CONFIG = await tempConfig({ profiles: { default: { api: A, token: 'x' }, bob: { api: A, token: 'y' } } })
  assert.equal((await loadSession({ profile: 'bob' }, { SOLA_CONFIG })).token, 'y')
  assert.equal((await loadSession({}, { SOLA_CONFIG, SOLA_PROFILE: 'bob' })).token, 'y')
  assert.equal((await loadSession({ profile: 'nobody' }, { SOLA_CONFIG })).token, undefined)
})

test('save writes only this profile, keeps unknown keys, and is private (0600)', async () => {
  const SOLA_CONFIG = await tempConfig({ auth_token: 'legacy', profiles: { other: { api: B, token: 'o' } } })
  const s = await loadSession({ api: A, profile: 'me' }, { SOLA_CONFIG })
  await s.save('new')
  assert.deepEqual(JSON.parse(await readFile(SOLA_CONFIG, 'utf8')), {
    auth_token: 'legacy',
    profiles: { other: { api: B, token: 'o' }, me: { api: A, token: 'new' } },
  })
  assert.equal((await stat(SOLA_CONFIG)).mode & 0o777, 0o600)
  await s.save(undefined)
  assert.deepEqual(JSON.parse(await readFile(SOLA_CONFIG, 'utf8')).profiles.me, { api: A })
})

test('invalid config or API URL is a usage error', async () => {
  await assert.rejects(loadSession({}, { SOLA_CONFIG: await tempConfig('{nope') }), /is not valid JSON/)
  await assert.rejects(loadSession({ api: 'not a url' }, { SOLA_CONFIG: await tempConfig() }), /Invalid API URL/)
  await assert.rejects(loadSession({ api: 'ftp://x' }, { SOLA_CONFIG: await tempConfig() }), /must be http\(s\)/)
})
