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

export function userLabel(u: UserRef | User): string {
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

export function participantsTable(ps: Participant[]): string {
  if (ps.length === 0) return 'No participants.'
  return table(
    ['USER ID', 'NAME', 'STATUS', 'CHECKED IN'],
    ps.map((p) => [p.user.id, userLabel(p.user), p.status, p.checked_in_at ? formatInZone(p.checked_in_at, null) : '-']),
  )
}
