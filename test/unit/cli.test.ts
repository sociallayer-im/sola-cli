// main() with a fake terminal: exit codes and error output, no server needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main, formatApiError, redact, redactValue } from '../../src/cli.ts'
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

async function signedIn(api: string, argv: string[], token = 'tok-stored') {
  const dir = await mkdtemp(join(tmpdir(), 'sola-cli-test-'))
  const SOLA_CONFIG = join(dir, 'config.json')
  await writeFile(SOLA_CONFIG, JSON.stringify({ profiles: { default: { api, token } } }))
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
      assert.equal(seen[0]?.headers.authorization, 'Bearer tok-stored')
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

test('redact replaces every non-empty credential, longest first; redactValue reaches keys and values', () => {
  assert.equal(redact('Bearer abcd1234 and abcd1234', ['abcd1234']), 'Bearer [redacted] and [redacted]')
  assert.equal(redact('short abc', ['abc']), 'short [redacted]')
  assert.equal(redact('a.b a+b', ['a.b', '']), '[redacted] a+b')
  assert.equal(redact('xyz-long xyz', ['xyz', 'xyz-long']), '[redacted] [redacted]')
  assert.deepEqual(redactValue({ 'k-s3': ['s3', 1, null, { m: 'x s3' }] }, ['s3']), { 'k-[redacted]': ['[redacted]', 1, null, { m: 'x [redacted]' }] })
})

test('a stored token with a newline never reaches the output (no request is possible; fixed network message)', async () => {
  await withServer(
    () => ({ status: 200, body: { id: 'u1' } }),
    async (api) => {
      for (const mode of [[], ['--json']]) {
        const r = await signedIn(api, ['auth', 'whoami', ...mode], 'tok-SECRET-1\nX-Injected: 1')
        assert.equal(r.code, 1)
        assert.ok(!r.err.includes('tok-SECRET-1'), r.err)
        assert.ok(!r.err.includes('X-Injected'), r.err)
        if (mode.length) assert.equal((JSON.parse(r.err) as { error: { code: string } }).error.code, 'network_error')
        else assert.match(r.err, /^network_error: Could not reach /)
      }
    },
  )
})

test('send: a transport failure keeps only a system error code, never the exception text', async () => {
  const leaky = Object.assign(new TypeError('Headers.append: "Bearer tok-SECRET" is an invalid header value.'), { cause: undefined })
  const err = await send('http://x', Promise.reject(leaky)).catch((e: unknown) => e)
  assert.ok(err instanceof ApiError)
  assert.equal(err.message, 'Could not reach http://x.')
  const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' } })
  assert.equal(((await send('http://x', Promise.reject(refused)).catch((e: unknown) => e)) as ApiError).message, 'Could not reach http://x (ECONNREFUSED).')
})

// A 401 that echoes the credential in its message, its fields and an extra body key.
function echo(secret: string) {
  return {
    status: 401,
    body: { error: { code: 'unauthorized', message: `Bad credential Bearer ${secret}`, fields: { token: [secret] } }, debug: { authorization: `Bearer ${secret}` } },
  }
}

test('an API error echoing the bearer token or a given access token is redacted, readable and --json', async () => {
  await withServer(
    (req) => echo(req.url.endsWith('/google-sessions') ? (JSON.parse(req.body) as { access_token: string }).access_token : 'tok-SECRET-123'),
    async (api) => {
      const runs: [string[], string, string][] = [
        [['auth', 'whoami'], 'tok-SECRET-123', 'tok-SECRET-123'],
        [['auth', 'signin-google', '--token', 'goog-SECRET-456'], 'tok-stored', 'goog-SECRET-456'],
        [['auth', 'signin-google', '--data', '{"access_token":"goog-SECRET-789"}'], 'tok-stored', 'goog-SECRET-789'],
      ]
      for (const [argv, stored, secret] of runs) {
        for (const mode of [[], ['--json']]) {
          const r = await signedIn(api, [...argv, ...mode], stored)
          assert.equal(r.code, 1, argv.join(' '))
          assert.ok(!r.err.includes(secret), r.err)
          assert.ok(!r.out.includes(secret), r.out)
          assert.match(r.err, /\[redacted\]/)
          if (mode.length) {
            const body = JSON.parse(r.err) as { error: { message: string; fields: { token: string[] } }; debug: { authorization: string } }
            assert.equal(body.error.message, 'Bad credential Bearer [redacted]')
            assert.deepEqual(body.error.fields.token, ['[redacted]'])
            assert.equal(body.debug.authorization, 'Bearer [redacted]')
          } else {
            assert.equal(r.err, 'unauthorized: Bad credential Bearer [redacted]\n  token: [redacted]')
          }
        }
      }
    },
  )
})

test('a session token with control characters is refused, not saved', async () => {
  await withServer(
    () => ({ status: 201, body: { token: 'new\ntoken', user: { id: 'u1', handle: null, display_name: 'Ada' } } }),
    async (api) => {
      const r = await signedIn(api, ['auth', 'signin-google', '--token', 'goog-1234'])
      assert.equal(r.code, 1)
      assert.match(r.err, /control characters; it was not saved/)
      assert.ok(!r.err.includes('new\ntoken'))
      const saved = JSON.parse(await readFile(join(r.dir, 'config.json'), 'utf8')) as { profiles: { default: { token: string } } }
      assert.equal(saved.profiles.default.token, 'tok-stored')
    },
  )
})

test('JSON-body hand-written commands take --data; flags override it', async () => {
  const session = { token: 'fresh-token', user: { id: 'u1', handle: null, display_name: 'Ada' } }
  const event = { id: 'e1', title: 'T', group: { handle: 'g' }, start_time: '2026-12-20T02:00:00Z', end_time: '2026-12-20T04:00:00Z', timezone: 'UTC', status: 'published', visibility: 'normal', max_participant: null, require_approval: false, owner: { id: 'u1', handle: null, display_name: 'Ada' }, content: null, viewer: { registration_open: true, registration_status: null, can_edit: true, can_check_in: true } }
  await withServer(
    (req) => {
      if (req.url.endsWith('/follows')) return { status: 201, body: { id: 'f1', target: { id: 'g1', handle: 'g' }, target_type: 'group', user: { id: 'u1' }, created_at: '2026-12-01T00:00:00Z' } }
      if (req.url.endsWith('/events')) return { status: 201, body: event }
      if (req.url.endsWith('/email-codes')) return { status: 204 }
      return { status: 201, body: session }
    },
    async (api, seen) => {
      const g = await signedIn(api, ['auth', 'signin-google', '--data', '{"access_token":"goog-abc"}'])
      assert.equal(g.code, 0, g.err)
      assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ''), { access_token: 'goog-abc' })
      const w = await signedIn(api, ['auth', 'signin-wallet', '--data', '{"message":"m","signature":"0x1"}', '--signature', '0x2'])
      assert.equal(w.code, 0, w.err)
      assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ''), { message: 'm', signature: '0x2' })
      const s = await signedIn(api, ['auth', 'signin', '--email', 'a@example.com', '--code', '123456', '--data', '{"email":"other@example.com","extra":1}'])
      assert.equal(s.code, 0, s.err)
      assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ''), { email: 'a@example.com', extra: 1, code: '123456' })
      const e = await signedIn(api, ['me', 'add-email', '--email', 'a@example.com', '--send-only', '--data', '{"extra":true}'])
      assert.equal(e.code, 0, e.err)
      assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ''), { extra: true, email: 'a@example.com' })
      const f = await signedIn(api, ['follow', 'add', '--data', '{"target_id":"g","target_type":"group"}'])
      assert.equal(f.code, 0, f.err)
      assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ''), { target_id: 'g', target_type: 'group' })
      const c = await signedIn(api, ['event', 'create', '--group', 'g', '--title', 'T', '--start', '2026-12-20T02:00:00Z', '--end', '2026-12-20T04:00:00Z', '--data', '{"title":"ignored","visibility":"unlisted"}'])
      assert.equal(c.code, 0, c.err)
      assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ''), { title: 'T', visibility: 'unlisted', start_time: '2026-12-20T02:00:00Z', end_time: '2026-12-20T04:00:00Z' })
      const missing = await signedIn(api, ['auth', 'signin-google'])
      assert.equal(missing.code, 2)
      assert.match(missing.err, /Missing required flag --token \(or "access_token" in --data\)/)
    },
  )
})

test('signin, add-email and event create merge --data and flags before checking required fields and choosing the endpoint', async () => {
  const user = { id: 'u1', handle: null, display_name: 'Ada' }
  const event = { id: 'e1', title: 'T', group: { handle: 'test' }, start_time: '2026-12-20T02:00:00Z', end_time: '2026-12-20T04:00:00Z', timezone: 'UTC', status: 'published', visibility: 'normal', max_participant: null, require_approval: false, owner: user, content: null, viewer: { registration_open: true, registration_status: null, can_edit: true, can_check_in: true } }
  await withServer(
    (req) => {
      if (req.url.endsWith('/email-codes')) return { status: 204 }
      if (req.url.endsWith('/auth/sessions')) return { status: 201, body: { token: 'fresh-token', user } }
      if (req.url.endsWith('/me/email')) return { status: 200, body: { merged: false, user } }
      return { status: 201, body: event }
    },
    async (api, seen) => {
      // [argv, expected request path, expected body]; `null`: a usage error before any request.
      const cases: [string[], string | null, unknown][] = [
        // auth signin: data only, flags only, mixed (flags win), code only in --data
        [['auth', 'signin', '--data', '{"email":"a@example.test","code":"123456"}'], '/api/v2/auth/sessions', { email: 'a@example.test', code: '123456' }],
        [['auth', 'signin', '--data', '{"email":"a@example.test"}'], '/api/v2/auth/email-codes', { email: 'a@example.test' }],
        [['auth', 'signin', '--email', 'a@example.test', '--code', '123456'], '/api/v2/auth/sessions', { email: 'a@example.test', code: '123456' }],
        [['auth', 'signin', '--email', 'a@example.test', '--data', '{"code":"123456"}'], '/api/v2/auth/sessions', { code: '123456', email: 'a@example.test' }],
        [['auth', 'signin', '--email', 'b@example.test', '--code', '9', '--data', '{"email":"a@example.test","code":"1"}'], '/api/v2/auth/sessions', { email: 'b@example.test', code: '9' }],
        [['auth', 'signin', '--data', '{"code":"123456"}'], null, /Missing required flag --email \(or "email" in --data\)/],
        [['auth', 'signin', '--send-only', '--data', '{"email":"a@example.test","code":"1"}'], null, /--send-only and --code cannot be combined/],
        // me add-email: the same
        [['me', 'add-email', '--data', '{"email":"a@example.test","code":"123456"}'], '/api/v2/me/email', { email: 'a@example.test', code: '123456' }],
        [['me', 'add-email', '--data', '{"email":"a@example.test"}'], '/api/v2/me/email-codes', { email: 'a@example.test' }],
        [['me', 'add-email', '--email', 'a@example.test', '--code', '123456'], '/api/v2/me/email', { email: 'a@example.test', code: '123456' }],
        [['me', 'add-email', '--email', 'a@example.test', '--data', '{"code":"123456"}'], '/api/v2/me/email', { code: '123456', email: 'a@example.test' }],
        [['me', 'add-email', '--data', '{"code":"123456"}'], null, /Missing required flag --email \(or "email" in --data\)/],
        // event create: --group stays the path; times from --data are sent as is, flag times are converted
        [['event', 'create', '--group', 'test', '--data', '{"title":"D","start_time":"2026-12-20T02:00:00Z","end_time":"2026-12-20T04:00:00Z"}'], '/api/v2/groups/test/events', { title: 'D', start_time: '2026-12-20T02:00:00Z', end_time: '2026-12-20T04:00:00Z' }],
        [['event', 'create', '--group', 'test', '--title', 'F', '--start', '2026-12-20T10:00:00+08:00', '--end', '2026-12-20T12:00:00+08:00'], '/api/v2/groups/test/events', { title: 'F', start_time: '2026-12-20T02:00:00Z', end_time: '2026-12-20T04:00:00Z' }],
        [['event', 'create', '--group', 'test', '--title', 'F', '--end', '2026-12-20 12:00', '--data', '{"title":"D","start_time":"2026-12-20T02:00:00Z","timezone":"Asia/Shanghai"}'], '/api/v2/groups/test/events', { title: 'F', start_time: '2026-12-20T02:00:00Z', timezone: 'Asia/Shanghai', end_time: '2026-12-20T04:00:00Z' }],
        [['event', 'create', '--group', 'test', '--data', '{"title":"D","end_time":"2026-12-20T04:00:00Z"}'], null, /Missing required flag --start \(or "start_time" in --data\)/],
      ]
      for (const [argv, path, expected] of cases) {
        const before = seen.length
        const r = await signedIn(api, argv)
        if (path === null) {
          assert.equal(r.code, 2, argv.join(' '))
          assert.match(r.err, expected as RegExp)
          assert.equal(seen.length, before, `no request for ${argv.join(' ')}`)
          continue
        }
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`)
        assert.equal(seen.length, before + 1, argv.join(' '))
        assert.equal(seen.at(-1)?.method, 'POST')
        assert.equal(seen.at(-1)?.url, path, argv.join(' '))
        assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ''), expected, argv.join(' '))
      }
    },
  )
})

test('redaction keeps --json output valid for any credential: backslash, quote, 1-3 chars, Google token in --data @FILE', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sola-cli-test-'))
  const file = join(dir, 'body.json')
  const google = 'goog\\"x\\'
  await writeFile(file, JSON.stringify({ access_token: google }))
  await withServer(
    (req) =>
      echo(req.url.endsWith('/google-sessions') ? (JSON.parse(req.body) as { access_token: string }).access_token : String(req.headers.authorization).slice('Bearer '.length)),
    async (api) => {
      const runs: [string[], string, string][] = [
        [['auth', 'whoami'], 'tok-end\\', 'tok-end\\'],
        [['auth', 'whoami'], 'tok"quote', 'tok"quote'],
        [['auth', 'whoami'], 'Q', 'Q'],
        [['auth', 'whoami'], 'Zq7', 'Zq7'],
        [['auth', 'signin-google', '--data', `@${file}`], 'tok-stored', google],
      ]
      for (const [argv, stored, secret] of runs) {
        for (const mode of [[], ['--json']]) {
          const r = await signedIn(api, [...argv, ...mode], stored)
          const what = `${argv.join(' ')} ${mode.join(' ')} (${secret})`
          assert.equal(r.code, 1, what)
          assert.ok(!r.err.includes(secret), `${what}: ${r.err}`)
          assert.ok(!r.out.includes(secret), `${what}: ${r.out}`)
          if (mode.length) {
            const body = JSON.parse(r.err) as { error: { message: string; fields: { token: string[] } }; debug: { authorization: string } }
            assert.equal(body.error.message, 'Bad credential Bearer [redacted]', what)
            assert.deepEqual(body.error.fields.token, ['[redacted]'], what)
            assert.equal(body.debug.authorization, 'Bearer [redacted]', what)
          } else {
            assert.equal(r.err, 'unauthorized: Bad credential Bearer [redacted]\n  token: [redacted]', what)
          }
        }
      }
    },
  )
})

test('event update: local times without --timezone go to the API without offset (read in the event zone)', async () => {
  const event = { id: 'e1', title: 'T', group: { handle: 'g' }, start_time: '2026-12-20T02:30:00Z', end_time: '2026-12-20T04:00:00Z', timezone: 'Asia/Shanghai', status: 'published', visibility: 'normal', max_participant: null, require_approval: false, owner: { id: 'u1', handle: 'ada', display_name: 'Ada' }, content: null, viewer: { registration_open: true, registration_status: null, can_edit: true, can_check_in: true } }
  await withServer(
    () => ({ status: 200, body: event }),
    async (api, seen) => {
      const r = await signedIn(api, ['event', 'update', 'e1', '--start', '2026-12-20 10:30', '--status', 'draft', '--tags', 'a,b'])
      assert.equal(r.code, 0, r.err)
      assert.deepEqual(JSON.parse(seen[0]?.body ?? ''), { start_time: '2026-12-20T10:30', status: 'draft', tags: ['a', 'b'] })
      const tz = await signedIn(api, ['event', 'update', 'e1', '--start', '2026-12-20 10:30', '--timezone', 'Asia/Shanghai'])
      assert.equal(tz.code, 0, tz.err)
      assert.deepEqual(JSON.parse(seen[1]?.body ?? ''), { start_time: '2026-12-20T02:30:00Z', timezone: 'Asia/Shanghai' })
      const out = await signedIn(api, ['event', 'track', 'e1', '--track', 'none'])
      assert.equal(out.code, 0, out.err)
      assert.deepEqual(JSON.parse(seen[2]?.body ?? ''), { track_id: null })
    },
  )
})

test('event create sends the extra fields with the converted times', async () => {
  const event = { id: 'e1', title: 'T', group: { handle: 'g' }, start_time: '2026-12-20T02:00:00Z', end_time: '2026-12-20T04:00:00Z', timezone: 'UTC', status: 'draft', visibility: 'normal', max_participant: 5, require_approval: true, owner: { id: 'u1', handle: null, display_name: 'Ada' }, content: null, viewer: { registration_open: false, registration_status: null, can_edit: true, can_check_in: true } }
  await withServer(
    () => ({ status: 201, body: event }),
    async (api, seen) => {
      const r = await signedIn(api, ['event', 'create', '--group', 'g', '--title', 'T', '--start', '2026-12-20T02:00:00Z', '--end', '2026-12-20T04:00:00Z', '--max', '5', '--status', 'draft', '--require-approval', 'true', '--venue', 'v1', '--roles', '[{"role":"speaker","email":"a@example.com"}]'])
      assert.equal(r.code, 0, r.err)
      assert.match(r.out, /^Created event e1\./)
      assert.equal(seen[0]?.url, '/api/v2/groups/g/events')
      assert.deepEqual(JSON.parse(seen[0]?.body ?? ''), {
        status: 'draft',
        require_approval: true,
        venue_id: 'v1',
        roles: [{ role: 'speaker', email: 'a@example.com' }],
        title: 'T',
        start_time: '2026-12-20T02:00:00Z',
        end_time: '2026-12-20T04:00:00Z',
        max_participant: 5,
      })
    },
  )
})

// [argv, method, path with query, body]; `body: null`: no body sent. A RegExp in place of the method: a usage error
// (exit 2) before any request, matching the message.
type Case = [string[], string | RegExp, string?, unknown?]

async function runCases(cases: Case[]) {
  await withServer(
    () => ({ status: 200, body: { id: 'x1' } }),
    async (api, seen) => {
      for (const [argv, method, path, body] of cases) {
        const what = argv.join(' ')
        const before = seen.length
        const r = await signedIn(api, [...argv, '--json'])
        if (method instanceof RegExp) {
          assert.equal(r.code, 2, `${what}: ${r.err}`)
          assert.match(JSON.parse(r.err).error.message, method, what)
          assert.equal(seen.length, before, `no request for ${what}`)
          continue
        }
        assert.equal(r.code, 0, `${what}: ${r.err}`)
        assert.equal(seen.length, before + 1, what)
        assert.equal(seen.at(-1)?.method, method, what)
        assert.equal(seen.at(-1)?.url, path, what)
        assert.equal(seen.at(-1)?.headers.authorization, 'Bearer tok-stored', what)
        if (body === null) assert.equal(seen.at(-1)?.body, '', what)
        else assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ''), body, what)
      }
    },
  )
}

test('events: update, cancel, track, import, email, list and days map flags and --data to the current API', async () => {
  await runCases([
    // update: data only, flags only, mixed (flags win); times with an offset are converted, local ones sent as is
    [['event', 'update', 'e1', '--data', '{"title":"D","pinned":true}'], 'PATCH', '/api/v2/events/e1', { title: 'D', pinned: true }],
    [['event', 'update', 'e1', '--title', 'F', '--max', '9', '--end', '2026-12-20T12:00:00+08:00', '--visibility', 'unlisted'], 'PATCH', '/api/v2/events/e1', { title: 'F', max_participant: 9, end_time: '2026-12-20T04:00:00Z', visibility: 'unlisted' }],
    [['event', 'update', 'e1', '--title', 'F', '--data', '{"title":"D","notes":"n"}'], 'PATCH', '/api/v2/events/e1', { title: 'F', notes: 'n' }],
    [['event', 'update', 'e1', '--place', 'pl1'], 'PATCH', '/api/v2/events/e1', { place_id: 'pl1' }],
    [['event', 'update', 'e1', '--data', '{"place_id":null}'], 'PATCH', '/api/v2/events/e1', { place_id: null }],
    [['event', 'update', 'e1', '--status', 'gone'], /--status must be one of draft, published, closed/],
    [['event', 'update', 'e1', '--venue', 'v1'], /Unknown option '--venue'/],
    [['event', 'cancel', 'e1'], 'POST', '/api/v2/events/e1/cancel', null],
    // track: --track none clears it; track_id is required
    [['event', 'track', 'e1', '--track', 't1'], 'PUT', '/api/v2/events/e1/track', { track_id: 't1' }],
    [['event', 'track', 'e1', '--data', '{"track_id":"t2"}'], 'PUT', '/api/v2/events/e1/track', { track_id: 't2' }],
    [['event', 'track', 'e1', '--track', 'none', '--data', '{"track_id":"t2"}'], 'PUT', '/api/v2/events/e1/track', { track_id: null }],
    [['event', 'track', 'e1'], /Missing required flag --track \(or "track_id" in --data\)/],
    [['event', 'import', '--url', 'https://luma.com/x'], 'POST', '/api/v2/event-imports', { url: 'https://luma.com/x' }],
    [['event', 'import', '--data', '{"url":"https://luma.com/y"}'], 'POST', '/api/v2/event-imports', { url: 'https://luma.com/y' }],
    [['event', 'import'], /Missing required flag --url/],
    [['event', 'email', 'e1', '--subject', 'S', '--content', 'C', '--audiences', 'attending,waitlisted', '--test', 'yes'], 'POST', '/api/v2/events/e1/emails', { subject: 'S', content: 'C', audiences: ['attending', 'waitlisted'], test: true }],
    [['event', 'email', 'e1', '--data', '{"subject":"S","content":"C"}'], 'POST', '/api/v2/events/e1/emails', { subject: 'S', content: 'C' }],
    [['event', 'email', 'e1', '--subject', 'T', '--data', '{"subject":"S","content":"C"}'], 'POST', '/api/v2/events/e1/emails', { subject: 'T', content: 'C' }],
    [['event', 'email', 'e1', '--subject', 'S'], /Missing required flag --content \(or "content" in --data\)/],
    [['event', 'list', '--when', 'upcoming', '--owner', 'u1', '--start-date', '2026-12-01', '--overlap', 'true'], 'GET', '/api/v2/events?when=upcoming&owner_id=u1&start_date=2026-12-01&overlap=true', null],
    [['event', 'days', '--start-date', '2026-12-01', '--end-date', '2026-12-31', '--joined', 'true'], 'GET', '/api/v2/events/days?start_date=2026-12-01&end_date=2026-12-31&joined=true', null],
    [['event', 'days', '--start-date', '2026-12-01'], /--end-date/],
    [['event', 'tags', '--q', 'ta', '--limit', '5'], 'GET', '/api/v2/events/tag-suggestions?q=ta&limit=5', null],
    [['event', 'activities', 'e1', '--category', 'registration', '--actor', 'u1'], 'GET', '/api/v2/events/e1/activities?category=registration&actor_id=u1', null],
  ])
})

test('participation: join, rsvp, review, withdraw, check-in and your registrations', async () => {
  await runCases([
    [['event', 'join', 'e1'], 'POST', '/api/v2/events/e1/registration', {}],
    [['event', 'join', 'e1', '--status', 'maybe', '--message', 'hi'], 'POST', '/api/v2/events/e1/registration', { status: 'maybe', message: 'hi' }],
    [['event', 'join', 'e1', '--data', '{"message":"a","status":"attending"}'], 'POST', '/api/v2/events/e1/registration', { message: 'a', status: 'attending' }],
    [['event', 'join', 'e1', '--status', 'maybe', '--data', '{"message":"a","status":"attending"}'], 'POST', '/api/v2/events/e1/registration', { message: 'a', status: 'maybe' }],
    [['event', 'join', 'e1', '--status', 'waitlisted'], /--status must be one of attending, maybe/],
    [['event', 'rsvp', 'e1', 'p1', '--status', 'cancelled'], 'PATCH', '/api/v2/events/e1/participants/p1', { status: 'cancelled' }],
    [['event', 'rsvp', 'e1', 'p1', '--data', '{"status":"maybe"}'], 'PATCH', '/api/v2/events/e1/participants/p1', { status: 'maybe' }],
    [['event', 'rsvp', 'e1', 'p1', '--status', 'attending', '--data', '{"status":"maybe"}'], 'PATCH', '/api/v2/events/e1/participants/p1', { status: 'attending' }],
    [['event', 'rsvp', 'e1', 'p1', '--status', 'attending', '--answers', '{"f1":"x","f2":["a","b"]}'], 'PATCH', '/api/v2/events/e1/participants/p1', { status: 'attending', answers: [{ field_id: 'f1', value: 'x' }, { field_id: 'f2', value: 'a|b' }] }],
    [['event', 'rsvp', 'e1', 'p1'], /Missing required flag --status \(or "status" in --data\)/],
    [['event', 'participants', 'e1', '--status', 'waitlisted', '--include-email', 'true'], 'GET', '/api/v2/events/e1/participants?status=waitlisted&include_email=true', null],
    [['event', 'approve', 'e1', 'p1'], 'POST', '/api/v2/events/e1/participants/p1/approve', null],
    [['event', 'reject', 'e1', 'p1', '--reason', 'full'], 'POST', '/api/v2/events/e1/participants/p1/reject', { reason: 'full' }],
    [['event', 'reject', 'e1', 'p1', '--data', '{"reason":"late"}'], 'POST', '/api/v2/events/e1/participants/p1/reject', { reason: 'late' }],
    [['event', 'withdraw', 'e1', 'p1'], 'DELETE', '/api/v2/events/e1/participants/p1', null],
    [['event', 'checkin', 'e1', '--user', 'u1'], 'POST', '/api/v2/events/e1/participants/u1/check-in', null],
    [['event', 'checkin', 'e1'], /Missing required flag --user/],
    [['event', 'team-checkin', 'e1', 'u1'], 'POST', '/api/v2/events/e1/team/u1/check-in', null],
    [['me', 'registrations'], 'GET', '/api/v2/me/registrations', null],
    [['me', 'registration', 'p1'], 'GET', '/api/v2/me/registrations/p1', null],
    [['me', 'team-events'], 'GET', '/api/v2/me/team-events', null],
  ])
})

test('event roles and series: data only, flags only, mixed, and missing required fields', async () => {
  await runCases([
    [['event-role', 'add', 'e1', '--role', 'speaker', '--user', 'u1', '--name', 'Ada'], 'POST', '/api/v2/events/e1/roles', { role: 'speaker', user_id: 'u1', display_name: 'Ada' }],
    [['event-role', 'add', 'e1', '--data', '{"role":"co_host","email":"a@example.test"}'], 'POST', '/api/v2/events/e1/roles', { role: 'co_host', email: 'a@example.test' }],
    [['event-role', 'add', 'e1', '--role', 'judge', '--data', '{"role":"co_host","group_id":"g1"}'], 'POST', '/api/v2/events/e1/roles', { role: 'judge', group_id: 'g1' }],
    [['event-role', 'add', 'e1', '--user', 'u1'], /Missing required flag --role \(or "role" in --data\)/],
    [['event-role', 'add', 'e1', '--role', 'host'], /--role must be one of group_host, custom_host, co_host, speaker, judge/],
    [['event-role', 'update', 'e1', 'r1', '--name', 'B', '--data', '{"display_name":"A","image_url":"https://x.test/i.png"}'], 'PATCH', '/api/v2/events/e1/roles/r1', { display_name: 'B', image_url: 'https://x.test/i.png' }],
    [['event-role', 'remove', 'e1', 'r1'], 'DELETE', '/api/v2/events/e1/roles/r1', null],
    [['event-role', 'list', 'e1'], 'GET', '/api/v2/events/e1/roles', null],
    // series create: every required field from flags, from --data, or both
    [['series', 'create', 'g', '--title', 'W', '--start', '2027-01-05T10:00:00+08:00', '--end', '2027-01-05T11:00:00+08:00', '--interval', 'week', '--count', '8', '--status', 'draft'], 'POST', '/api/v2/groups/g/event-series', { title: 'W', start_time: '2027-01-05T02:00:00Z', end_time: '2027-01-05T03:00:00Z', interval: 'week', event_count: 8, status: 'draft' }],
    [['series', 'create', 'g', '--data', '{"title":"W","start_time":"2027-01-05T10:00","end_time":"2027-01-05T11:00","interval":"day","event_count":3}'], 'POST', '/api/v2/groups/g/event-series', { title: 'W', start_time: '2027-01-05T10:00', end_time: '2027-01-05T11:00', interval: 'day', event_count: 3 }],
    [['series', 'create', 'g', '--count', '4', '--start', '2027-01-05 10:00', '--data', '{"title":"W","start_time":"x","end_time":"2027-01-05T11:00","interval":"day","event_count":3}'], 'POST', '/api/v2/groups/g/event-series', { title: 'W', start_time: '2027-01-05T10:00', end_time: '2027-01-05T11:00', interval: 'day', event_count: 4 }],
    [['series', 'create', 'g', '--title', 'W', '--start', '2027-01-05 10:00', '--end', '2027-01-05 11:00', '--interval', 'week'], /Missing required flag --count \(or "event_count" in --data\)/],
    [['series', 'create', 'g', '--status', 'closed', '--data', '{"title":"W","start_time":"2027-01-05T10:00","end_time":"2027-01-05T11:00","interval":"day","event_count":3}'], /--status must be one of draft, published/],
    [['series', 'update', 's1', '--from', 'e2', '--start-shift', '3600', '--title', 'N'], 'PATCH', '/api/v2/event-series/s1', { from_event_id: 'e2', start_time_shift: 3600, title: 'N' }],
    [['series', 'update', 's1', '--data', '{"end_time_shift":-60}'], 'PATCH', '/api/v2/event-series/s1', { end_time_shift: -60 }],
    [['series', 'update', 's1', '--title', 'N', '--data', '{"title":"O","pinned":true}'], 'PATCH', '/api/v2/event-series/s1', { title: 'N', pinned: true }],
    [['series', 'cancel', 's1'], 'POST', '/api/v2/event-series/s1/cancel', {}],
    [['series', 'cancel', 's1', '--from', 'e2'], 'POST', '/api/v2/event-series/s1/cancel', { from_event_id: 'e2' }],
    [['series', 'cancel', 's1', '--data', '{"from_event_id":"e3"}'], 'POST', '/api/v2/event-series/s1/cancel', { from_event_id: 'e3' }],
    [['series', 'get', 's1'], 'GET', '/api/v2/event-series/s1', null],
  ])
})

test('venues and places: data only, flags only, mixed, and missing required fields', async () => {
  const hours = [{ day_of_week: 1, intervals: [['09:00', '18:00']] }]
  await runCases([
    [['venue', 'create', 'g', '--name', 'Hall', '--capacity', '120', '--bookable', 'true', '--tracks', 't1,t2', '--place', 'p1'], 'POST', '/api/v2/groups/g/venues', { name: 'Hall', capacity: 120, bookable: true, track_ids: ['t1', 't2'], place_id: 'p1' }],
    [['venue', 'create', 'g', '--data', JSON.stringify({ name: 'Hall', availabilities: hours })], 'POST', '/api/v2/groups/g/venues', { name: 'Hall', availabilities: hours }],
    [['venue', 'create', 'g', '--name', 'Room', '--data', '{"name":"Hall","about":"a"}'], 'POST', '/api/v2/groups/g/venues', { name: 'Room', about: 'a' }],
    [['venue', 'create', 'g', '--capacity', '3'], /Missing required flag --name \(or "name" in --data\)/],
    [['venue', 'create', 'g', '--name', 'Hall', '--capacity', 'many'], /--capacity must be an integer/],
    [['venue', 'update', 'v1', '--start-date', '2027-01-01', '--data', '{"website":"https://x.test"}'], 'PATCH', '/api/v2/venues/v1', { start_date: '2027-01-01', website: 'https://x.test' }],
    [['venue', 'get', 'v1'], 'GET', '/api/v2/venues/v1', null],
    [['venue', 'delete', 'v1'], 'DELETE', '/api/v2/venues/v1', null],
    [['venue', 'list', 'g', '--for-booking', 'true'], 'GET', '/api/v2/groups/g/venues?for_booking=true', null],
    [['venue', 'availability', 'v1', '--availabilities', JSON.stringify(hours)], 'PUT', '/api/v2/venues/v1/availability', { availabilities: hours }],
    [['venue', 'availability', 'v1', '--data', '{"availabilities":[]}'], 'PUT', '/api/v2/venues/v1/availability', { availabilities: [] }],
    [['venue', 'availability', 'v1', '--availabilities', '[]', '--data', JSON.stringify({ availabilities: hours })], 'PUT', '/api/v2/venues/v1/availability', { availabilities: [] }],
    [['venue', 'availability', 'v1'], /Missing required flag --availabilities \(or "availabilities" in --data\)/],
    [['venue', 'conflict', 'v1', '--start', '2027-01-05T10:00:00Z', '--end', '2027-01-05T11:00:00Z', '--event', 'e1'], 'GET', '/api/v2/venues/v1/conflict?start_time=2027-01-05T10%3A00%3A00Z&end_time=2027-01-05T11%3A00%3A00Z&event_id=e1', null],
    [['venue', 'conflict', 'v1', '--start', '2027-01-05T10:00:00Z'], /--end/],
    [['place', 'save', '--name', 'Cafe', '--latitude', '31.2', '--longitude', '121.5', '--amap-poi-id', 'B0'], 'POST', '/api/v2/places', { name: 'Cafe', latitude: 31.2, longitude: 121.5, amap_poi_id: 'B0' }],
    [['place', 'save', '--data', '{"name":"Cafe","data":{"k":1}}'], 'POST', '/api/v2/places', { name: 'Cafe', data: { k: 1 } }],
    [['place', 'save', '--name', 'Cafe', '--extras', '{"k":2}', '--data', '{"data":{"k":1}}'], 'POST', '/api/v2/places', { name: 'Cafe', data: { k: 2 } }],
    [['place', 'save', '--name', 'Bar', '--data', '{"name":"Cafe","address":"1 Road"}'], 'POST', '/api/v2/places', { name: 'Bar', address: '1 Road' }],
    [['place', 'save', '--address', '1 Road'], /Missing required flag --name \(or "name" in --data\)/],
    [['place', 'lookup', 'coffee', '--region', 'Shanghai'], 'GET', '/api/v2/places/lookup?region=Shanghai&query=coffee', null],
    [['place', 'search', 'cafe'], 'GET', '/api/v2/places/search?q=cafe', null],
    [['place', 'list', '--limit', '2'], 'GET', '/api/v2/places?limit=2', null],
    [['place', 'get', 'p1'], 'GET', '/api/v2/places/p1', null],
  ])
})

test('markers and tracks: data only, flags only, mixed, and missing required fields', async () => {
  await runCases([
    [['marker', 'create', 'g', '--title', 'Cafe', '--place', 'p1', '--category', 'Food & Drink'], 'POST', '/api/v2/groups/g/markers', { title: 'Cafe', place_id: 'p1', category: 'Food & Drink' }],
    [['marker', 'create', 'g', '--data', '{"title":"Cafe","place_id":"p1","data":{"k":1}}'], 'POST', '/api/v2/groups/g/markers', { title: 'Cafe', place_id: 'p1', data: { k: 1 } }],
    [['marker', 'create', 'g', '--title', 'Cafe', '--place', 'p1', '--extras', '{"k":2}'], 'POST', '/api/v2/groups/g/markers', { title: 'Cafe', place_id: 'p1', data: { k: 2 } }],
    [['marker', 'create', 'g', '--place', 'p2', '--data', '{"title":"Cafe","place_id":"p1"}'], 'POST', '/api/v2/groups/g/markers', { title: 'Cafe', place_id: 'p2' }],
    [['marker', 'create', 'g', '--title', 'Cafe'], /Missing required flag --place \(or "place_id" in --data\)/],
    [['marker', 'update', 'm1', '--link', 'https://x.test', '--data', '{"about":"a"}'], 'PATCH', '/api/v2/markers/m1', { link: 'https://x.test', about: 'a' }],
    [['marker', 'get', 'm1'], 'GET', '/api/v2/markers/m1', null],
    [['marker', 'delete', 'm1'], 'DELETE', '/api/v2/markers/m1', null],
    [['marker', 'list', '--category', 'Food'], 'GET', '/api/v2/markers?category=Food', null],
    [['marker', 'group', 'g', '--limit', '3'], 'GET', '/api/v2/groups/g/markers?limit=3', null],
    [['track', 'create', 'g', '--title', 'Main', '--slug', 'main-stage', '--managers', 'u1,u2', '--private', 'true'], 'POST', '/api/v2/groups/g/tracks', { title: 'Main', name: 'main-stage', manager_ids: ['u1', 'u2'], private: true }],
    [['track', 'create', 'g', '--data', '{"title":"Main","start_date":"2027-01-01"}'], 'POST', '/api/v2/groups/g/tracks', { title: 'Main', start_date: '2027-01-01' }],
    [['track', 'create', 'g', '--title', 'Side', '--data', '{"title":"Main","name":"m"}'], 'POST', '/api/v2/groups/g/tracks', { title: 'Side', name: 'm' }],
    [['track', 'create', 'g', '--slug', 'x'], /Missing required flag --title \(or "title" in --data\)/],
    [['track', 'update', 't1', '--description', 'D', '--data', '{"end_date":"2027-01-02"}'], 'PATCH', '/api/v2/tracks/t1', { description: 'D', end_date: '2027-01-02' }],
    [['track', 'list', 'g'], 'GET', '/api/v2/groups/g/tracks', null],
    [['track', 'get', 't1'], 'GET', '/api/v2/tracks/t1', null],
    [['track', 'delete', 't1'], 'DELETE', '/api/v2/tracks/t1', null],
  ])
})

test('floor plans, partners and the group schedule: data only, flags only, mixed, and missing required fields', async () => {
  const plan = { width: 10, height: 5, zones: [] }
  await runCases([
    [['group', 'floor-plan', 'g', '--compact', 'true'], 'GET', '/api/v2/groups/g/floor-plan?compact=true', null],
    [['group', 'floor-plan-set', 'g', '--floor-plan', JSON.stringify(plan)], 'PUT', '/api/v2/groups/g/floor-plan', { floor_plan: plan }],
    [['group', 'floor-plan-set', 'g', '--data', JSON.stringify({ floor_plan: plan })], 'PUT', '/api/v2/groups/g/floor-plan', { floor_plan: plan }],
    [['group', 'floor-plan-set', 'g', '--floor-plan', '{"width":1}', '--data', JSON.stringify({ floor_plan: plan })], 'PUT', '/api/v2/groups/g/floor-plan', { floor_plan: { width: 1 } }],
    [['group', 'floor-plan-set', 'g'], /Missing required flag --floor-plan \(or "floor_plan" in --data\)/],
    [['group', 'floor-plan-remove', 'g'], 'DELETE', '/api/v2/groups/g/floor-plan', null],
    [['group', 'partners', 'g', '--events', 'g1,g2'], 'PUT', '/api/v2/groups/g/partners', { event_union: ['g1', 'g2'] }],
    [['group', 'partners', 'g', '--data', '{"event_union":[],"venue_union":["g3"]}'], 'PUT', '/api/v2/groups/g/partners', { event_union: [], venue_union: ['g3'] }],
    [['group', 'partners', 'g', '--venues', 'g4', '--data', '{"event_union":["g1"],"venue_union":["g3"]}'], 'PUT', '/api/v2/groups/g/partners', { event_union: ['g1'], venue_union: ['g4'] }],
    [['group', 'schedule', 'g', '--start-date', '2027-01-01', '--end-date', '2027-01-07', '--track', 't1', '--venue', 'v1', '--joined', 'true'], 'GET', '/api/v2/groups/g/schedule?start_date=2027-01-01&end_date=2027-01-07&track_id=t1&venue_id=v1&joined=true', null],
    [['group', 'schedule', 'g', '--joined', 'maybe'], /--joined must be true or false/],
    [['group', 'events', 'g', '--when', 'past'], 'GET', '/api/v2/groups/g/events?when=past', null],
    [['group', 'deleted-events', 'g'], 'GET', '/api/v2/groups/g/deleted-events', null],
  ])
})

test('event participants shows an EMAIL column only when emails are asked for', async () => {
  const user = { id: 'u1', handle: 'ada', nickname: 'Ada', image_url: null }
  const data = [
    { id: 'p1', status: 'attending', checked_in_at: null, user, email: 'ada@example.com' },
    { id: 'p2', status: 'pending', checked_in_at: null, user: { ...user, id: 'u2', handle: 'bo', nickname: 'Bo' }, email: null },
  ]
  await withServer(
    () => ({ status: 200, body: { data, next_cursor: null } }),
    async (api) => {
      const plain = await signedIn(api, ['event', 'participants', 'e1'])
      assert.equal(plain.code, 0, plain.err)
      assert.doesNotMatch(plain.out, /EMAIL/)
      const withEmail = await signedIn(api, ['event', 'participants', 'e1', '--include-email', 'true'])
      assert.equal(withEmail.code, 0, withEmail.err)
      assert.match(withEmail.out, /EMAIL/)
      assert.match(withEmail.out, /ada@example\.com/)
      assert.match(withEmail.out.split('\n').find((l) => l.includes('p2')) ?? '', /-\s*$/)
      const off = await signedIn(api, ['event', 'participants', 'e1', '--include-email', 'false'])
      assert.doesNotMatch(off.out, /EMAIL/)
    },
  )
})

test('payments: Stripe keys, withdrawals and the platform side map flags and --data to the API', async () => {
  await runCases([
    [['payment', 'settings'], 'GET', '/api/v2/payment-settings', null],
    [['stripe', 'list'], 'GET', '/api/v2/stripe-settings', null],
    [['stripe', 'create', '--secret-key', 'sk_test_1', '--name', 'Main'], 'POST', '/api/v2/stripe-settings', { secret_key: 'sk_test_1', name: 'Main' }],
    [['stripe', 'create', '--data', '{"secret_key":"rk_test_2"}'], 'POST', '/api/v2/stripe-settings', { secret_key: 'rk_test_2' }],
    [['stripe', 'create', '--name', 'x'], /Missing required flag --secret-key/],
    [['stripe', 'update', 'k1', '--name', 'New'], 'PATCH', '/api/v2/stripe-settings/k1', { name: 'New' }],
    [['stripe', 'retry-webhook', 'k1'], 'POST', '/api/v2/stripe-settings/k1/retry-webhook', null],
    [['stripe', 'delete', 'k1'], 'DELETE', '/api/v2/stripe-settings/k1', null],
    [['stripe', 'for-event', 'e1'], 'GET', '/api/v2/events/e1/stripe-settings', null],
    [['withdrawal', 'groups'], 'GET', '/api/v2/payouts/groups', null],
    [['withdrawal', 'balance', 'g'], 'GET', '/api/v2/groups/g/payouts/balance', null],
    [['withdrawal', 'list', 'g'], 'GET', '/api/v2/groups/g/withdrawals', null],
    [['withdrawal', 'create', 'g', '--bank', 'CMB', '--account', '6222 1', '--holder', 'A'], 'POST', '/api/v2/groups/g/withdrawals', { bank_name: 'CMB', bank_account_number: '6222 1', bank_account_name: 'A' }],
    [['withdrawal', 'create', 'g', '--bank', 'CMB'], /Missing required flag --account/],
    [['withdrawal', 'admin-list', '--status', 'pending'], 'GET', '/api/v2/admin/withdrawals?status=pending', null],
    [['withdrawal', 'admin-list', '--status', 'paid'], /--status must be one of pending, completed, rejected/],
    [['withdrawal', 'admin-get', 'w1'], 'GET', '/api/v2/admin/withdrawals/w1', null],
    [['withdrawal', 'admin-update', 'w1', '--status', 'rejected', '--note', 'wrong account'], 'PATCH', '/api/v2/admin/withdrawals/w1', { status: 'rejected', note: 'wrong account' }],
  ])
})

test('a Stripe secret key given as a flag or in --data is redacted from errors', async () => {
  await withServer(
    (req) => echo((JSON.parse(req.body) as { secret_key: string }).secret_key),
    async (api) => {
      for (const argv of [
        ['stripe', 'create', '--secret-key', 'sk_test_SECRET_1'],
        ['stripe', 'create', '--data', '{"secret_key":"sk_test_SECRET_2"}'],
      ]) {
        const r = await signedIn(api, argv)
        assert.equal(r.code, 1)
        assert.ok(!r.err.includes('SECRET'), r.err)
        assert.match(r.err, /\[redacted\]/)
      }
    },
  )
})

test('the WeChat cashier: a link for an order, and the prepay of the cashier page', async () => {
  await runCases([
    [['ticket', 'wechat-cashier-prepay', '--token', 'T', '--code', 'C'], 'POST', '/api/v2/wechat-cashier/prepay', { t: 'T', code: 'C' }],
    [['ticket', 'wechat-cashier-prepay', '--token', 'T'], /Missing required flag --code/],
  ])
})

test('ticket wechat-cashier prints the link, and fails clearly when the order gets no cashier link', async () => {
  const answers = [
    { status: 200, body: { provider: 'wechat', client: { cashier_url: 'https://pay.example/wechat-pay?t=T', expires_in: 600 } } },
    { status: 200, body: { provider: 'stripe', client: { checkout_url: 'https://checkout.stripe.example/s' } } },
  ]
  await withServer(
    () => answers.shift() ?? { status: 500 },
    async (api, seen) => {
      const ok = await signedIn(api, ['ticket', 'wechat-cashier', 'o1'])
      assert.equal(ok.code, 0, ok.err)
      const [req] = seen
      assert.ok(req)
      assert.equal(req.method, 'POST')
      assert.equal(req.url, '/api/v2/orders/o1/payment')
      assert.deepEqual(JSON.parse(req.body), { mode: 'cashier' })
      assert.match(ok.out, /https:\/\/pay\.example\/wechat-pay\?t=T/)
      assert.match(ok.out, /within 10 minutes/)
      const card = await signedIn(api, ['ticket', 'wechat-cashier', 'o2'])
      assert.equal(card.code, 1)
      assert.match(card.err, /did not get a WeChat cashier link/)
      assert.doesNotMatch(card.out + card.err, /undefined|NaN/)
    },
  )
})

test('discussion: boards, topics, replies, comments, stars and the event discussion map flags and --data', async () => {
  await runCases([
    [['board', 'list', 'g', '--include-archived', 'true'], 'GET', '/api/v2/groups/g/boards?include_archived=true', null],
    [['board', 'create', 'g', '--name', 'News', '--visibility', 'team', '--teams', 't1,t2', '--sort', '3'], 'POST', '/api/v2/groups/g/boards', { name: 'News', visibility: 'team', team_ids: ['t1', 't2'], sort: 3 }],
    [['board', 'create', 'g', '--data', '{"name":"N"}'], 'POST', '/api/v2/groups/g/boards', { name: 'N' }],
    [['board', 'create', 'g', '--slug', 'x'], /Missing required flag --name/],
    [['board', 'update', 'b1', '--archived', 'yes'], 'PATCH', '/api/v2/boards/b1', { archived: true }],
    [['board', 'delete', 'b1'], 'DELETE', '/api/v2/boards/b1', null],
    [['topic', 'list', 'g', '--board-slug', 'news', '--collection', 'unanswered', '--page', '2'], 'GET', '/api/v2/groups/g/topics?board_slug=news&collection=unanswered&page=2', null],
    [['topic', 'create', 'b1', '--title', 'Hi', '--tags', 'a,b', '--key', 'retry-key-0001'], 'POST', '/api/v2/boards/b1/topics', { title: 'Hi', tags: ['a', 'b'], idempotency_key: 'retry-key-0001' }],
    [['topic', 'update', 't1', '--board', 'b2'], 'PATCH', '/api/v2/topics/t1', { board_id: 'b2' }],
    [['topic', 'flag', 't1', '--reason', 'spam'], 'POST', '/api/v2/topics/t1/flag', { reason: 'spam' }],
    [['topic', 'unflag', 't1'], 'DELETE', '/api/v2/topics/t1/flag', null],
    [['topic', 'pin', 't1'], 'POST', '/api/v2/topics/t1/pin', null],
    [['topic', 'unlock', 't1'], 'DELETE', '/api/v2/topics/t1/lock', null],
    [['topic', 'restore', 't1'], 'POST', '/api/v2/topics/t1/restore', null],
    [['topic', 'star', 't1'], 'PUT', '/api/v2/topics/t1/star', null],
    [['reply', 'list', 't1', '--sort', 'newest'], 'GET', '/api/v2/topics/t1/replies?sort=newest', null],
    [['reply', 'create', 't1', '--content', 'yes', '--reply-to', 'r0'], 'POST', '/api/v2/topics/t1/replies', { content: 'yes', reply_to_id: 'r0' }],
    [['reply', 'create', 't1'], /Missing required flag --content/],
    [['reply', 'unstar', 'r1'], 'DELETE', '/api/v2/replies/r1/star', null],
    [['comment', 'list', '--kind', 'feedback', '--item-type', 'Event', '--item', 'e1'], 'GET', '/api/v2/comments?kind=feedback&item_type=Event&item_id=e1', null],
    [['comment', 'create', '--kind', 'comment', '--item-type', 'Topic', '--item', 't1', '--content', 'ok'], 'POST', '/api/v2/comments', { kind: 'comment', item_type: 'Topic', item_id: 't1', content: 'ok' }],
    [['comment', 'create', '--kind', 'like', '--item-type', 'Topic', '--item', 't1'], /--kind must be one of/],
    [['event', 'star', 'e1'], 'PUT', '/api/v2/events/e1/star', null],
    [['event', 'discussion', 'e1', '--sort', 'newest'], 'GET', '/api/v2/events/e1/discussion?sort=newest', null],
    [['event', 'discuss', 'e1', '--content', 'hello', '--sync-to-community', 'true'], 'POST', '/api/v2/events/e1/discussion', { content: 'hello', sync_to_community: true }],
    [['user', 'topics', 'u1', '--limit', '5'], 'GET', '/api/v2/users/u1/topics?limit=5', null],
  ])
})

test('polls: options and eligibility shorthands, close time, votes, export', async () => {
  await runCases([
    [['poll', 'list', 'g', '--status', 'open'], 'GET', '/api/v2/groups/g/polls?status=open', null],
    [['poll', 'create', 'g', '--title', 'Where', '--options', 'Cafe,Park', '--groups', 'g2', '--close-at', '2026-12-31 18:00', '--timezone', 'Asia/Shanghai'], 'POST', '/api/v2/groups/g/polls', { title: 'Where', options: [{ title: 'Cafe' }, { title: 'Park' }], eligible_group_ids: ['g2'], close_at: '2026-12-31T10:00:00Z' }],
    [['poll', 'create', 'g', '--title', 'Rate', '--type', 'number', '--min', '1', '--max', '5'], 'POST', '/api/v2/groups/g/polls', { title: 'Rate', poll_type: 'number', min_value: 1, max_value: 5 }],
    [['poll', 'create', 'g', '--title', 'T', '--close-at', '2026-12-31 18:00'], /--close-at "2026-12-31 18:00" has no offset; pass --timezone/],
    [['poll', 'update', 'p1', '--options', '[{"id":"o1","title":"Cafe"},"Beach"]', '--teams', 'none', '--close-at', 'none'], 'PATCH', '/api/v2/polls/p1', { options: [{ id: 'o1', title: 'Cafe' }, { title: 'Beach' }], eligible_team_ids: [], close_at: null }],
    [['poll', 'vote', 'p1', '--option', 'o1'], 'PUT', '/api/v2/polls/p1/vote', { option_id: 'o1' }],
    [['poll', 'vote', 'p1', '--options', 'o1,o2'], 'PUT', '/api/v2/polls/p1/vote', { option_ids: ['o1', 'o2'] }],
    [['poll', 'vote', 'p1', '--value', '4'], 'PUT', '/api/v2/polls/p1/vote', { value: 4 }],
    [['poll', 'vote', 'p1', '--data', '{"value":2}'], 'PUT', '/api/v2/polls/p1/vote', { value: 2 }],
    [['poll', 'vote', 'p1', '--option', 'o1', '--value', '4'], /exactly one of --option/],
    [['poll', 'vote', 'p1'], /exactly one of --option/],
    [['poll', 'unvote', 'p1'], 'DELETE', '/api/v2/polls/p1/vote', null],
    [['poll', 'close', 'p1'], 'POST', '/api/v2/polls/p1/close', null],
    [['poll', 'flag', 'p1', '--reason', 'off-topic'], 'POST', '/api/v2/polls/p1/flag', { reason: 'off-topic' }],
    [['poll', 'restore', 'p1'], 'POST', '/api/v2/polls/p1/restore', null],
    [['poll', 'delete', 'p1'], 'DELETE', '/api/v2/polls/p1', null],
  ])
})

test('forms: event forms, standalone forms and answers; registration and orders take --answers', async () => {
  await runCases([
    [['event-form', 'save', 'e1', '--fields', '["Name"]', '--title', 'Apply'], 'PUT', '/api/v2/events/e1/form', { fields: [{ label: 'Name' }], title: 'Apply' }],
    [['event-form', 'save', 'e1', '--data', '{"fields":[]}'], 'PUT', '/api/v2/events/e1/form', { fields: [] }],
    [['event-form', 'save', 'e1'], /Missing required flag --fields/],
    [['event-form', 'detach', 'e1'], 'DELETE', '/api/v2/events/e1/form', null],
    [['event-form', 'submissions', 'e1'], 'GET', '/api/v2/events/e1/form/submissions', null],
    [['event-form', 'answer', 'e1', '--answers', '{"f1":"x"}'], 'PATCH', '/api/v2/events/e1/form/submissions/mine', { answers: [{ field_id: 'f1', value: 'x' }] }],
    [['event-form', 'fill', 'e1', 'u1', '--answers', '[{"field_id":"f9","value":"ok"}]'], 'PATCH', '/api/v2/events/e1/form/submissions/u1', { answers: [{ field_id: 'f9', value: 'ok' }] }],
    [['event-form', 'submission', 'e1', 'u1'], 'GET', '/api/v2/events/e1/form/submissions/u1', null],
    [['form', 'create', '--title', 'Survey', '--published', 'true'], 'POST', '/api/v2/forms', { title: 'Survey', published: true }],
    [['form', 'update', 'f1', '--fields', '[{"id":"q1","label":"Name"},"Email"]'], 'PATCH', '/api/v2/forms/f1', { fields: [{ id: 'q1', label: 'Name' }, { label: 'Email' }] }],
    [['form', 'submit', 'f1', '--answers', '{"q1":"Ada","q2":["a","b"]}'], 'POST', '/api/v2/forms/f1/submissions', { answers: [{ field_id: 'q1', value: 'Ada' }, { field_id: 'q2', value: 'a|b' }] }],
    [['form', 'submit', 'f1'], /Missing required flag --answers/],
    [['form', 'submissions', 'f1', '--limit', '10'], 'GET', '/api/v2/forms/f1/submissions?limit=10', null],
    [['form', 'delete', 'f1'], 'DELETE', '/api/v2/forms/f1', null],
    [['me', 'form-submissions'], 'GET', '/api/v2/me/form-submissions', null],
    [['event', 'join', 'e1', '--answers', '{"q1":"Ada"}'], 'POST', '/api/v2/events/e1/registration', { answers: [{ field_id: 'q1', value: 'Ada' }] }],
    [['order', 'create', 'e1', 't1', '--answers', '{"q1":"Ada"}'], 'POST', '/api/v2/events/e1/tickets/t1/orders', { answers: [{ field_id: 'q1', value: 'Ada' }] }],
  ])
})

test('CSV exports print the text as is (poll export --by, form export)', async () => {
  const csv = '﻿"Submitted at","Name"\r\n"2026-12-01","Ada"\r\n'
  await withServer(
    () => ({ status: 200, body: csv, type: 'text/csv' }),
    async (api, seen) => {
      const p = await signedIn(api, ['poll', 'export', 'p1', '--by', 'voter'])
      assert.equal(p.code, 0, p.err)
      assert.equal(seen[0]?.url, '/api/v2/polls/p1/export?by=voter')
      assert.equal(p.out, csv)
      const f = await signedIn(api, ['form', 'export', 'f1'])
      assert.equal(f.code, 0, f.err)
      assert.equal(seen[1]?.url, '/api/v2/forms/f1/submissions.csv')
      assert.equal(f.out, csv)
      assert.equal(JSON.parse((await signedIn(api, ['form', 'export', 'f1', '--json'])).out), csv)
    },
  )
})

test('campaigns: Sola reviews and the Soda/Surf platform review map flags and --data', async () => {
  await runCases([
    [['campaign', 'list', '--group', 'g', '--mine', 'true', '--city', 'Shanghai'], 'GET', '/api/v2/campaigns?group=g&mine=true&city=Shanghai', null],
    [['campaign', 'create', '--title', 'Weekend', '--event-ids', 'e1,e2', '--media', 'https://x/a.png', '--group', 'g1', '--key', 'retry-key-0001'], 'POST', '/api/v2/campaigns', { title: 'Weekend', event_ids: ['e1', 'e2'], media: [{ type: 'image', url: 'https://x/a.png' }], group_id: 'g1', idempotency_key: 'retry-key-0001' }],
    [['campaign', 'create', '--data', '{"title":"D"}', '--kicker', 'none'], 'POST', '/api/v2/campaigns', { title: 'D', kicker: null }],
    [['campaign', 'create', '--kicker', 'x'], /Missing required flag --title/],
    [['campaign', 'update', 'c1', '--positions', 'e2,e1', '--status', 'published'], 'PATCH', '/api/v2/campaigns/c1', { positions: ['e2', 'e1'], status: 'published' }],
    [['campaign', 'update', 'c1', '--status', 'live'], /--status must be one of draft, published, archived/],
    [['campaign', 'submit', 'c1'], 'POST', '/api/v2/campaigns/c1/submit', null],
    [['campaign', 'delete', 'c1'], 'DELETE', '/api/v2/campaigns/c1', null],
    [['campaign', 'reviews', '--status', 'superseded'], 'GET', '/api/v2/campaign-reviews?status=superseded', null],
    [['campaign', 'decide', 'r1', '--decision', 'changes_requested', '--note', 'cover'], 'POST', '/api/v2/campaign-reviews/r1/decide', { decision: 'changes_requested', note: 'cover' }],
    [['campaign', 'decide', 'r1', '--decision', 'rejected'], /--decision must be one of approved, changes_requested/],
    [['campaign', 'admin-reviews', '--status', 'rejected', '--limit', '5'], 'GET', '/api/v2/admin/campaign-reviews?status=rejected&limit=5', null],
    [['campaign', 'admin-review', 'c1', '--decision', 'rejected', '--reason', 'spam'], 'POST', '/api/v2/admin/campaign-reviews/c1/review', { decision: 'rejected', reason: 'spam' }],
  ])
})

test('hackathons, hackathon projects and community projects map flags and --data', async () => {
  await runCases([
    [['hackathon', 'list', 'g', '--status', 'draft'], 'GET', '/api/v2/groups/g/hackathons?status=draft', null],
    [['hackathon', 'create', 'g', '--title', 'Hack', '--tracks', 'AI,Web3', '--can-submit-project', 'member', '--submit-close-at', '2026-12-31 18:00', '--timezone', 'Asia/Shanghai'], 'POST', '/api/v2/groups/g/hackathons', { title: 'Hack', tracks: [{ title: 'AI' }, { title: 'Web3' }], can_submit_project: 'member', submit_close_at: '2026-12-31T10:00:00Z' }],
    [['hackathon', 'create', 'g', '--tagline', 'x'], /Missing required flag --title/],
    [['hackathon', 'update', 'h1', '--event', 'none', '--projects-visibility', 'always'], 'PATCH', '/api/v2/hackathons/h1', { event_id: null, projects_visibility: 'always' }],
    [['hackathon', 'tracks', 'h1', '--tracks', '[{"id":"t1","title":"AI"},"Web3"]'], 'PUT', '/api/v2/hackathons/h1/tracks', { tracks: [{ id: 't1', title: 'AI' }, { title: 'Web3' }] }],
    [['hackathon', 'tracks', 'h1', '--data', '{"tracks":[]}'], 'PUT', '/api/v2/hackathons/h1/tracks', { tracks: [] }],
    [['hackathon', 'publish', 'h1'], 'POST', '/api/v2/hackathons/h1/publish', null],
    [['hackathon', 'unpublish', 'h1'], 'DELETE', '/api/v2/hackathons/h1/publish', null],
    [['hackathon', 'flag', 'h1', '--reason', 'spam'], 'POST', '/api/v2/hackathons/h1/flag', { reason: 'spam' }],
    [['hackathon', 'unflag', 'h1'], 'DELETE', '/api/v2/hackathons/h1/flag', null],
    [['hackathon', 'remove', 'h1'], 'DELETE', '/api/v2/hackathons/h1', null],
    [['hackathon', 'restore', 'h1'], 'POST', '/api/v2/hackathons/h1/restore', null],
    [['hackathon', 'judges-team', 'h1'], 'POST', '/api/v2/hackathons/h1/judges-team', null],
    [['hackathon-project', 'list', 'h1', '--sort', 'stars', '--recruiting', 'true', '--page', '2'], 'GET', '/api/v2/hackathons/h1/projects?recruiting=true&sort=stars&page=2', null],
    [['hackathon-project', 'create', 'h1', '--title', 'P1', '--recruiting', 'yes', '--tracks', 't1', '--tech', 'elixir,ts'], 'POST', '/api/v2/hackathons/h1/projects', { title: 'P1', recruiting: true, track_ids: ['t1'], tech: ['elixir', 'ts'] }],
    [['hackathon-project', 'update', 'p1', '--repo-links', 'https://git/x', '--tagline', 'none'], 'PATCH', '/api/v2/hackathon-projects/p1', { repo_links: ['https://git/x'], tagline: null }],
    [['hackathon-project', 'delete', 'p1'], 'DELETE', '/api/v2/hackathon-projects/p1', null],
    [['hackathon-project', 'submit', 'p1'], 'POST', '/api/v2/hackathon-projects/p1/submit', null],
    [['hackathon-project', 'unsubmit', 'p1'], 'DELETE', '/api/v2/hackathon-projects/p1/submit', null],
    [['hackathon-project', 'review', 'p1', '--decision', 'approve', '--note', 'nice'], 'POST', '/api/v2/hackathon-projects/p1/review', { decision: 'approve', note: 'nice' }],
    [['hackathon-project', 'review', 'p1', '--decision', 'approved'], /--decision must be one of approve, reject/],
    [['hackathon-project', 'award', 'p1', '--award', 'Best idea'], 'PUT', '/api/v2/hackathon-projects/p1/award', { award: 'Best idea' }],
    [['hackathon-project', 'award', 'p1', '--award', 'none'], 'PUT', '/api/v2/hackathon-projects/p1/award', { award: null }],
    [['hackathon-project', 'star', 'p1'], 'PUT', '/api/v2/hackathon-projects/p1/star', null],
    [['hackathon-project', 'unstar', 'p1'], 'DELETE', '/api/v2/hackathon-projects/p1/star', null],
    [['hackathon-project', 'add-member', 'p1', '--user', 'u2'], 'POST', '/api/v2/hackathon-projects/p1/members', { user_id: 'u2' }],
    [['hackathon-project', 'remove-member', 'p1', 'u2'], 'DELETE', '/api/v2/hackathon-projects/p1/members/u2', null],
    [['hackathon-project', 'leave', 'p1'], 'POST', '/api/v2/hackathon-projects/p1/leave', null],
    [['hackathon-project', 'transfer', 'p1', '--user', 'u2'], 'POST', '/api/v2/hackathon-projects/p1/transfer', { user_id: 'u2' }],
    [['hackathon-project', 'flag', 'p1'], 'POST', '/api/v2/hackathon-projects/p1/flag', {}],
    [['hackathon-project', 'unflag', 'p1'], 'DELETE', '/api/v2/hackathon-projects/p1/flag', null],
    [['project', 'list', 'g', '--page', '2'], 'GET', '/api/v2/groups/g/community-projects?page=2', null],
    [['project', 'create', 'g', '--title', 'Tool', '--gallery', 'https://x/1.png,https://x/2.png', '--status', 'draft'], 'POST', '/api/v2/groups/g/community-projects', { title: 'Tool', gallery: [{ url: 'https://x/1.png' }, { url: 'https://x/2.png' }], status: 'draft' }],
    [['project', 'update', 'cp1', '--gallery', '[{"url":"https://x/1.png","caption":"One"}]', '--website-url', 'none'], 'PATCH', '/api/v2/community-projects/cp1', { gallery: [{ url: 'https://x/1.png', caption: 'One' }], website_url: null }],
    [['project', 'hide', 'cp1'], 'POST', '/api/v2/community-projects/cp1/hide', null],
    [['project', 'invite', 'cp1', '--handle', 'ada', '--role', 'design'], 'POST', '/api/v2/community-projects/cp1/invites', { handle: 'ada', role: 'design' }],
    [['project', 'accept-invite', 'cp1', 'm1'], 'POST', '/api/v2/community-projects/cp1/members/m1/accept', null],
    [['project', 'leave', 'cp1', 'm1'], 'DELETE', '/api/v2/community-projects/cp1/members/m1', null],
    [['project', 'comments', 'cp1'], 'GET', '/api/v2/community-projects/cp1/comments', null],
    [['project', 'comment', 'cp1', '--content', 'Nice'], 'POST', '/api/v2/community-projects/cp1/comments', { content: 'Nice' }],
    [['project', 'remove-comment', 'cp1', 'k1'], 'DELETE', '/api/v2/community-projects/cp1/comments/k1', null],
  ])
})

test('oauth portal, grants and admin console map flags and --data', async () => {
  await runCases([
    [['oauth', 'apps'], 'GET', '/api/v2/oauth/applications', null],
    [['oauth', 'app-get', 'a1'], 'GET', '/api/v2/oauth/applications/a1', null],
    [['oauth', 'app-update', 'a1', '--status', 'draft', '--redirect-uris', 'https://a/cb,https://b/cb', '--accent-color', 'none'], 'PATCH', '/api/v2/oauth/applications/a1', { status: 'draft', redirect_uris: ['https://a/cb', 'https://b/cb'], accent_color: null }],
    [['oauth', 'app-delete', 'a1'], 'DELETE', '/api/v2/oauth/applications/a1', null],
    [['oauth', 'grants'], 'GET', '/api/v2/oauth/grants', null],
    [['oauth', 'grant-revoke', 'gr1'], 'DELETE', '/api/v2/oauth/grants/gr1', null],
    [['oauth', 'admin-apps', '--q', 'qa', '--status', 'active', '--page', '2'], 'GET', '/api/v2/admin/oauth/applications?q=qa&status=active&page=2', null],
    [['oauth', 'admin-app-get', 'a1'], 'GET', '/api/v2/admin/oauth/applications/a1', null],
    [['oauth', 'admin-app-review', 'a1', '--reviewed', 'false'], 'POST', '/api/v2/admin/oauth/applications/a1/review', { reviewed: false }],
    [['oauth', 'admin-app-review', 'a1'], 'POST', '/api/v2/admin/oauth/applications/a1/review', {}],
    [['oauth', 'admin-app-disable', 'a1'], 'POST', '/api/v2/admin/oauth/applications/a1/disable', null],
    [['oauth', 'admin-app-lift-block', 'a1'], 'POST', '/api/v2/admin/oauth/applications/a1/lift-block', null],
  ])
})

test('oauth app-create and app-rotate-secret: the secret goes to a new private file, or is printed once', async () => {
  const app = { id: 'a1', name: 'QA', client_id: 'sola_x', client_secret: 'shh-secret', status: 'active', confidential: true }
  await withServer(
    () => ({ status: 201, body: app }),
    async (api, seen) => {
      const dir = await mkdtemp(join(tmpdir(), 'sola-cli-test-'))
      const file = join(dir, 'qa.json')
      const r = await signedIn(api, ['oauth', 'app-create', '--name', 'QA', '--redirect-uris', 'https://e/cb', '--allowed-scopes', 'openid,profile', '--confidential', 'true', '--credentials-out', file, '--json'])
      assert.equal(r.code, 0, r.err)
      assert.equal(seen[0]?.url, '/api/v2/oauth/applications')
      assert.deepEqual(JSON.parse(seen[0]?.body ?? ''), { name: 'QA', redirect_uris: ['https://e/cb'], allowed_scopes: ['openid', 'profile'], confidential: true })
      assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), app)
      assert.equal((await stat(file)).mode & 0o777, 0o600)
      assert.doesNotMatch(r.out, /shh-secret/)
      assert.equal(JSON.parse(r.out).credentials_out, file)

      const again = await signedIn(api, ['oauth', 'app-rotate-secret', 'a1', '--credentials-out', file])
      assert.equal(again.code, 2)
      assert.match(again.err, /it must not exist yet/)
      assert.equal(seen.length, 1, 'no request when the file exists')

      const shown = await signedIn(api, ['oauth', 'app-rotate-secret', 'a1'])
      assert.equal(shown.code, 0, shown.err)
      assert.equal(seen[1]?.url, '/api/v2/oauth/applications/a1/rotate-secret')
      assert.match(shown.out, /client_secret: shh-secret\nShown once/)
    },
  )
  await withServer(
    () => ({ status: 422, body: { error: { code: 'invalid', message: 'reserved platform name' } } }),
    async (api) => {
      const file = join(await mkdtemp(join(tmpdir(), 'sola-cli-test-')), 'qa.json')
      const r = await signedIn(api, ['oauth', 'app-create', '--name', 'Sola Login', '--credentials-out', file])
      assert.equal(r.code, 1)
      assert.match(r.err, /reserved platform name/)
      await assert.rejects(stat(file), 'the reserved file is removed when the call fails')
    },
  )
})

test('oauth protocol: discovery, authorize, token, userinfo and revoke use the legacy paths at the API origin', async () => {
  await withServer(
    (req) => {
      if (req.url.startsWith('/api/v1/oauth/token') && req.body.includes('code=bad')) return { status: 400, body: { error: 'invalid_grant', error_description: 'Authorization code already used or expired' } }
      if (req.url.startsWith('/api/v1/oauth/token')) return { status: 200, body: { access_token: 'AT-1', refresh_token: 'RT-1', id_token: 'ID-1', token_type: 'Bearer', expires_in: 3600, scope: 'openid' } }
      return { status: 200, body: { ok: true } }
    },
    async (api, seen) => {
      const dir = await mkdtemp(join(tmpdir(), 'sola-cli-test-'))
      const creds = join(dir, 'qa.json')
      await writeFile(creds, JSON.stringify({ client_id: 'sola_c', client_secret: 's:é' }))

      const d = await signedIn(api, ['oauth', 'discovery'])
      assert.equal(d.code, 0, d.err)
      assert.equal(seen[0]?.url, '/.well-known/openid-configuration')
      assert.equal(seen[0]?.headers.authorization, undefined)

      const info = await signedIn(api, ['oauth', 'authorize-info', '--client-id', 'sola_c', '--redirect-uri', 'https://e/cb', '--scope', 'openid,profile', '--code-challenge', 'CH'])
      assert.equal(info.code, 0, info.err)
      assert.equal(seen[1]?.method, 'GET')
      assert.equal(seen[1]?.url, '/api/v1/oauth/authorize?client_id=sola_c&redirect_uri=https%3A%2F%2Fe%2Fcb&response_type=code&scope=openid+profile&code_challenge=CH&code_challenge_method=S256')
      assert.equal(seen[1]?.headers.authorization, 'Bearer tok-stored')

      const az = await signedIn(api, ['oauth', 'authorize', '--client-id', 'sola_c', '--redirect-uri', 'https://e/cb', '--scope', 'openid', '--code-challenge', 'CH', '--state', 'xyz'])
      assert.equal(az.code, 0, az.err)
      assert.equal(seen[2]?.url, '/api/v1/oauth/authorize')
      assert.deepEqual(JSON.parse(seen[2]?.body ?? ''), { client_id: 'sola_c', redirect_uri: 'https://e/cb', response_type: 'code', scope: 'openid', code_challenge: 'CH', code_challenge_method: 'S256', state: 'xyz', decision: 'allow' })

      const tok = join(dir, 'tok.json')
      const t = await signedIn(api, ['oauth', 'token', '--credentials-file', creds, '--code', 'C1', '--redirect-uri', 'https://e/cb', '--code-verifier', 'V', '--out', tok, '--json'])
      assert.equal(t.code, 0, t.err)
      assert.equal(seen[3]?.headers.authorization, `Basic ${Buffer.from('sola_c:s%3A%C3%A9').toString('base64')}`)
      assert.equal(seen[3]?.headers['content-type'], 'application/x-www-form-urlencoded')
      assert.equal(seen[3]?.body, 'grant_type=authorization_code&code=C1&redirect_uri=https%3A%2F%2Fe%2Fcb&code_verifier=V')
      assert.deepEqual(JSON.parse(t.out), { token_type: 'Bearer', expires_in: 3600, scope: 'openid', out: tok })
      assert.equal(JSON.parse(await readFile(tok, 'utf8')).refresh_token, 'RT-1')

      const refresh = await signedIn(api, ['oauth', 'token', '--client-id', 'sola_pub', '--grant-type', 'refresh_token', '--token-file', tok, '--scope', 'openid'])
      assert.equal(refresh.code, 0, refresh.err)
      assert.equal(seen[4]?.headers.authorization, undefined)
      assert.equal(seen[4]?.body, 'grant_type=refresh_token&refresh_token=RT-1&scope=openid&client_id=sola_pub')

      const bad = join(dir, 'bad.json')
      const e = await signedIn(api, ['oauth', 'token', '--credentials-file', creds, '--code', 'bad', '--redirect-uri', 'https://e/cb', '--code-verifier', 'V', '--out', bad])
      assert.equal(e.code, 1)
      assert.equal(e.err, 'invalid_grant: Authorization code already used or expired')
      await assert.rejects(stat(bad))
      const ej = await signedIn(api, ['oauth', 'token', '--credentials-file', creds, '--code', 'bad', '--redirect-uri', 'https://e/cb', '--code-verifier', 'V', '--json'])
      assert.deepEqual(JSON.parse(ej.err), { error: 'invalid_grant', error_description: 'Authorization code already used or expired' })

      const u = await signedIn(api, ['oauth', 'userinfo', '--token-file', tok])
      assert.equal(u.code, 0, u.err)
      assert.equal(seen.at(-1)?.url, '/api/v1/oauth/userinfo')
      assert.equal(seen.at(-1)?.headers.authorization, 'Bearer AT-1')

      const rv = await signedIn(api, ['oauth', 'revoke', '--credentials-file', creds, '--token-file', tok, '--which', 'access'])
      assert.equal(rv.code, 0, rv.err)
      assert.equal(seen.at(-1)?.url, '/api/v1/oauth/revoke')
      assert.equal(seen.at(-1)?.body, 'token=AT-1')
    },
  )
})

test('oauth protocol commands check their flags before any request', async () => {
  assert.match((await cli(['oauth', 'token', '--client-id', 'c'])).err, /authorization_code needs --code, --redirect-uri and --code-verifier/)
  assert.match((await cli(['oauth', 'token', '--client-id', 'c', '--grant-type', 'refresh_token'])).err, /refresh_token needs --token-file/)
  assert.match((await cli(['oauth', 'token', '--code', 'c', '--redirect-uri', 'u', '--code-verifier', 'v'])).err, /Give --client-id or --credentials-file/)
  assert.match((await cli(['oauth', 'userinfo'])).err, /Give --token-file or set SOLA_OAUTH_ACCESS_TOKEN/)
  const signedOut = await cli(['oauth', 'authorize', '--client-id', 'c', '--redirect-uri', 'u', '--scope', 'openid', '--code-challenge', 'x'])
  assert.equal(signedOut.code, 1)
  assert.match(signedOut.err, /^unauthorized: Not signed in/)
  const p = await cli(['oauth', 'pkce', '--json'])
  assert.equal(p.code, 0)
  const pair = JSON.parse(p.out) as { code_verifier: string; code_challenge: string }
  assert.equal(pair.code_challenge, createHash('sha256').update(pair.code_verifier).digest('base64url'))
})

test('notifications, event review and platform admins map flags and --data to the API', async () => {
  await runCases([
    [['notification', 'list', '--limit', '50', '--cursor', 'c1'], 'GET', '/api/v2/notifications?limit=50&before=c1', null],
    [['notification', 'summary'], 'GET', '/api/v2/notifications/summary', null],
    [['notification', 'tasks', '--page', '2'], 'GET', '/api/v2/notifications/tasks?page=2', null],
    [['notification', 'read', '--ids', 'n1,n2'], 'POST', '/api/v2/notifications/mark-read', { ids: ['n1', 'n2'] }],
    [['notification', 'read', '--all', 'true'], 'POST', '/api/v2/notifications/mark-read', { all: true }],
    [['notification', 'read-all'], 'POST', '/api/v2/notifications/mark-all-read', null],
    [['notification', 'review', 'n1'], 'GET', '/api/v2/notifications/n1/review', null],
    [['event-review', 'list', '--group', 'g1'], 'GET', '/api/v2/event-reviews?group_id=g1', null],
    [['event-review', 'approve', 'e1'], 'POST', '/api/v2/events/e1/approve', null],
    [['event-review', 'reject', 'e1', '--reason', 'Off topic'], 'POST', '/api/v2/events/e1/reject', { reason: 'Off topic' }],
    [['event-review', 'reject', 'e1'], 'POST', '/api/v2/events/e1/reject', {}],
    [['platform-admin', 'list', '--limit', '10', '--offset', '20'], 'GET', '/api/v2/platform-admins?limit=10&offset=20', null],
    [['platform-admin', 'add', '--user', 'ada'], 'POST', '/api/v2/platform-admins', { user_id: 'ada' }],
    [['platform-admin', 'add', '--data', '{"user_id":"u1"}'], 'POST', '/api/v2/platform-admins', { user_id: 'u1' }],
    [['platform-admin', 'add'], /Missing required flag --user/],
    [['platform-admin', 'remove', 'ada'], 'DELETE', '/api/v2/platform-admins/ada', null],
  ])
})

test('direct messages and reports map flags and --data to the API', async () => {
  await runCases([
    [['conversation', 'list', '--box', 'requests', '--page', '2'], 'GET', '/api/v2/conversations?box=requests&page=2', null],
    [['conversation', 'list', '--box', 'spam'], /--box must be one of inbox, requests/],
    [['conversation', 'unread'], 'GET', '/api/v2/conversations/unread-count', null],
    [['conversation', 'start', '--to', 'ada', '--body', 'Hi'], 'POST', '/api/v2/conversations', { to: 'ada', body: 'Hi' }],
    [['conversation', 'start', '--to', 'ada'], /Missing required flag --body/],
    [['conversation', 'get', 'c1'], 'GET', '/api/v2/conversations/c1', null],
    [['conversation', 'delete', 'c1'], 'DELETE', '/api/v2/conversations/c1', null],
    [['conversation', 'messages', 'c1', '--before', 'm9'], 'GET', '/api/v2/conversations/c1/messages?before=m9', null],
    [['conversation', 'send', 'c1', '--body', 'Hello'], 'POST', '/api/v2/conversations/c1/messages', { body: 'Hello' }],
    [['conversation', 'read', 'c1'], 'POST', '/api/v2/conversations/c1/read', null],
    [['conversation', 'accept', 'c1'], 'POST', '/api/v2/conversations/c1/accept', null],
    [['conversation', 'mute', 'c1'], 'POST', '/api/v2/conversations/c1/mute', null],
    [['conversation', 'unmute', 'c1'], 'DELETE', '/api/v2/conversations/c1/mute', null],
    [['conversation', 'permission', 'ada'], 'GET', '/api/v2/users/ada/dm-permission', null],
    [['message', 'report', 'm1', '--reason', 'spam'], 'POST', '/api/v2/messages/m1/reports', { reason: 'spam' }],
    [['message', 'context', 'm1'], 'GET', '/api/v2/messages/m1/context', null],
    [['report', 'create', '--target-type', 'User', '--target-id', 'u1', '--reason', 'spam'], 'POST', '/api/v2/reports', { target_type: 'User', target_id: 'u1', reason: 'spam' }],
    [['report', 'create', '--target-type', 'User'], /Missing required flag --reason/],
    [['report', 'list', '--status', 'open', '--page', '1', '--limit', '5'], 'GET', '/api/v2/reports?status=open&page=1&limit=5', null],
    [['report', 'resolve', 'r1', '--status', 'dismissed', '--note', 'ok'], 'POST', '/api/v2/reports/r1/resolve', { status: 'dismissed', note: 'ok' }],
    [['report', 'resolve', 'r1', '--status', 'open'], /--status must be one of resolved, dismissed/],
    [['content-report', 'create', '--target-type', 'Event', '--target-id', 'e1', '--reason', 'fake'], 'POST', '/api/v2/content-reports', { target_type: 'Event', target_id: 'e1', reason: 'fake' }],
    [['content-report', 'create', '--target-type', 'User', '--target-id', 'u1', '--reason', 'x'], /--target-type must be one of Event, Topic/],
    [['content-report', 'admin-list', '--status', 'reviewed', '--page', '2'], 'GET', '/api/v2/admin/content-reports?status=reviewed&page=2', null],
    [['content-report', 'review', 'r1', '--decision', 'hide', '--note', 'scam'], 'POST', '/api/v2/admin/content-reports/r1/review', { decision: 'hide', note: 'scam' }],
    [['content-report', 'review', 'r1', '--decision', 'hide'], /Missing required flag --note/],
    [['content-report', 'restore', 'r1', '--note', 'mistake'], 'POST', '/api/v2/admin/content-reports/r1/restore', { note: 'mistake' }],
  ])
})

test('badges: classes, vouchers, badges and remember map flags and --data to the API', async () => {
  await runCases([
    [['badge-class', 'list', '--group', 'g', '--type', 'badge', '--creator', 'ada', '--page', '2'], 'GET', '/api/v2/badge-classes?group_handle=g&badge_type=badge&creator_handle=ada&page=2', null],
    [['badge-class', 'get', 'c1'], 'GET', '/api/v2/badge-classes/c1', null],
    [['badge-class', 'create', '--title', 'Speaker', '--group-id', 'g1', '--transferable', 'true', '--permissions', 'group_member_pass'], 'POST', '/api/v2/badge-classes', { title: 'Speaker', group_id: 'g1', transferable: true, permissions: ['group_member_pass'] }],
    [['badge-class', 'create', '--data', '{"title":"T","weighted":true}', '--type', 'private'], 'POST', '/api/v2/badge-classes', { title: 'T', weighted: true, badge_type: 'private' }],
    [['badge-class', 'create', '--name', 'x'], /Missing required flag --title/],
    [['badge-class', 'for-user', 'ada', '--limit', '5'], 'GET', '/api/v2/users/ada/badge-classes?limit=5', null],
    [['badge-class', 'invites', 'c1'], 'GET', '/api/v2/badge-classes/c1/invites', null],
    [['badge-class', 'send', 'c1', '--counter', '50'], 'POST', '/api/v2/badge-classes/c1/vouchers', { counter: 50 }],
    [['badge-class', 'send', 'c1', '--receiver-type', 'user', '--receivers', 'ada,bob', '--message', 'Thanks', '--expires', '2027-01-01T00:00:00Z'], 'POST', '/api/v2/badge-classes/c1/vouchers', { receiver_type: 'user', receivers: ['ada', 'bob'], message: 'Thanks', expires_at: '2027-01-01T00:00:00Z' }],
    [['voucher', 'list', '--sender', 'ada', '--group', 'g'], 'GET', '/api/v2/vouchers?sender_handle=ada&group_handle=g', null],
    [['voucher', 'get', 'v1'], 'GET', '/api/v2/vouchers/v1', null],
    [['voucher', 'code', 'v1'], 'GET', '/api/v2/vouchers/v1/code', null],
    [['voucher', 'revoke', 'v1'], 'POST', '/api/v2/vouchers/v1/revoke', null],
    [['voucher', 'reject', 'v1'], 'POST', '/api/v2/vouchers/v1/reject', null],
    [['voucher', 'use', 'v1', '--code', '123456'], 'POST', '/api/v2/vouchers/v1/use', { code: '123456' }],
    [['voucher', 'redeem', 'v1'], 'POST', '/api/v2/vouchers/v1/use', {}],
    [['badge', 'list', '--user', 'u1', '--owned', 'true', '--class', 'c1'], 'GET', '/api/v2/badges?user_id=u1&owned=true&badge_class_id=c1', null],
    [['badge', 'get', 'b1'], 'GET', '/api/v2/badges/b1', null],
    [['badge', 'update', 'b1', '--display', 'pinned'], 'PATCH', '/api/v2/badges/b1', { display: 'pinned' }],
    [['badge', 'update', 'b1', '--display', 'top'], /--display must be one of normal, hidden, pinned/],
    [['badge', 'transfer', 'b1', '--to', 'bob'], 'POST', '/api/v2/badges/b1/transfer', { target: 'bob' }],
    [['badge', 'burn', 'b1'], 'POST', '/api/v2/badges/b1/burn', null],
    [['badge', 'swap-code', 'b1'], 'POST', '/api/v2/badges/b1/swap-code', null],
    [['badge', 'swap', 'b1', '--swap-token', 'tk'], 'POST', '/api/v2/badges/b1/swap', { swap_token: 'tk' }],
    [['badge', 'swap', 'b1'], /Missing required flag --swap-token/],
    [['remember', 'meta'], 'GET', '/api/v2/remember/meta', null],
    [['remember', 'create', '--class', 'c9', '--message', 'Dinner'], 'POST', '/api/v2/remember', { badge_class_id: 'c9', message: 'Dinner' }],
    [['remember', 'get', 'r1'], 'GET', '/api/v2/remember/r1', null],
    [['remember', 'join', 'r1'], 'POST', '/api/v2/remember/r1/join', null],
    [['remember', 'cancel', 'r1'], 'POST', '/api/v2/remember/r1/cancel', null],
    [['remember', 'mint', 'r1'], 'POST', '/api/v2/remember/r1/mint', null],
    [['remember', 'related-groups', '--users', 'u1,u2'], 'GET', '/api/v2/remember/related-groups?user_ids=u1%2Cu2', null],
  ])
})

const m = (id: string) => ({ id, body: `text ${id}`, mine: id === 'm2', sender_id: 'u9', conversation_id: 'c1', created_at: '2026-12-20T02:00:00Z' })

test('notification list and conversation messages print the flag for the next page', async () => {
  const answers = [
    { status: 200, body: { data: [{ id: 'n1', action: 'event/approved', title: 'Approved', read: false, created_at: '2026-12-20T02:00:00Z' }], next_cursor: 'cur2' } },
    { status: 200, body: { data: [m('m1'), m('m2')], has_more: true } },
    { status: 200, body: { data: [m('m3'), m('m4')], has_more: true } },
  ]
  await withServer(
    () => answers.shift() ?? { status: 500 },
    async (api) => {
      const n = await signedIn(api, ['notification', 'list'])
      assert.equal(n.code, 0, n.err)
      assert.match(n.out, /event\/approved/)
      assert.match(n.out, /More: --cursor cur2/)
      const earlier = await signedIn(api, ['conversation', 'messages', 'c1'])
      assert.equal(earlier.code, 0, earlier.err)
      assert.match(earlier.out, /text m1/)
      assert.match(earlier.out, /\byou\b/)
      assert.match(earlier.out, /Earlier: --before m1/)
      const later = await signedIn(api, ['conversation', 'messages', 'c1', '--after', 'm2'])
      assert.match(later.out, /More: --after m4/)
    },
  )
})
