// main() with a fake terminal: exit codes and error output, no server needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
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
