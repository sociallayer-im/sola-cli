// main() with a fake terminal: exit codes and error output, no server needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main, formatApiError } from '../../src/cli.ts'
import { ApiError, send } from '../../src/api/client.ts'

// Nothing listens on port 9 (discard); a request reaching it would fail loudly as network_error.
const UNREACHABLE = 'http://127.0.0.1:9/api/v2'

async function cli(argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const SOLA_CONFIG = join(await mkdtemp(join(tmpdir(), 'sola-cli-test-')), 'config.json')
  const code = await main(argv, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    interactive: false,
    env: { SOLA_CONFIG, SOLA_API: UNREACHABLE },
    prompt: () => Promise.reject(new Error('no prompt in tests')),
  })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

test('help exits 0, no command exits 2', async () => {
  assert.equal((await cli(['--help'])).code, 0)
  const none = await cli([])
  assert.equal(none.code, 2)
  assert.match(none.err, /Usage: sola <group> <command>/)
})

test('usage errors exit 2 with the command usage line', async () => {
  const r = await cli(['event', 'create', '--group', 'g', '--title', 't', '--start', 'x', '--end', 'y', '--max', 'lots'])
  assert.equal(r.code, 2)
  assert.match(r.err, /--max must be a positive integer/)
  assert.match(r.err, /Usage: sola event create/)
})

test('bad times are usage errors found before any request', async () => {
  const r = await cli(['event', 'create', '--group', 'g', '--title', 't', '--start', 'soon', '--end', 'later', '--timezone', 'UTC'])
  assert.equal(r.code, 2)
  assert.match(r.err, /--start must be an ISO time/)
  const tz = await cli(['group', 'create', '--handle', 'abcdef', '--timezone', 'Nowhere/Land'])
  assert.equal(tz.code, 2)
  assert.match(tz.err, /Unknown time zone/)
})

test('--json usage errors are JSON on stderr', async () => {
  const r = await cli(['event', 'get', '--json'])
  assert.equal(r.code, 2)
  assert.deepEqual(JSON.parse(r.err), { error: { code: 'usage', message: '"event get" takes ID, got 0.' } })
})

test('commands that need a session fail locally when signed out (exit 1, no request)', async () => {
  const r = await cli(['auth', 'whoami'])
  assert.equal(r.code, 1)
  assert.match(r.err, /^unauthorized: Not signed in to http:\/\/127\.0\.0\.1:9\/api\/v2\. Run: sola auth signin/)
  const j = await cli(['event', 'join', 'e1', '--json', '--profile', 'bob'])
  assert.equal(j.code, 1)
  assert.match(JSON.parse(j.err).error.message, /--profile bob/)
})

test('signout while signed out is a no-op success', async () => {
  const r = await cli(['auth', 'signout'])
  assert.equal(r.code, 0)
  assert.match(r.out, /Not signed in/)
})

test('an unreachable API is exit 1 network_error', async () => {
  const r = await cli(['group', 'get', 'somegroup'])
  assert.equal(r.code, 1)
  assert.match(r.err, /^network_error: Could not reach http:\/\/127\.0\.0\.1:9\/api\/v2/)
})

test('send maps error bodies, bare statuses and success', async () => {
  const body = { error: { code: 'invalid', message: 'Some fields are invalid.', fields: { handle: ['is already taken'] } } }
  const err = await send('http://x', Promise.resolve({ error: body, response: new Response(null, { status: 422 }) })).catch((e: unknown) => e)
  assert.ok(err instanceof ApiError)
  assert.equal(err.status, 422)
  assert.equal(formatApiError(err), 'invalid: Some fields are invalid.\n  handle: is already taken')
  assert.deepEqual(err.body, body)

  const bare = await send('http://x', Promise.resolve({ error: '<html>bad gateway</html>', response: new Response(null, { status: 502, statusText: 'Bad Gateway' }) })).catch((e: unknown) => e)
  assert.ok(bare instanceof ApiError)
  assert.equal(formatApiError(bare), 'http_502: Bad Gateway: <html>bad gateway</html>')

  const ok = await send('http://x', Promise.resolve({ data: { id: '1' }, response: new Response(null, { status: 201 }) }))
  assert.deepEqual(ok, { data: { id: '1' }, status: 201 })
})

test('--json: local failures are structured JSON too', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sola-cli-test-'))
  const err: string[] = []
  const code = await main(['auth', 'whoami', '--json'], {
    out: () => {},
    err: (t) => err.push(t),
    interactive: false,
    env: { SOLA_CONFIG: dir, SOLA_API: UNREACHABLE }, // a directory: reading it fails locally
    prompt: () => Promise.reject(new Error('no prompt in tests')),
  })
  assert.equal(code, 1)
  const body = JSON.parse(err.join('\n')) as { error: { code: string } }
  assert.equal(body.error.code, 'local')
})

test('signin --send-only: the printed next step keeps the API and profile', async () => {
  const server = createServer((_req, res) => res.writeHead(204).end())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2`
  try {
    const out: string[] = []
    const SOLA_CONFIG = join(await mkdtemp(join(tmpdir(), 'sola-cli-test-')), 'config.json')
    const argv = ['auth', 'signin', '--email', "o'neil@example.com", '--send-only', '--api', api, '--profile', 'work', '--json']
    const code = await main(argv, {
      out: (t) => out.push(t),
      err: () => {},
      interactive: false,
      env: { SOLA_CONFIG },
      prompt: () => Promise.reject(new Error('no prompt in tests')),
    })
    assert.equal(code, 0)
    const { next } = JSON.parse(out.join('\n')) as { next: string }
    assert.equal(next, `sola auth signin --email 'o'\\''neil@example.com' --code <code> --api ${api} --profile work`)

    // an explicit default profile survives SOLA_PROFILE in step 2
    out.length = 0
    const code2 = await main(['auth', 'signin', '--email', 'a@example.com', '--send-only', '--api', api, '--profile', 'default', '--json'], {
      out: (t) => out.push(t),
      err: () => {},
      interactive: false,
      env: { SOLA_CONFIG, SOLA_PROFILE: 'team' },
      prompt: () => Promise.reject(new Error('no prompt in tests')),
    })
    assert.equal(code2, 0)
    assert.equal((JSON.parse(out.join('\n')) as { next: string }).next, `sola auth signin --email a@example.com --code <code> --api ${api} --profile default`)
  } finally {
    server.close()
  }
})
