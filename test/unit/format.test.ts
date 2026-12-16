// Readable output of API answers without a dedicated view (src/format.ts `auto`).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { auto, label, more } from '../../src/format.ts'

test('label names nested objects', () => {
  assert.equal(label({ id: 'u1', handle: 'ada', display_name: 'Ada' }), 'Ada (@ada)')
  assert.equal(label({ id: 'g1', handle: 'meetup', nickname: 'meetup' }), 'meetup')
  assert.equal(label({ id: 'x1' }), 'x1')
  assert.equal(label(null), '-')
})

test('lists become a table with a paging hint', () => {
  const out = auto({
    data: [
      { id: 'f1', target: { id: 'u1', handle: 'ada', display_name: 'Ada' }, target_type: 'user', created_at: '2026-12-01T02:00:00Z' },
      { id: 'f2', target: { id: 'g1', handle: 'meetup', nickname: 'Meetup' }, target_type: 'group', created_at: '2026-12-02T02:00:00Z' },
    ],
    next_cursor: 'abc',
  })
  const lines = out.split('\n')
  assert.match(lines[0] ?? '', /^ID\s+TARGET\s+CREATED AT\s+TARGET TYPE$/)
  assert.match(lines[1] ?? '', /^f1\s+Ada \(@ada\)\s+2026-12-01 02:00 UTC\s+user$/)
  assert.match(out, /\n\nMore: --cursor abc$/)
  assert.equal(auto({ data: [] }), 'None.')
  assert.equal(more({ data: [], next_page: 3 }), '\n\nMore: --page 3')
  assert.equal(more({ data: [], next_cursor: null }), '')
})

test('objects become key/value rows; times in the object zone; nested lists as tables', () => {
  const out = auto({
    id: 't1',
    name: 'Crew',
    is_public: true,
    archived: false,
    description: null,
    tags: ['a', 'b'],
    start_time: '2026-12-20T02:00:00Z',
    timezone: 'Asia/Shanghai',
    counts: { events: 2, users: 0 },
    members: [{ id: 'u1', handle: 'ada', display_name: 'Ada' }],
  })
  assert.match(out, /^id:\s+t1$/m)
  assert.match(out, /^is public:\s+yes$/m)
  assert.match(out, /^description:\s+-$/m)
  assert.match(out, /^tags:\s+a, b$/m)
  assert.match(out, /^start time:\s+2026-12-20 10:00 Asia\/Shanghai$/m)
  assert.match(out, /^counts:\s+events=2, users=0$/m)
  assert.match(out, /members:\n {2}ID\s+HANDLE\s+DISPLAY NAME\n {2}u1\s+ada\s+Ada/)
})
