import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse, positiveInt, UsageError } from '../../src/args.ts'
import { commands } from '../../src/cli.ts'

function run(argv: string[]) {
  const p = parse(argv, commands)
  assert.equal(p.kind, 'run')
  if (p.kind !== 'run') throw new Error('unreachable')
  return p
}

function usage(argv: string[], pattern: RegExp) {
  assert.throws(() => parse(argv, commands), (err: unknown) => err instanceof UsageError && pattern.test(err.message))
}

test('auth signin takes --email, --send-only and --code', () => {
  const p = run(['auth', 'signin', '--email', 'a@example.com', '--send-only'])
  assert.equal(p.command.name, 'signin')
  assert.equal(p.args.need('email'), 'a@example.com')
  assert.equal(p.args.flag('send-only'), true)
  assert.equal(p.args.string('code'), undefined)
  assert.equal(run(['auth', 'signin', '--email=a@example.com', '--code', '123456']).args.string('code'), '123456')
})

test('required flags are enforced', () => {
  usage(['auth', 'signin'], /Missing required flag --email/)
  usage(['event', 'create', '--group', 'g', '--title', 't', '--start', 'x'], /Missing required flag --end/)
  usage(['event', 'checkin', 'ev1'], /Missing required flag --user/)
})

test('positionals are named and counted', () => {
  assert.equal(run(['group', 'get', 'my-group']).args.positional.handle, 'my-group')
  assert.equal(run(['event', 'get', 'abc']).args.positional.id, 'abc')
  usage(['group', 'get'], /takes HANDLE, got 0/)
  usage(['event', 'get', 'a', 'b'], /takes ID, got 2/)
  usage(['auth', 'whoami', 'extra'], /takes no arguments, got 1/)
  usage(['group', 'get', ''], /HANDLE must not be empty/)
})

test('global flags work on every command, before or after positionals', () => {
  const p = run(['group', 'events', '--json', 'my-group', '--api', 'http://x/api/v2', '--profile', 'bob'])
  assert.deepEqual(p.globals, { json: true, api: 'http://x/api/v2', profile: 'bob' })
  assert.deepEqual(run(['auth', 'whoami']).globals, { json: false, api: undefined, profile: undefined })
})

test('aliases: event register and event check-in', () => {
  assert.equal(run(['event', 'register', 'e1']).command.name, 'join')
  assert.equal(run(['event', 'check-in', 'e1', '--user', 'u1']).command.name, 'checkin')
})

test('unknown commands and flags are usage errors', () => {
  usage(['nope'], /Unknown command "nope"/)
  usage(['event', 'nope'], /Unknown command "event nope"/)
  usage(['event', 'get', 'e1', '--bogus'], /Unknown option '--bogus'/)
  usage(['group', 'create', '--handle'], /argument missing/)
  usage(['group', 'create', '--handle', ''], /--handle must not be empty/)
  usage([], /Usage: sola <group> <command>/)
  usage(['group'], /Usage: sola group <command>/)
})

test('--help at every level', () => {
  for (const argv of [['--help'], ['help'], ['event', '--help'], ['event', 'create', '--help'], ['event', 'create', '-h'], ['group', 'get', '--help']]) {
    const p = parse(argv, commands)
    assert.equal(p.kind, 'help', argv.join(' '))
  }
  const p = parse(['event', 'create', '--help'], commands)
  assert.ok(p.kind === 'help' && p.text.startsWith('Usage: sola event create --group HANDLE --title TITLE --start TIME --end TIME'))
})

test('positiveInt', () => {
  assert.equal(positiveInt(undefined, 'max'), undefined)
  assert.equal(positiveInt('20', 'max'), 20)
  for (const bad of ['0', '-1', '1.5', 'ten', '', '1e3', '99999999999999999999']) {
    assert.throws(() => positiveInt(bad, 'max'), /--max must be a positive integer/, bad)
  }
})

test('generic commands: positionals, value flags and required-or---data flags', () => {
  const p = run(['member', 'update', 'my-group', 'm1', '--role', 'manager'])
  assert.deepEqual(p.args.positional, { handle: 'my-group', id: 'm1' })
  assert.equal(p.args.string('role'), 'manager')
  usage(['member', 'update', 'my-group'], /takes HANDLE ID, got 1/)
  usage(['handle', 'check'], /takes NAME, got 0/)
  // required body flags may come from --data instead, so the parser lets them through
  assert.equal(run(['team', 'create', 'my-group', '--data', '{"name":"Crew"}']).args.string('name'), undefined)
  // required query flags are enforced by the parser
  usage(['user', 'by-email'], /Missing required flag --email/)
  usage(['group', 'update', 'g', '--map-enabled'], /argument missing/)
})

test('aliases of generic commands', () => {
  assert.equal(run(['member', 'leave', 'g', 'm1']).command.name, 'remove')
  assert.equal(run(['follow', 'unfollow', 'f1']).command.name, 'remove')
  assert.equal(run(['invite', 'revoke', 'i1']).command.name, 'cancel')
})

test('help shows value placeholders and the --data option', () => {
  const p = parse(['team', 'create', '--help'], commands)
  assert.ok(p.kind === 'help')
  assert.ok(p.kind === 'help' && p.text.startsWith('Usage: sola team create HANDLE --name TEXT [--description TEXT]'), p.kind === 'help' ? p.text : '')
  assert.match(p.text, /--is-public true\|false/)
  assert.match(p.text, /--data JSON\|@FILE\s+Request body as a JSON object/)
})
