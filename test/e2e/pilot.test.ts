// End-to-end: the pilot flow through the real `sola` binary against a running solax (dev env, for the mailbox).
//   SOLAX_API=http://localhost:4000/api/v2 pnpm test:e2e
// Sign-in codes are read from the dev mailbox (SOLAX_MAILBOX, default <origin>/dev/mailbox/json).
import { describe, it, before, after as afterAll } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeTempDir, removeTempDir } from './tempdir.ts'
import { fileURLToPath } from 'node:url'

const API = process.env.SOLAX_API
const CLI = fileURLToPath(new URL('../../src/cli.ts', import.meta.url))
const run = Date.now().toString(36) + Math.random().toString(36).slice(2, 5)

interface Result {
  code: number
  out: string
  err: string
}

let config = ''
// Set only once mkdtemp succeeded; cleanup touches nothing else.
let tempDir: string | undefined

function sola(profile: string, ...args: string[]): Promise<Result> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args, '--profile', profile],
      { env: { PATH: process.env.PATH, HOME: process.env.HOME, SOLA_CONFIG: config, SOLA_API: API } },
      (error, out, err) => resolve({ code: error ? Number(error.code ?? 1) : 0, out, err }),
    )
  })
}

async function ok(profile: string, ...args: string[]): Promise<string> {
  const r = await sola(profile, ...args)
  assert.equal(r.code, 0, `sola ${args.join(' ')} -> ${r.code}\n${r.err}`)
  return r.out
}

async function json<T = Record<string, unknown>>(profile: string, ...args: string[]): Promise<T> {
  return JSON.parse(await ok(profile, ...args, '--json')) as T
}

async function fails(code: number, profile: string, ...args: string[]): Promise<string> {
  const r = await sola(profile, ...args)
  assert.equal(r.code, code, `sola ${args.join(' ')} should exit ${code}, got ${r.code}\nstdout: ${r.out}\nstderr: ${r.err}`)
  return r.err
}

async function latestCode(email: string): Promise<string> {
  const mailbox = process.env.SOLAX_MAILBOX ?? new URL('/dev/mailbox/json', API).toString()
  const res = await fetch(mailbox)
  assert.ok(res.ok, `dev mailbox ${mailbox} -> ${res.status} (is solax running in dev?)`)
  const { data } = (await res.json()) as { data: { to: unknown[]; subject: string; sent_at?: string }[] }
  const mail = data
    .filter((m) => JSON.stringify(m.to).toLowerCase().includes(email.toLowerCase()))
    .toSorted((a, b) => (b.sent_at ?? '').localeCompare(a.sent_at ?? ''))[0]
  const code = mail?.subject.match(/\b(\d{6})\b/)?.[1]
  assert.ok(code, `no sign-in code in the dev mailbox for ${email}`)
  return code
}

async function signIn(profile: string, email: string): Promise<{ id: string; display_name: string }> {
  const sent = await json(profile, 'auth', 'signin', '--email', email, '--send-only')
  assert.equal(sent.sent, true)
  const code = await latestCode(email)
  const done = await json<{ user: { id: string; display_name: string }; profile: string }>(profile, 'auth', 'signin', '--email', email, '--code', code)
  assert.equal(done.profile, profile)
  return done.user
}

// The API answers RFC 3339 with microseconds ("...00.000000Z"); compare instants, not strings.
function instant(t: string): string {
  return new Date(t).toISOString()
}

// Local wall time `days` from now in a zone, as "YYYY-MM-DD HH:mm" (events must not have ended to be joined).
function futureDay(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

type Ev = { id: string; title: string; start_time: string; end_time: string; timezone: string | null; max_participant: number | null; viewer: { can_edit: boolean; can_check_in: boolean; registration_open: boolean; registration_status: string | null } }
type Participant = { user: { id: string }; status: string; checked_in_at: string | null }

describe('sola pilot flow against solax', () => {
  const orgEmail = `cli-org-${run}@example.com`
  const memEmail = `cli-mem-${run}@example.com`
  const handle = `cli-${run}`.slice(0, 20)
  const day = futureDay(30)
  let org = { id: '', display_name: '' }
  let mem = { id: '', display_name: '' }
  let isoEvent: Ev
  let smallEvent: Ev

  before(async () => {
    assert.ok(API, 'set SOLAX_API to a running solax, e.g. http://localhost:4000/api/v2')
    tempDir = await makeTempDir()
    config = join(tempDir, 'config.json')
  })

  afterAll(async () => {
    await removeTempDir(tempDir)
  })

  it('signs two users in by emailed code, per profile', async () => {
    org = await signIn('org', orgEmail)
    mem = await signIn('mem', memEmail)
    assert.notEqual(org.id, mem.id)
    assert.equal((await json<{ id: string }>('org', 'auth', 'whoami')).id, org.id)
    assert.equal((await json<{ id: string }>('mem', 'auth', 'whoami')).id, mem.id)
    const readable = await ok('mem', 'auth', 'whoami')
    assert.match(readable, new RegExp(`id:\\s+${mem.id}`))
    assert.match(readable, /profile:\s+mem/)
    const saved = JSON.parse(await readFile(config, 'utf8')) as { profiles: Record<string, { api: string; token: string }> }
    assert.deepEqual(Object.keys(saved.profiles).toSorted(), ['mem', 'org'])
    assert.equal(saved.profiles.org?.api, API?.replace(/\/+$/, ''))
  })

  it('signin without --code and without a terminal sends a code and says how to finish; a wrong code is invalid_code', async () => {
    const email = `cli-other-${run}@example.com`
    const out = await ok('other', 'auth', 'signin', '--email', email)
    assert.match(out, new RegExp(`Code sent to ${email}\\. Finish with:\\n  sola auth signin --email ${email} --code <code>`))
    const code = await latestCode(email)
    const wrong = code === '000000' ? '111111' : '000000'
    assert.match(await fails(1, 'other', 'auth', 'signin', '--email', email, '--code', wrong), /^invalid_code: /)
    await fails(1, 'other', 'auth', 'whoami')
  })

  it('creates a group and shows it with the caller role', async () => {
    const g = await json<{ handle: string; nickname: string; timezone: string; role: string }>(
      'org', 'group', 'create', '--handle', handle, '--name', 'CLI e2e', '--timezone', 'Asia/Shanghai')
    assert.deepEqual([g.handle, g.nickname, g.timezone, g.role], [handle, 'CLI e2e', 'Asia/Shanghai', 'owner'])
    assert.match(await ok('org', 'group', 'get', handle), /your role:\s+owner/)
    assert.equal((await json<{ role: string | null }>('mem', 'group', 'get', handle)).role, null)
    assert.match(await ok('nobody', 'group', 'get', handle), /timezone:\s+Asia\/Shanghai/)
  })

  it('reports API errors as `code: message` with field errors, exit 1', async () => {
    const dup = await fails(1, 'org', 'group', 'create', '--handle', handle)
    assert.match(dup, /^invalid: .*\n  handle: is already taken/)
    assert.match(await fails(1, 'org', 'group', 'create', '--handle', 'NO'), /^invalid: .*\n  handle: /)
    assert.match(await fails(1, 'org', 'group', 'get', `missing-${run}`.slice(0, 20)), /^not_found: /)
    const body = JSON.parse(await fails(1, 'org', 'group', 'get', `missing-${run}`.slice(0, 20), '--json')) as { error: { code: string } }
    assert.equal(body.error.code, 'not_found')
  })

  it('creates events from ISO times with offset and from local times', async () => {
    isoEvent = await json<Ev>('org', 'event', 'create', '--group', handle, '--title', 'ISO event',
      '--start', `${day}T19:00:00+08:00`, '--end', `${day}T21:00:00+08:00`, '--content', 'Bring a mug')
    assert.equal(instant(isoEvent.start_time), `${day}T11:00:00.000Z`)
    assert.equal(isoEvent.timezone, 'Asia/Shanghai')

    const ny = await json<Ev>('org', 'event', 'create', '--group', handle, '--title', 'Local NY',
      '--start', `${day} 09:00`, '--end', `${day} 10:30`, '--timezone', 'America/New_York')
    const nyOffsetH = (Date.parse(`${day}T09:00:00Z`) - Date.parse(ny.start_time)) / -3_600_000
    assert.ok(nyOffsetH === 4 || nyOffsetH === 5, `NY start ${ny.start_time}`)
    assert.equal(ny.timezone, 'America/New_York')

    smallEvent = await json<Ev>('org', 'event', 'create', '--group', handle, '--title', 'One seat',
      '--start', `${day} 10:00`, '--end', `${day} 12:00`, '--max', '1')
    assert.equal(instant(smallEvent.start_time), `${day}T02:00:00.000Z`, 'local time without --timezone uses the group zone')
    assert.equal(smallEvent.max_participant, 1)

    const readable = await ok('org', 'event', 'get', isoEvent.id)
    assert.match(readable, new RegExp(`when:\\s+${day} 19:00 Asia/Shanghai -> ${day} 21:00 Asia/Shanghai`))
    assert.match(readable, /you can:\s+edit, check in/)
    assert.match(readable, /Bring a mug/)
  })

  it('refuses bad events: server validation (exit 1), local usage errors (exit 2)', async () => {
    const backwards = await fails(1, 'org', 'event', 'create', '--group', handle, '--title', 'Backwards',
      '--start', `${day}T12:00:00Z`, '--end', `${day}T10:00:00Z`)
    assert.match(backwards, /^invalid: .*\n  end_time: /)
    await fails(2, 'org', 'event', 'create', '--group', handle, '--title', 'x', '--start', 'noon', '--end', 'later')
    await fails(2, 'org', 'event', 'create', '--group', handle, '--title', 'x', '--start', `${day} 10:00`, '--end', `${day} 11:00`, '--max', '0')
    assert.match(await fails(1, 'nobody', 'event', 'create', '--group', handle, '--title', 'x',
      '--start', `${day}T10:00:00Z`, '--end', `${day}T11:00:00Z`), /^unauthorized: Not signed in/)
    // (A non-member may publish: new groups default to can_publish_event = everyone, and v2 cannot change it yet.)
  })

  it('lists the group events', async () => {
    const list = await json<{ data: { id: string }[] }>('mem', 'group', 'events', handle)
    const ids = list.data.map((e) => e.id)
    assert.ok(ids.includes(isoEvent.id) && ids.includes(smallEvent.id), JSON.stringify(ids))
    assert.match(await ok('mem', 'group', 'events', handle), /ISO event/)
  })

  it('shows the viewer block per caller', async () => {
    const asMem = await json<Ev>('mem', 'event', 'get', isoEvent.id)
    assert.deepEqual(asMem.viewer, { can_edit: false, can_check_in: false, registration_open: true, registration_status: null })
    const asOrg = await json<Ev>('org', 'event', 'get', isoEvent.id)
    assert.equal(asOrg.viewer.can_check_in, true)
    assert.match(await fails(1, 'mem', 'event', 'get', 'aaaaaaaaaaaaa'), /^not_found: /)
  })

  it('joins an event (idempotent) and refuses a full one', async () => {
    assert.match(await ok('mem', 'event', 'join', isoEvent.id), /^Registered for event .*: attending\./)
    assert.match(await ok('mem', 'event', 'register', isoEvent.id), /^Already registered for event .*: attending\./)
    assert.equal((await json<Ev>('mem', 'event', 'get', isoEvent.id)).viewer.registration_status, 'attending')

    assert.equal((await json<Participant>('mem', 'event', 'join', smallEvent.id)).status, 'attending')
    assert.match(await fails(1, 'org', 'event', 'join', smallEvent.id), /^full: /)
    assert.match(await fails(1, 'nobody', 'event', 'join', isoEvent.id), /^unauthorized: Not signed in/)
  })

  it('lists participants and checks one in (organizers only, idempotent)', async () => {
    const list = await json<{ data: Participant[] }>('org', 'event', 'participants', isoEvent.id)
    assert.deepEqual(list.data.map((p) => [p.user.id, p.status, p.checked_in_at]), [[mem.id, 'attending', null]])
    assert.match(await ok('org', 'event', 'participants', isoEvent.id), new RegExp(`${mem.id}\\s+.*attending\\s+-`))

    assert.match(await fails(1, 'mem', 'event', 'checkin', isoEvent.id, '--user', mem.id), /^forbidden: /)
    const first = await json<Participant>('org', 'event', 'checkin', isoEvent.id, '--user', mem.id)
    assert.ok(first.checked_in_at)
    const again = await json<Participant>('org', 'event', 'check-in', isoEvent.id, '--user', mem.id)
    assert.equal(again.checked_in_at, first.checked_in_at)
    assert.match(await ok('org', 'event', 'checkin', isoEvent.id, '--user', mem.id), /^Checked in .* at \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\./)
    assert.match(await fails(1, 'org', 'event', 'checkin', isoEvent.id, '--user', org.id), /^not_registered: /)

    const after = await json<{ data: Participant[] }>('org', 'event', 'participants', isoEvent.id)
    assert.equal(after.data[0]?.checked_in_at, first.checked_in_at)
  })

  it('signs out: the server revokes the token and the profile forgets it', async () => {
    const saved = JSON.parse(await readFile(config, 'utf8')) as { profiles: Record<string, { token?: string }> }
    const token = saved.profiles.mem?.token
    assert.ok(token)
    assert.match(await ok('mem', 'auth', 'signout'), /Signed out \(profile "mem"\)\./)
    assert.match(await fails(1, 'mem', 'auth', 'whoami'), /^unauthorized: Not signed in/)
    const me = await fetch(`${API}/me`, { headers: { Authorization: `Bearer ${token}` } })
    assert.equal(me.status, 401, 'revoked token must no longer authenticate')
    assert.equal((await json<{ id: string }>('org', 'auth', 'whoami')).id, org.id, 'other profiles stay signed in')
  })
})
