// Reports and content reports (solax docs/api.md "Reports and content reports"). A direct message is reported with
// `sola message report`.
import type { Command } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, more } from '../format.ts'
import { int, oneOf, op, s } from '../op.ts'

const reportArg = [{ name: 'id', describe: 'Report id' }]

type Report = { id: string; status: string; target_type: string; target_id: string | null }

const create = op({
  group: 'report',
  name: 'create',
  describe: 'Report something (any signed-in user); the report is open until a platform admin resolves it.',
  method: 'post',
  path: '/api/v2/reports',
  auth: true,
  body: [
    s('target_type', 'What: User, Event, Group, Comment, ... (not Message: `sola message report`)', { required: true }),
    s('target_id', 'Its id'),
    s('reason', 'Why', { required: true }),
  ],
  readable: (r: Report) => `Reported ${[r.target_type, r.target_id].filter(Boolean).join(' ')} (report ${r.id}, ${r.status}).`,
  examples: ['sola report create --target-type User --target-id u1 --reason spam'],
})

const list = op({
  group: 'report',
  name: 'list',
  describe: 'Reports, newest first (platform admins).',
  method: 'get',
  path: '/api/v2/reports',
  auth: true,
  query: [oneOf('status', ['open', 'resolved', 'dismissed'], 'Only this status'), int('page', 'Page number, from 1'), int('limit', 'Page size')],
  readable: (d: { data: unknown[] }) =>
    autoTable(d.data, ['id', 'status', 'target_type', 'target_id', 'reason', 'created_at'], 'No reports.') + more(d),
})

const resolve = op({
  group: 'report',
  name: 'resolve',
  describe: 'Mark a report resolved or dismissed (platform admins; may be changed again).',
  method: 'post',
  path: '/api/v2/reports/{id}/resolve',
  positionals: reportArg,
  auth: true,
  body: [oneOf('status', ['resolved', 'dismissed'], 'Outcome', { required: true }), s('note', 'Note')],
  readable: (r: Report) => `Report ${r.id}: ${r.status}.`,
})

const contentCreate = op({
  group: 'content-report',
  name: 'create',
  describe: "Report an event (or topic) you can see (Soda/Surf); an event's owner is told at once.",
  method: 'post',
  path: '/api/v2/content-reports',
  auth: true,
  body: [
    oneOf('target_type', ['Event', 'Topic'], 'What', { required: true }),
    s('target_id', 'Its id', { required: true }),
    s('reason', 'Why (1-500 characters)', { required: true }),
  ],
  readable: (r: { id: string; status: string }) => `Reported (content report ${r.id}, ${r.status}).`,
  examples: ['sola content-report create --target-type Event --target-id e1 --reason "Fake event"'],
})

type ContentReport = { id: string; status: string; decision: string | null }

const contentList = op({
  group: 'content-report',
  name: 'admin-list',
  describe: 'Content reports by status, newest first, 20 a page (platform admins; Soda/Surf).',
  method: 'get',
  path: '/api/v2/admin/content-reports',
  auth: true,
  query: [oneOf('status', ['pending', 'reviewed'], 'Which (default pending)'), int('page', 'Page number, from 1')],
  readable: (d: { data: unknown[] }) =>
    autoTable(d.data, ['id', 'status', 'target_type', 'title', 'reason', 'decision', 'created_at'], 'No content reports.') + more(d),
})

const contentReview = op({
  group: 'content-report',
  name: 'review',
  describe: "Review a pending content report once: dismiss it, or hide the content (the owner is told, with --note).",
  method: 'post',
  path: '/api/v2/admin/content-reports/{id}/review',
  positionals: reportArg,
  auth: true,
  body: [oneOf('decision', ['dismiss', 'hide'], 'What to do', { required: true }), s('note', 'Note (1-1000 characters)', { required: true })],
  readable: (r: ContentReport) => `Content report ${r.id}: ${r.status}${r.decision ? ` (${r.decision})` : ''}.`,
})

const contentRestore = op({
  group: 'content-report',
  name: 'restore',
  describe: 'Restore what a hide took down, once (platform admins).',
  method: 'post',
  path: '/api/v2/admin/content-reports/{id}/restore',
  positionals: reportArg,
  auth: true,
  body: [s('note', 'Note (1-1000 characters)', { required: true })],
  readable: (r: ContentReport) => `Restored the content of report ${r.id}.`,
})

export const reportCommands: Command<Context>[] = [create, list, resolve]
export const contentReportCommands: Command<Context>[] = [contentCreate, contentList, contentReview, contentRestore]
