// Ticketing commands: flags map onto the solax ticketing bodies (docs/api.md "Ticketing and group passes").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../../src/args.ts'
import { commands } from '../../src/cli.ts'
import { buildBody, collect, int, list, num, oneOf, s } from '../../src/op.ts'

function args(argv: string[]) {
  const p = parse(argv, commands)
  assert.equal(p.kind, 'run')
  if (p.kind !== 'run') throw new Error('unreachable')
  return p.args
}

test('ticket create sends prices as JSON and quantity none as unlimited', async () => {
  const a = args(['ticket', 'create', 'E', '--title', 'USDC', '--quantity', 'none', '--prices', '[{"rail":"crypto","amount":1000000}]'])
  const fields = [s('title', ''), int('quantity', '', { noneIsNull: true }), { key: 'prices', kind: 'json' as const, describe: '' }]
  assert.deepEqual(await buildBody(fields, a), { title: 'USDC', quantity: null, prices: [{ rail: 'crypto', amount: 1000000 }] })
})

test('coupon create takes percent off (B2) and limits to tickets', () => {
  const a = args(['coupon', 'create', 'E', '--code', 'SAVE20', '--percent-off', '20', '--tickets', 't1,t2'])
  assert.deepEqual(collect([s('code', ''), num('percent_off', ''), list('ticket_ids', '', { flag: 'tickets' })], a), {
    code: 'SAVE20',
    percent_off: 20,
    ticket_ids: ['t1', 't2'],
  })
})

test('pass track-access names grant or revoke; order buy is an alias of create', () => {
  const a = args(['pass', 'track-access', 'g', '--track', 'T', '--passes', 'o1', '--op', 'revoke'])
  const fields = [s('track_id', '', { flag: 'track' }), list('order_ids', '', { flag: 'passes' }), oneOf('op', ['grant', 'revoke'], '')]
  assert.deepEqual(collect(fields, a), { track_id: 'T', order_ids: ['o1'], op: 'revoke' })
  assert.throws(() => collect(fields, args(['pass', 'track-access', 'g', '--track', 'T', '--passes', 'o1', '--op', 'x'])), /must be one of/)
  assert.equal(args(['order', 'buy', 'E', 'T']).positional.id, 'E')
})

test('order refund-offline sends the note and needs a session', async () => {
  const a = args(['order', 'refund-offline', 'O1', '--note', 'sent back'])
  assert.equal(a.positional.id, 'O1')
  assert.deepEqual(await buildBody([s('note', '')], a), { note: 'sent back' })
  const cmd = commands.find((c) => c.group === 'order' && c.name === 'refund-offline')
  assert.deepEqual(cmd?.api, ['POST /api/v2/orders/{id}/offline-refund'])
})
