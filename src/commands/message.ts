// Direct messages (solax docs/api.md "Direct messages"). Who may message you: `sola me update --dm-policy ... --dm-email ...`.
import type { Args, Command } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, label, more, table } from '../format.ts'
import { int, oneOf, op, s } from '../op.ts'
import { formatInZone } from '../time.ts'

const convArg = [{ name: 'id', describe: 'Conversation id' }]
const messageArg = [{ name: 'id', describe: 'Message id' }]

type Message = { id: string; body: string; mine: boolean; sender_id: string; created_at: string }
const messageRows = (ms: Message[]) =>
  ms.length === 0
    ? 'No messages.'
    : table(['ID', 'AT', 'FROM', 'MESSAGE'], ms.map((m) => [m.id, formatInZone(m.created_at, null), m.mine ? 'you' : m.sender_id, m.body]))

const conversations = op({
  group: 'conversation',
  name: 'list',
  describe: 'Your conversations, latest message first, 20 a page; one box at a time (default inbox).',
  method: 'get',
  path: '/api/v2/conversations',
  auth: true,
  query: [oneOf('box', ['inbox', 'requests'], 'Which box'), int('page', 'Page number, from 1')],
  readable: (d: { data: unknown[] }) =>
    autoTable(d.data, ['id', 'other_user', 'status', 'unread_count', 'muted', 'last_message_at'], 'No conversations.') + more(d),
})

const unread = op({
  group: 'conversation',
  name: 'unread',
  describe: 'Unread inbox messages and request conversations.',
  method: 'get',
  path: '/api/v2/conversations/unread-count',
  auth: true,
  readable: (d: { inbox: number; requests: number }) => `${d.inbox} unread in the inbox, ${d.requests} requests.`,
})

const start = op({
  group: 'conversation',
  name: 'start',
  describe: 'Message someone (starts the conversation, or continues the one you have).',
  method: 'post',
  path: '/api/v2/conversations',
  auth: true,
  body: [s('to', 'Recipient (user id or handle)', { required: true }), s('body', 'Plain text, 1-2000 characters', { required: true })],
  readable: (d: { conversation_id: string; message: Message }) => `Sent ${d.message.id} in conversation ${d.conversation_id}.`,
  examples: ['sola conversation start --to ada --body "Hi!"'],
})

const get = op({
  group: 'conversation',
  name: 'get',
  describe: 'One of your conversations, with whether you may send.',
  method: 'get',
  path: '/api/v2/conversations/{id}',
  positionals: convArg,
  auth: true,
})

const clear = op({
  group: 'conversation',
  name: 'delete',
  describe: 'Clear the conversation for you only (the other side keeps it; a new message brings it back).',
  method: 'delete',
  path: '/api/v2/conversations/{id}',
  positionals: convArg,
  auth: true,
  done: (a: Args) => `Cleared conversation ${a.positional.id}.`,
})

const messages = op({
  group: 'conversation',
  name: 'messages',
  describe: 'Messages, oldest first, 30 a page: the latest page, or the page --before a message, or the ones --after it.',
  method: 'get',
  path: '/api/v2/conversations/{id}/messages',
  positionals: convArg,
  auth: true,
  query: [s('before', 'The page before this message id'), s('after', 'The messages after this message id (polling)')],
  readable: (d: { data: Message[]; has_more: boolean }, a: Args) => {
    const first = d.data[0]
    const last = d.data.at(-1)
    let hint = ''
    if (d.has_more && a.string('after') !== undefined && last) hint = `\n\nMore: --after ${last.id}`
    else if (d.has_more && first) hint = `\n\nEarlier: --before ${first.id}`
    return messageRows(d.data) + hint
  },
})

const send = op({
  group: 'conversation',
  name: 'send',
  describe: 'Send a message in a conversation.',
  method: 'post',
  path: '/api/v2/conversations/{id}/messages',
  positionals: convArg,
  auth: true,
  body: [s('body', 'Plain text, 1-2000 characters', { required: true })],
  readable: (m: Message) => `Sent ${m.id}.`,
})

const read = op({
  group: 'conversation',
  name: 'read',
  describe: 'Mark the conversation read (the other side never sees it).',
  method: 'post',
  path: '/api/v2/conversations/{id}/read',
  positionals: convArg,
  auth: true,
  readable: () => 'Marked read.',
})

const accept = op({
  group: 'conversation',
  name: 'accept',
  describe: 'Move a request into your inbox.',
  method: 'post',
  path: '/api/v2/conversations/{id}/accept',
  positionals: convArg,
  auth: true,
  readable: () => 'Accepted.',
})

const mute = op({
  group: 'conversation',
  name: 'mute',
  describe: 'Mute: out of the unread count and the digest.',
  method: 'post',
  path: '/api/v2/conversations/{id}/mute',
  positionals: convArg,
  auth: true,
  readable: () => 'Muted.',
})

const unmute = op({
  group: 'conversation',
  name: 'unmute',
  describe: 'Unmute.',
  method: 'delete',
  path: '/api/v2/conversations/{id}/mute',
  positionals: convArg,
  auth: true,
  readable: () => 'Unmuted.',
})

const permission = op({
  group: 'conversation',
  name: 'permission',
  describe: 'May you message this person? (the standing rules, not the rate limits), and your conversation with them.',
  method: 'get',
  path: '/api/v2/users/{id}/dm-permission',
  positionals: [{ name: 'id', describe: 'User id or handle' }],
  auth: true,
  readable: (d: { can_send: boolean; reason: string | null; conversation_id: string | null }) =>
    `${d.can_send ? 'You may message them' : `You may not message them (${d.reason ?? 'refused'})`}${d.conversation_id ? `; conversation ${d.conversation_id}` : ''}.`,
})

const report = op({
  group: 'message',
  name: 'report',
  describe: "Report the other side's message in one of your conversations.",
  method: 'post',
  path: '/api/v2/messages/{id}/reports',
  positionals: messageArg,
  auth: true,
  body: [s('reason', 'Reason (default "direct message")')],
  readable: (r: { id: string; status: string }) => `Reported (report ${r.id}, ${r.status}).`,
})

const context = op({
  group: 'message',
  name: 'context',
  describe: 'A reported message, the 20 before it and both participants (platform admins).',
  method: 'get',
  path: '/api/v2/messages/{id}/context',
  positionals: messageArg,
  auth: true,
  readable: (d: { message: Message; earlier: Message[]; users: unknown[] }) =>
    `Between ${d.users.map(label).join(' and ')}\n\n${messageRows([...d.earlier, d.message])}\n\nReported: ${d.message.id}`,
})

export const conversationCommands: Command<Context>[] = [conversations, unread, start, get, clear, messages, send, read, accept, mute, unmute, permission]
export const messageCommands: Command<Context>[] = [report, context]
