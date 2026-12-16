// Community content commands (discussion, polls, forms): the hand-written flag shorthands.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UsageError } from '../../src/args.ts'
import { checkVote, idsOrNone, pollOptions, pollView } from '../../src/commands/poll.ts'
import { formAnswers, formFields } from '../../src/commands/form.ts'

const usage = (pattern: RegExp) => (e: unknown) => e instanceof UsageError && pattern.test(e.message)

test('poll options: comma titles, JSON titles (commas allowed), JSON {id, title} to keep options', async () => {
  assert.deepEqual(pollOptions('Cafe, Library,,Park', 'options'), [{ title: 'Cafe' }, { title: 'Library' }, { title: 'Park' }])
  assert.deepEqual(pollOptions('["AI, ML","Web"]', 'options'), [{ title: 'AI, ML' }, { title: 'Web' }])
  assert.deepEqual(pollOptions('[{"id":"o1","title":"Kept"},{"title":"New"},"Bare"]', 'options'), [{ id: 'o1', title: 'Kept' }, { title: 'New' }, { title: 'Bare' }])
  const file = join(await mkdtemp(join(tmpdir(), 'sola-cli-test-')), 'opts.json')
  await writeFile(file, '["A","B"]')
  assert.deepEqual(pollOptions(`@${file}`, 'options'), [{ title: 'A' }, { title: 'B' }])
  assert.throws(() => pollOptions('{"title":"A"}', 'options'), usage(/--options must be a JSON array/))
  assert.throws(() => pollOptions('[{"name":"A"}]', 'options'), usage(/each option must be a title/))
  assert.throws(() => pollOptions('[{"id":1,"title":"A"}]', 'options'), usage(/option id must be a string/))
  assert.throws(() => pollOptions('[oops', 'options'), usage(/--options must be JSON/))
})

test('poll eligibility: ids, or none for the poll group again', () => {
  assert.deepEqual(idsOrNone('g1, g2'), ['g1', 'g2'])
  assert.deepEqual(idsOrNone('none'), [])
})

test('poll vote: exactly one of option id, option ids and value (flags or --data)', () => {
  assert.doesNotThrow(() => checkVote({ option_id: 'o1' }))
  assert.doesNotThrow(() => checkVote({ option_ids: ['o1', 'o2'] }))
  assert.doesNotThrow(() => checkVote({ value: 0 }))
  assert.throws(() => checkVote({}), usage(/exactly one of --option/))
  assert.throws(() => checkVote({ option_id: 'o1', value: 3 }), usage(/exactly one/))
})

test('poll view marks your choices and hides counts the API withholds', () => {
  const base = { id: 'p1', title: 'Venue', closed: false, min_value: null, max_value: null }
  const choice = { ...base, poll_type: 'single', votes_count: null, my_vote: { option_ids: ['o2'], value: null }, options: [{ id: 'o1', title: 'Cafe', votes_count: null }, { id: 'o2', title: 'Park', votes_count: null }] }
  assert.equal(pollView(choice), 'Venue (p1): single, open, hidden voters\n    o1  Cafe  -\n  * o2  Park  -')
  const number = { ...base, poll_type: 'number', closed: true, votes_count: 3, min_value: 1, max_value: 5, my_vote: { option_ids: [], value: 4 }, options: [] }
  assert.equal(pollView(number), 'Venue (p1): number, closed, 3 voters\n  range 1..5, your vote 4')
})

test('form fields: the whole list as JSON; a bare string is a text question', () => {
  assert.deepEqual(formFields('["Name", {"id":"f2","label":"Size","field_type":"select","options":["S","M"],"required":true}]', 'fields'), [
    { label: 'Name' },
    { id: 'f2', label: 'Size', field_type: 'select', options: ['S', 'M'], required: true },
  ])
  assert.throws(() => formFields('{"label":"x"}', 'fields'), usage(/--fields must be a JSON array/))
  assert.throws(() => formFields('["ok", {"field_type":"text"}]', 'fields'), usage(/question 2 needs a non-empty "label"/))
  assert.throws(() => formFields('["  "]', 'fields'), usage(/question 1/))
})

test('form answers: an object by field id or the API list; choices join with |, numbers become text', () => {
  assert.deepEqual(formAnswers('{"f1":"Ada","f2":["AI","Web"],"f3":7,"f4":null}', 'answers'), [
    { field_id: 'f1', value: 'Ada' },
    { field_id: 'f2', value: 'AI|Web' },
    { field_id: 'f3', value: '7' },
    { field_id: 'f4', value: null },
  ])
  assert.deepEqual(formAnswers('[{"field_id":"f1","value":"x"},{"field_id":"f2"},{"field_id":"f3","value":["a","b"]}]', 'answers'), [
    { field_id: 'f1', value: 'x' },
    { field_id: 'f2', value: null },
    { field_id: 'f3', value: 'a|b' },
  ])
  assert.throws(() => formAnswers('"x"', 'answers'), usage(/--answers must be a JSON object/))
  assert.throws(() => formAnswers('[{"value":"x"}]', 'answers'), usage(/answer 1 needs a "field_id"/))
  assert.throws(() => formAnswers('{"f1":["a|b"]}', 'answers'), usage(/a choice of "f1" contains "\|"/))
  assert.throws(() => formAnswers('{"f1":{"x":1}}', 'answers'), usage(/answer to "f1" must be text/))
})
