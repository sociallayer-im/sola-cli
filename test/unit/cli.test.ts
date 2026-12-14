// main() with a fake terminal: exit codes and error output, no server needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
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

// A local stand-in for solax that records requests and answers from a script.
async function withServer(
  answer: (req: { method: string; url: string; body: string; headers: Record<string, string | string[] | undefined> }) => { status: number; body?: unknown; type?: string },
  fn: (api: string, seen: { method: string; url: string; body: string; headers: Record<string, string | string[] | undefined> }[]) => Promise<void>,
) {
  const seen: { method: string; url: string; body: string; headers: Record<string, string | string[] | undefined> }[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const r = { method: req.method ?? '', url: req.url ?? '', body: Buffer.concat(chunks).toString('utf8'), headers: req.headers }
      seen.push(r)
      const a = answer(r)
      if (a.body === undefined) res.writeHead(a.status).end()
      else if (typeof a.body === 'string') res.writeHead(a.status, { 'Content-Type': a.type ?? 'text/plain' }).end(a.body)
      else res.writeHead(a.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(a.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2`, seen)
  } finally {
    server.close()
  }
}

async function signedIn(api: string, argv: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'sola-cli-test-'))
  const SOLA_CONFIG = join(dir, 'config.json')
  await writeFile(SOLA_CONFIG, JSON.stringify({ profiles: { default: { api, token: 'tok' } } }))
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    interactive: false,
    env: { SOLA_CONFIG },
    prompt: () => Promise.reject(new Error('no prompt in tests')),
  })
  return { code, out: out.join('\n'), err: err.join('\n'), dir }
}

test('generic commands: path, query and body come from positionals and flags; the token is sent', async () => {
  const group = { id: 'g1', handle: 'my-group', nickname: 'New', timezone: 'Asia/Shanghai', role: 'owner' }
  await withServer(
    () => ({ status: 200, body: group }),
    async (api, seen) => {
      const r = await signedIn(api, ['group', 'update', 'my-group', '--name', 'New', '--map-enabled', 'no', '--event-tags', 'talk,meetup'])
      assert.equal(r.code, 0, r.err)
      assert.match(r.out, /^Updated group my-group\./)
      assert.equal(seen[0]?.method, 'PATCH')
      assert.equal(seen[0]?.url, '/api/v2/groups/my-group')
      assert.equal(seen[0]?.headers.authorization, 'Bearer tok')
      assert.deepEqual(JSON.parse(seen[0]?.body ?? ''), { nickname: 'New', map_enabled: false, event_tags: ['talk', 'meetup'] })

      const list = await signedIn(api, ['member', 'list', 'my-group', '--role', 'management', '--limit', '5', '--json'])
      assert.equal(list.code, 0, list.err)
      assert.equal(seen[1]?.url, '/api/v2/groups/my-group/members?role=management&limit=5')
      assert.deepEqual(JSON.parse(list.out), group)

      const search = await signedIn(api, ['search', 'all', 'coffee shop', '--type', 'event'])
      assert.equal(search.code, 0, search.err)
      assert.equal(seen[2]?.url, '/api/v2/search?type=event&keyword=coffee%20shop')
    },
  )
})

test('generic commands: an empty answer prints the done message (null under --json); text answers print as is', async () => {
  await withServer(
    (req) => (req.url.endsWith('.ics') ? { status: 200, body: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR', type: 'text/calendar' } : { status: 204 }),
    async (api) => {
      const del = await signedIn(api, ['team', 'remove-member', 't1', 'u1'])
      assert.equal(del.code, 0, del.err)
      assert.equal(del.out, 'Removed u1 from team t1.')
      assert.equal((await signedIn(api, ['follow', 'remove', 'f1', '--json'])).out, 'null')
      const ics = await signedIn(api, ['group', 'calendar', 'my-group'])
      assert.equal(ics.out, 'BEGIN:VCALENDAR\r\nEND:VCALENDAR')
      assert.equal(JSON.parse((await signedIn(api, ['group', 'calendar', 'my-group', '--json'])).out), 'BEGIN:VCALENDAR\r\nEND:VCALENDAR')
    },
  )
})

test('upload sends the file as multipart form data', async () => {
  await withServer(
    () => ({ status: 200, body: { url: 'https://cdn.example/x.png' } }),
    async (api, seen) => {
      const dir = await mkdtemp(join(tmpdir(), 'sola-cli-test-'))
      const file = join(dir, 'pic.png')
      await writeFile(file, 'PNGDATA')
      const r = await signedIn(api, ['upload', 'image', '--file', file])
      assert.equal(r.code, 0, r.err)
      assert.equal(r.out, 'https://cdn.example/x.png')
      assert.match(String(seen[0]?.headers['content-type']), /^multipart\/form-data; boundary=/)
      assert.match(seen[0]?.body ?? '', /name="file"; filename="pic.png"[\s\S]*PNGDATA/)
      const missing = await signedIn(api, ['upload', 'file', '--file', join(dir, 'nope.pdf')])
      assert.equal(missing.code, 2)
      assert.match(missing.err, /--file: cannot read/)
    },
  )
})

test('follow add needs exactly one of --user and --group', async () => {
  const r = await cli(['follow', 'add'])
  assert.equal(r.code, 2)
  assert.match(r.err, /Give exactly one of --user and --group/)
})
