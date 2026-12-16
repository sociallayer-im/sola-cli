// Readable (non --json) output.
import type { Event, EventSummary, Group, Participant, User, UserRef } from './api/client.ts'
import { formatInZone } from './time.ts'

export function kv(rows: [string, string | number | boolean | null | undefined][]): string {
  const width = Math.max(...rows.map(([k]) => k.length))
  return rows.map(([k, v]) => `${`${k}:`.padEnd(width + 1)}  ${v ?? '-'}`).join('\n')
}

export function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)))
  const line = (cells: string[]) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i] ?? 0))).join('  ')
  return [line(headers), ...rows.map(line)].join('\n')
}

// The API document allows a null user reference.
export function userLabel(u: UserRef | User | null): string {
  if (!u) return '-'
  return u.handle ? `${u.display_name} (@${u.handle})` : u.display_name
}

export function groupView(g: Group): string {
  return kv([
    ['handle', g.handle],
    ['name', g.nickname],
    ['id', g.id],
    ['timezone', g.timezone],
    ['your role', g.role ?? 'none'],
  ])
}

function when(e: EventSummary): string {
  return `${formatInZone(e.start_time, e.timezone)} -> ${formatInZone(e.end_time, e.timezone)}`
}

export function eventView(e: Event | EventSummary): string {
  const rows: [string, string | number | null][] = [
    ['id', e.id],
    ['title', e.title],
    ['group', e.group.handle],
    ['when', when(e)],
    ['timezone', e.timezone],
    ['status', e.status],
    ['visibility', e.visibility],
    ['max participants', e.max_participant ?? 'unlimited'],
    ['requires approval', e.require_approval ? 'yes' : 'no'],
    ['owner', userLabel(e.owner)],
  ]
  if ('viewer' in e) {
    const v = e.viewer
    rows.push(
      ['registration', v.registration_open ? 'open' : 'closed'],
      ['you', v.registration_status ?? 'not registered'],
      ['you can', [v.can_edit && 'edit', v.can_check_in && 'check in'].filter(Boolean).join(', ') || '-'],
    )
  }
  const out = kv(rows)
  return e.content ? `${out}\n\n${e.content}` : out
}

export function eventsTable(events: EventSummary[]): string {
  if (events.length === 0) return 'No events.'
  return table(
    ['ID', 'START', 'STATUS', 'TITLE'],
    events.map((e) => [e.id, formatInZone(e.start_time, e.timezone), e.status, e.title]),
  )
}

// `withEmail`: the caller asked for emails (`--include-email true`), so the table gets an EMAIL column.
export function participantsTable(ps: Participant[], withEmail = false): string {
  if (ps.length === 0) return 'No participants.'
  const head = ['ID', 'USER ID', 'NAME', 'STATUS', 'CHECKED IN']
  return table(
    withEmail ? [...head, 'EMAIL'] : head,
    ps.map((p) => {
      const row = [p.id, p.user?.id ?? '-', userLabel(p.user), p.status, p.checked_in_at ? formatInZone(p.checked_in_at, null) : '-']
      return withEmail ? [...row, p.email ?? '-'] : row
    }),
  )
}

// Generic readable output for API answers without a dedicated view: lists as a table, objects as key/value rows.
type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

function isObject(v: unknown): v is Record<string, Json> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

// A one-word name for a nested object (a user, group, event, ...).
export function label(v: unknown): string {
  if (!isObject(v)) return v === null || v === undefined ? '-' : String(v)
  const name = v.display_name ?? v.nickname ?? v.title ?? v.name
  const handle = typeof v.handle === 'string' ? `@${v.handle}` : undefined
  if (typeof name === 'string' && name !== '') return handle && name !== v.handle ? `${name} (${handle})` : name
  if (handle) return handle
  if (typeof v.id === 'string' || typeof v.id === 'number') return String(v.id)
  return JSON.stringify(v)
}

const TIME_KEY = /(_time|_at|_date)$/

function cell(key: string, v: unknown, zone: unknown): string {
  if (v === null || v === undefined) return '-'
  if (typeof v === 'string') return TIME_KEY.test(key) && /^\d{4}-\d{2}-\d{2}T/.test(v) ? formatInZone(v, typeof zone === 'string' ? zone : null) : v
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) {
    if (v.every((x) => !isObject(x) && !Array.isArray(x))) return v.length ? v.join(', ') : '-'
    return v.length ? v.map(label).join(', ') : '-'
  }
  return label(v)
}

// Columns preferred in tables, in order; other scalar keys follow up to the limit.
const PREFERRED = ['id', 'handle', 'title', 'name', 'display_name', 'nickname', 'user', 'target', 'target_user', 'group', 'role', 'status', 'start_time', 'end_time', 'created_at']
const SKIP = new Set(['content', 'description', 'intro', 'bio', 'timezone', 'image_url', 'viewer'])

function columnsOf(items: Record<string, Json>[]): string[] {
  const keys = [...new Set(items.flatMap((i) => Object.keys(i)))]
  const preferred = PREFERRED.filter((k) => keys.includes(k))
  const rest = keys.filter((k) => !preferred.includes(k) && !SKIP.has(k) && items.every((i) => !Array.isArray(i[k]) || (i[k] as Json[]).length < 4))
  return [...preferred, ...rest].slice(0, 6)
}

export function autoTable(items: unknown[], columns?: string[], empty = 'None.'): string {
  if (items.length === 0) return empty
  if (!items.every(isObject)) return items.map((i) => cell('', i, null)).join('\n')
  const objects = items as Record<string, Json>[]
  const cols = columns ?? columnsOf(objects)
  return table(
    cols.map((c) => c.replaceAll('_', ' ').replaceAll('.', ' ').toUpperCase()),
    objects.map((o) => cols.map((c) => cell(c, dig(o, c), o.timezone))),
  )
}

function dig(o: Record<string, Json>, path: string): unknown {
  let v: unknown = o
  for (const p of path.split('.')) v = isObject(v) ? v[p] : undefined
  return v
}

// "More: --cursor X" style hint for paged lists.
export function more(data: unknown): string {
  if (!isObject(data)) return ''
  if (typeof data.next_cursor === 'string') return `\n\nMore: --cursor ${data.next_cursor}`
  if (typeof data.next_page === 'number') return `\n\nMore: --page ${data.next_page}`
  if (isObject(data.meta) && typeof data.meta.next_page === 'number') return `\n\nMore: --page ${data.meta.next_page}`
  return ''
}

export function autoObject(o: Record<string, Json>): string {
  const rows: [string, string][] = []
  const lists: string[] = []
  for (const [k, v] of Object.entries(o)) {
    if (Array.isArray(v) && v.some(isObject)) {
      lists.push(`${k}:\n${indent(autoTable(v))}`)
      continue
    }
    if (isObject(v) && !('id' in v) && !('handle' in v)) {
      rows.push([k, Object.entries(v).map(([kk, vv]) => `${kk}=${cell(kk, vv, o.timezone)}`).join(', ') || '-'])
      continue
    }
    rows.push([k.replaceAll('_', ' '), cell(k, v, o.timezone)])
  }
  return [rows.length ? kv(rows) : '', ...lists].filter(Boolean).join('\n\n')
}

function indent(text: string): string {
  return text.split('\n').map((l) => `  ${l}`).join('\n')
}

// Anything the API answers: `{data: [...]}` lists become a table (with a paging hint), objects key/value rows.
export function auto(data: unknown, columns?: string[]): string {
  if (Array.isArray(data)) return autoTable(data, columns)
  if (!isObject(data)) return cell('', data, null)
  const keys = Object.keys(data)
  if (Array.isArray(data.data) && keys.every((k) => ['data', 'next_cursor', 'next_page', 'total', 'meta'].includes(k))) {
    return autoTable(data.data, columns) + more(data)
  }
  return autoObject(data)
}
