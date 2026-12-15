// Flag-to-request mapping of the generic API commands (src/op.ts), and API coverage of the command table.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse, UsageError } from '../../src/args.ts'
import { commands } from '../../src/cli.ts'
import { buildBody, collect, convert, int, json, list, oneOf, s, time, bool, num, tz, type Field } from '../../src/op.ts'

function args(argv: string[]) {
  const p = parse(argv, commands)
  assert.equal(p.kind, 'run')
  if (p.kind !== 'run') throw new Error('unreachable')
  return p.args
}

test('convert: each kind', () => {
  assert.equal(convert(s('a', ''), 'x y', undefined), 'x y')
  assert.equal(convert(int('a', ''), '-3', undefined), -3)
  assert.equal(convert(num('a', ''), '31.25', undefined), 31.25)
  assert.equal(convert(bool('a', ''), 'yes', undefined), true)
  assert.equal(convert(bool('a', ''), 'FALSE', undefined), false)
  assert.deepEqual(convert(list('a', ''), 'a, b,,c', undefined), ['a', 'b', 'c'])
  assert.deepEqual(convert(json('a', ''), '{"x":[1]}', undefined), { x: [1] })
  assert.equal(convert(time('start_time', '', { flag: 'start' }), '2026-12-20 10:00', 'Asia/Shanghai'), '2026-12-20T02:00:00Z')
  assert.equal(convert(time('start_time', '', { serverLocal: true }), '2026-12-20 10:00', undefined), '2026-12-20T10:00')
  assert.equal(convert(tz('timezone', ''), 'asia/shanghai', undefined), 'Asia/Shanghai')
})

test('convert: bad values are usage errors naming the flag', () => {
  const bad: [Field, string, RegExp][] = [
    [int('max_participant', '', { flag: 'max' }), '1.5', /--max must be an integer/],
    [num('latitude', ''), '1e3', /--latitude must be a number/],
    [bool('map_enabled', ''), 'maybe', /--map-enabled must be true or false/],
    [json('social_links', ''), '{x', /--social-links must be JSON/],
    [oneOf('role', ['member', 'manager'], ''), 'boss', /--role must be one of member, manager; got "boss"/],
    [time('start_time', '', { flag: 'start' }), '2026-12-20 10:00', /--start "2026-12-20 10:00" has no offset; pass --timezone/],
    [tz('timezone', ''), 'Nowhere/Land', /Unknown time zone/],
  ]
  for (const [f, raw, pattern] of bad) assert.throws(() => convert(f, raw, undefined), (e: unknown) => e instanceof UsageError && pattern.test(e.message), raw)
})

test('json flags read @FILE', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'sola-cli-test-')), 'plan.json')
  await writeFile(file, '{"floors":[]}')
  assert.deepEqual(convert(json('floor_plan', ''), `@${file}`, undefined), { floors: [] })
  assert.throws(() => convert(json('floor_plan', ''), '@/nonexistent/plan.json', undefined), /--floor-plan: cannot read/)
})

test('only given flags are sent; renamed and nested keys map to API names', () => {
  const a = args(['group', 'update', 'my-group', '--name', 'New', '--map-enabled', 'false', '--tags', 'a,b'])
  const fields = [s('nickname', '', { flag: 'name' }), bool('map_enabled', ''), list('tags', ''), s('bio', '')]
  assert.deepEqual(collect(fields, a), { nickname: 'New', map_enabled: false, tags: ['a', 'b'] })
  const card = args(['card', 'save', 'my-group', '--headline', 'Hi', '--roles', 'engineer', '--publish', 'true'])
  const cardFields = [s('social_profile.headline', ''), list('social_profile.role_tags', '', { flag: 'roles' }), bool('publish', '')]
  assert.deepEqual(collect(cardFields, card), { social_profile: { headline: 'Hi', role_tags: ['engineer'] }, publish: true })
})

test('--data is the base body; flags override it; required fields may come from either', async () => {
  const fields = [s('subject', '', { required: true }), s('content', '', { required: true })]
  const a = args(['group', 'email', 'g', '--data', '{"subject":"From data","content":"Body"}', '--subject', 'From flag'])
  assert.deepEqual(await buildBody(fields, a), { subject: 'From flag', content: 'Body' })
  const missing = args(['group', 'email', 'g', '--subject', 'S'])
  await assert.rejects(buildBody(fields, missing), /Missing required flag --content \(or "content" in --data\)/)
  await assert.rejects(buildBody(fields, args(['group', 'email', 'g', '--data', '[1]'])), /--data must be a JSON object/)
  await assert.rejects(buildBody(fields, args(['group', 'email', 'g', '--data', '{'])), /--data must be a JSON object/)
  const file = join(await mkdtemp(join(tmpdir(), 'sola-cli-test-')), 'body.json')
  await writeFile(file, '{"subject":"S","content":"C"}')
  assert.deepEqual(await buildBody(fields, args(['group', 'email', 'g', '--data', `@${file}`])), { subject: 'S', content: 'C' })
})

// Operations of the generated schema: "METHOD /api/v2/path" -> does it take a JSON request body?
async function apiOperations(): Promise<Map<string, boolean>> {
  const schema = await readFile(new URL('../../src/api/schema.d.ts', import.meta.url), 'utf8')
  const pathsPart = schema.slice(schema.indexOf('export interface paths'), schema.indexOf('export type webhooks'))
  const opsPart = schema.slice(schema.indexOf('export interface operations'))
  const jsonBody = new Map<string, boolean>()
  for (const block of opsPart.split(/\n {4}"/).slice(1)) {
    const id = block.slice(0, block.indexOf('"'))
    const req = block.indexOf('requestBody')
    const body = req < 0 ? '' : block.slice(req, block.indexOf('responses:', req))
    jsonBody.set(id, body.includes('"application/json"'))
  }
  const ops = new Map<string, boolean>()
  for (const block of pathsPart.split(/\n {4}"(?=\/api\/)/).slice(1)) {
    const path = block.slice(0, block.indexOf('"'))
    for (const m of block.matchAll(/\n {8}(get|put|post|delete|patch): operations\["([^"]+)"\]/g)) {
      const id = m[2] ?? ''
      assert.ok(jsonBody.has(id), `operation ${id} not found`)
      ops.set(`${(m[1] ?? '').toUpperCase()} ${path}`, jsonBody.get(id) === true)
    }
  }
  return ops
}

test('every operation in the API document is reachable from a command', async () => {
  const ops = await apiOperations()
  assert.ok(ops.size > 50, `parsed ${ops.size} operations`)
  const covered = new Set(commands.flatMap((c) => c.api ?? []))
  assert.deepEqual([...ops.keys()].filter((o) => !covered.has(o)), [], 'operations without a command')
  assert.deepEqual([...covered].filter((o) => !ops.has(o)), [], 'commands naming operations the API does not have')
})

test('every command calling an operation with a JSON request body takes --data', async () => {
  const ops = await apiOperations()
  const withBody = [...ops].filter(([, hasJson]) => hasJson).map(([o]) => o)
  assert.ok(withBody.length > 20, `parsed ${withBody.length} JSON-body operations`)
  assert.ok(ops.get('POST /api/v2/uploads/images') === false, 'uploads are multipart, not JSON')
  const missing = commands
    .filter((c) => (c.api ?? []).some((o) => withBody.includes(o)) && !c.options?.data)
    .map((c) => `${c.group} ${c.name}`)
  assert.deepEqual(missing, [], 'JSON-body commands without --data')
})

test('command names are unique within each group, aliases included', () => {
  const seen = new Set<string>()
  for (const c of commands) {
    for (const n of [c.name, ...(c.aliases ?? [])]) {
      const key = `${c.group} ${n}`
      assert.ok(!seen.has(key), `duplicate command ${key}`)
      seen.add(key)
    }
  }
})
