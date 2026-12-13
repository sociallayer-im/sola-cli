import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertTimeZone, formatInZone, isLocalTime, toUtc } from '../../src/time.ts'

test('ISO times with an offset are normalized to UTC', () => {
  assert.equal(toUtc('2026-12-20T10:00:00+08:00', undefined, 'start'), '2026-12-20T02:00:00Z')
  assert.equal(toUtc('2026-12-20T10:00+08:00', undefined, 'start'), '2026-12-20T02:00:00Z')
  assert.equal(toUtc('2026-12-20T10:00:00Z', undefined, 'start'), '2026-12-20T10:00:00Z')
  assert.equal(toUtc('2026-12-20t10:00:00z', undefined, 'start'), '2026-12-20T10:00:00Z')
  assert.equal(toUtc('2026-12-20T01:00:00-05:30', undefined, 'start'), '2026-12-20T06:30:00Z')
  assert.equal(toUtc('2026-12-31T23:30:00-01:00', undefined, 'start'), '2027-01-01T00:30:00Z')
  // fractions kept to the millisecond, so .125 and .950 stay distinct
  assert.equal(toUtc('2026-12-20T10:00:00.125Z', undefined, 'start'), '2026-12-20T10:00:00.125Z')
  assert.equal(toUtc('2026-12-20T10:00:00.950Z', undefined, 'start'), '2026-12-20T10:00:00.950Z')
  assert.equal(toUtc('2026-12-20T10:00:00.1259Z', undefined, 'start'), '2026-12-20T10:00:00.125Z')
})

test('an explicit offset wins over --timezone', () => {
  assert.equal(toUtc('2026-12-20T10:00:00+08:00', 'America/New_York', 'start'), '2026-12-20T02:00:00Z')
})

test('local times are read in the given zone', () => {
  assert.equal(toUtc('2026-12-20 10:00', 'Asia/Shanghai', 'start'), '2026-12-20T02:00:00Z')
  assert.equal(toUtc('2026-12-20T10:00', 'Asia/Shanghai', 'start'), '2026-12-20T02:00:00Z')
  assert.equal(toUtc('2026-12-20 10:00:30', 'UTC', 'start'), '2026-12-20T10:00:30Z')
  assert.equal(toUtc('2026-07-01 12:00', 'Europe/London', 'start'), '2026-07-01T11:00:00Z')
  assert.equal(toUtc('2026-01-01 12:00', 'Europe/London', 'start'), '2026-01-01T12:00:00Z')
  assert.equal(toUtc('2026-06-01 09:15', 'Asia/Kolkata', 'start'), '2026-06-01T03:45:00Z')
  assert.equal(toUtc('2026-01-01 00:00', 'Pacific/Kiritimati', 'start'), '2025-12-31T10:00:00Z')
})

test('DST: skipped wall times are refused, repeated ones resolve to the earlier instant', () => {
  // America/New_York 2026: clocks jump 02:00 -> 03:00 on Mar 8 and fall back 02:00 -> 01:00 on Nov 1.
  assert.throws(() => toUtc('2026-03-08 02:30', 'America/New_York', 'start'), /does not exist in America\/New_York/)
  assert.equal(toUtc('2026-03-08 03:30', 'America/New_York', 'start'), '2026-03-08T07:30:00Z')
  assert.equal(toUtc('2026-11-01 01:30', 'America/New_York', 'start'), '2026-11-01T05:30:00Z')
  assert.equal(toUtc('2026-11-01 02:30', 'America/New_York', 'start'), '2026-11-01T07:30:00Z')
})

test('bad input is a usage error naming the flag', () => {
  assert.throws(() => toUtc('2026-12-20 10:00', undefined, 'start'), /--start "2026-12-20 10:00" has no offset; pass --timezone/)
  assert.throws(() => toUtc('2026-02-30 10:00', 'UTC', 'end'), /--end: "2026-02-30 10:00" is not a valid date/)
  assert.throws(() => toUtc('2026-02-30T10:00:00Z', undefined, 'start'), /not a valid date/)
  assert.throws(() => toUtc('2026-12-20 24:00', 'UTC', 'start'), /not a valid date/)
  assert.throws(() => toUtc('tomorrow', 'UTC', 'start'), /--start must be an ISO time with offset/)
  assert.throws(() => toUtc('2026-12-20', 'UTC', 'start'), /--start must be an ISO time/)
  assert.throws(() => toUtc('2026-12-20T10:00:00+25:00', undefined, 'start'), /invalid offset/)
  assert.throws(() => toUtc('2026-12-20T10:00:00+08:75', undefined, 'start'), /invalid offset/)
  assert.throws(() => toUtc('2026-12-20 10:00', 'Mars/Olympus', 'start'), /Unknown time zone "Mars\/Olympus"/)
})

test('isLocalTime and assertTimeZone', () => {
  assert.equal(isLocalTime('2026-12-20 10:00'), true)
  assert.equal(isLocalTime('2026-12-20T10:00:00Z'), false)
  assert.equal(assertTimeZone('Asia/Shanghai'), 'Asia/Shanghai')
  assert.throws(() => assertTimeZone('nope'), /Unknown time zone/)
})

test('formatInZone shows wall time in the event zone, UTC otherwise', () => {
  assert.equal(formatInZone('2026-12-20T02:00:00Z', 'Asia/Shanghai'), '2026-12-20 10:00 Asia/Shanghai')
  assert.equal(formatInZone('2026-12-20T02:00:00Z', null), '2026-12-20 02:00 UTC')
  assert.equal(formatInZone('2026-12-20T02:00:00Z', 'Not/AZone'), '2026-12-20 02:00 UTC')
  assert.equal(formatInZone('garbage', 'UTC'), 'garbage')
})
