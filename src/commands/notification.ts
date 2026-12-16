// Notifications, event review and platform admins (solax docs/api.md "Notifications, event review and platform admins").
import type { Args, Command } from '../args.ts'
import type { EventSummary } from '../api/client.ts'
import type { Context } from '../context.ts'
import { autoTable, eventsTable, more } from '../format.ts'
import { bool, int, list, op, s } from '../op.ts'

const notifications = op({
  group: 'notification',
  name: 'list',
  describe: 'Your notifications, newest first.',
  method: 'get',
  path: '/api/v2/notifications',
  auth: true,
  query: [int('limit', 'Page size (default 20, at most 100)'), s('before', '`next_cursor` of the previous page', { flag: 'cursor' })],
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'action', 'title', 'initiator', 'read', 'created_at'], 'No notifications.') + more(d),
})

const summary = op({
  group: 'notification',
  name: 'summary',
  describe: 'Your unread count and open tasks.',
  method: 'get',
  path: '/api/v2/notifications/summary',
  auth: true,
  readable: (d: { unread: number; tasks: number }) => `${d.unread} unread, ${d.tasks} open tasks.`,
})

const tasks = op({
  group: 'notification',
  name: 'tasks',
  describe: 'Your to-do list, oldest first (Soda/Surf; computed from the current state).',
  method: 'get',
  path: '/api/v2/notifications/tasks',
  auth: true,
  query: [int('page', 'Page number, from 1'), int('limit', 'Page size (default 50, at most 100)')],
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'kind', 'title', 'target', 'created_at'], 'Nothing to do.') + more(d),
})

const markRead = op({
  group: 'notification',
  name: 'read',
  describe: 'Mark notifications read: --ids, or --all true for every one.',
  method: 'post',
  path: '/api/v2/notifications/mark-read',
  auth: true,
  body: [list('ids', 'Notification ids'), bool('all', 'true: every notification of yours')],
  examples: ['sola notification read --ids n1,n2', 'sola notification read --all true'],
  readable: () => 'Marked read.',
})

const markAllRead = op({
  group: 'notification',
  name: 'read-all',
  describe: 'Mark every notification of yours read.',
  method: 'post',
  path: '/api/v2/notifications/mark-all-read',
  auth: true,
  readable: () => 'Marked all read.',
})

const reviewReceipt = op({
  group: 'notification',
  name: 'review',
  describe: "A review receipt's detail (Soda/Surf; your own receipts only).",
  method: 'get',
  path: '/api/v2/notifications/{id}/review',
  positionals: [{ name: 'id', describe: 'Notification id of the receipt' }],
  auth: true,
})

const eventArg = [{ name: 'id', describe: 'Event id' }]

const reviewQueue = op({
  group: 'event-review',
  name: 'list',
  describe: 'Events waiting for your review (groups you own or manage), soonest first.',
  method: 'get',
  path: '/api/v2/event-reviews',
  auth: true,
  query: [s('group_id', 'Only this group (id)', { flag: 'group' })],
  readable: (d: { data: EventSummary[] }) => eventsTable(d.data),
})

const approveEvent = op({
  group: 'event-review',
  name: 'approve',
  describe: 'Publish an event waiting for review; the owner is told and mailed.',
  method: 'post',
  path: '/api/v2/events/{id}/approve',
  positionals: eventArg,
  auth: true,
  readable: (e: EventSummary) => `Published ${e.title} (${e.id}).`,
})

const rejectEvent = op({
  group: 'event-review',
  name: 'reject',
  describe: 'Turn down an event waiting for review: it is cancelled; --reason is told to the owner.',
  method: 'post',
  path: '/api/v2/events/{id}/reject',
  positionals: eventArg,
  auth: true,
  body: [s('reason', 'Told to the owner')],
  readable: (e: EventSummary) => `Rejected ${e.title} (${e.id}): ${e.status}.`,
})

const admins = op({
  group: 'platform-admin',
  name: 'list',
  describe: 'Every platform admin, oldest first (platform admins).',
  method: 'get',
  path: '/api/v2/platform-admins',
  auth: true,
  query: [int('limit', 'Page size (default 50, at most 100)'), int('offset', 'Skip this many')],
  readable: (d: { data: unknown[]; total: number }) =>
    `${autoTable(d.data, ['id', 'handle', 'display_name', 'active', 'created_at'], 'No platform admins.')}\n\n${d.total} in all.`,
})

const addAdmin = op({
  group: 'platform-admin',
  name: 'add',
  describe: 'Make an account a platform admin (platform admins; idempotent).',
  method: 'post',
  path: '/api/v2/platform-admins',
  auth: true,
  body: [s('user_id', 'User id or handle', { flag: 'user', required: true })],
  readable: (u: { handle: string | null; id: string }) => `${u.handle ? `@${u.handle}` : u.id} is a platform admin.`,
})

const removeAdmin = op({
  group: 'platform-admin',
  name: 'remove',
  describe: 'Take platform admin rights from an account (not yourself, not the last admin).',
  method: 'delete',
  path: '/api/v2/platform-admins/{id}',
  positionals: [{ name: 'id', describe: 'User id or handle' }],
  auth: true,
  done: (a: Args) => `${a.positional.id} is no platform admin.`,
})

export const notificationCommands: Command<Context>[] = [notifications, summary, tasks, markRead, markAllRead, reviewReceipt]
export const eventReviewCommands: Command<Context>[] = [reviewQueue, approveEvent, rejectEvent]
export const platformAdminCommands: Command<Context>[] = [admins, addAdmin, removeAdmin]
