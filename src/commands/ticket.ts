// Ticketing and group passes (solax docs/api.md "Ticketing and group passes"): ticket types and prices, orders and
// payment, refunds and exit requests, coupons, waitlists, group passes, refund fee rules.
// Money is an integer in the rail's minor unit: US cents (card), fen (WeChat), the token's smallest unit (USDC: 6 decimals).
import type { Args, Command } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable } from '../format.ts'
import { bool, type Field, int, json, list, num, oneOf, op, s } from '../op.ts'
import { answersField } from './form.ts'

const handleArg = { name: 'handle', describe: 'Group handle (or id)' }

const ticketFields: Field[] = [
  s('content', 'Description'),
  int('quantity', 'Stock left (none: unlimited)', { noneIsNull: true }),
  oneOf('status', ['normal', 'nosale', 'hidden', 'inactive'], 'Sale status'),
  oneOf('ticket_type', ['event', 'group', 'membership_card'], 'Kind (tickets on the group pass event are passes)', { flag: 'type' }),
  bool('need_approval', 'Buyers wait for approval before paying', { flag: 'approval' }),
  list('check_group_ids', 'Only members of any of these groups (ids)', { flag: 'groups' }),
  s('sales_end_at', 'No orders after this time (RFC 3339)', { flag: 'sales-end' }),
  s('start_date', 'Pass: first date covered (YYYY-MM-DD)'),
  s('end_date', 'Pass: last date covered (YYYY-MM-DD)'),
  list('days_allowed', 'Pass: single dates covered (YYYY-MM-DD,...)', { flag: 'days' }),
  list('tracks_allowed', 'Pass: event tags or track ids it covers', { flag: 'tracks' }),
  list('private_track_ids', 'Pass: private tracks it grants (group managers)', { flag: 'private-tracks' }),
  int('membership_duration_days', 'Membership card: days of membership', { flag: 'membership-days' }),
  json('prices', 'Prices: [{rail: card|wechat|crypto, amount, stripe_setting_id | chain, token, receiver_address}]'),
]

function tickets(d: { data: { id: string; title: string; quantity: number | null; status: string; prices: { rail: string; amount: number }[] }[] }): string {
  const rows = d.data.map((t) => ({
    id: t.id,
    title: t.title,
    quantity: t.quantity ?? 'unlimited',
    status: t.status,
    prices: t.prices.length === 0 ? 'free' : t.prices.map((p) => `${p.rail} ${p.amount}`).join(', '),
  }))
  return autoTable(rows, ['id', 'title', 'quantity', 'status', 'prices'], 'No tickets.')
}

function orders(d: { data: unknown[] }): string {
  return autoTable(d.data, ['id', 'status', 'amount', 'currency', 'payment_provider', 'created_at'], 'No orders.')
}

const ticketList = op({
  group: 'ticket',
  name: 'list',
  describe: "An event's ticket types (on sale or listed; ticket managers see all).",
  method: 'get',
  path: '/api/v2/events/{id}/tickets',
  positionals: [{ name: 'id', describe: 'Event id' }],
  readable: tickets,
})

const ticketCreate = op({
  group: 'ticket',
  name: 'create',
  describe: 'Create a ticket type with its prices (event owner, hosts, co-hosts, group managers).',
  method: 'post',
  path: '/api/v2/events/{id}/tickets',
  positionals: [{ name: 'id', describe: 'Event id' }],
  auth: true,
  body: [s('title', 'Title', { required: true }), ...ticketFields],
  readable: (t: { id: string; title: string }) => `Created ticket ${t.title} (${t.id}).`,
  examples: [
    'sola ticket create EVENT --title Free --quantity 50',
    `sola ticket create EVENT --title USDC --prices '[{"rail":"crypto","amount":1000000,"receiver_address":"0x..."}]'`,
  ],
})

const ticketUpdate = op({
  group: 'ticket',
  name: 'update',
  describe: 'Change a ticket type; --prices replaces the list (keep a price by its id). --total-quantity counts sold units.',
  method: 'patch',
  path: '/api/v2/events/{id}/tickets/{ticket_id}',
  positionals: [{ name: 'id', describe: 'Event id' }, { name: 'ticket_id', describe: 'Ticket id' }],
  auth: true,
  body: [s('title', 'Title'), int('total_quantity', 'Stock as a total including sold units'), ...ticketFields],
})

const ticketDelete = op({
  group: 'ticket',
  name: 'delete',
  aliases: ['remove'],
  describe: 'Remove a ticket type: retired (inactive) when it has orders or a waitlist, else deleted.',
  method: 'delete',
  path: '/api/v2/events/{id}/tickets/{ticket_id}',
  positionals: [{ name: 'id', describe: 'Event id' }, { name: 'ticket_id', describe: 'Ticket id' }],
  auth: true,
  done: (a: Args) => `Deleted ticket ${a.positional.ticket_id}.`,
})

const groupTickets = op({
  group: 'ticket',
  name: 'group-types',
  describe: "A group's pass and membership-card tickets.",
  method: 'get',
  path: '/api/v2/groups/{handle}/tickets',
  positionals: [handleArg],
  readable: tickets,
})

const quote = op({
  group: 'ticket',
  name: 'quote',
  describe: 'Price preview of a price with a coupon code.',
  method: 'get',
  path: '/api/v2/ticket-prices/{id}/quote',
  positionals: [{ name: 'id', describe: 'Price id' }],
  query: [s('coupon', 'Coupon code'), s('chain', 'Crypto chain')],
})

// Orders
const orderCreate = op({
  group: 'order',
  name: 'create',
  aliases: ['buy'],
  describe: 'Order a ticket: free ones succeed at once, paid ones hold a unit for 35 minutes.',
  method: 'post',
  path: '/api/v2/events/{id}/tickets/{ticket_id}/orders',
  positionals: [{ name: 'id', describe: 'Event id' }, { name: 'ticket_id', describe: 'Ticket id' }],
  auth: true,
  body: [
    s('price_id', 'Price to pay (when the ticket has several)', { flag: 'price' }),
    s('coupon', 'Coupon code'),
    s('chain', 'Crypto chain'),
    answersField("Event tickets: answers to the event's application form"),
  ],
  readable: (o: { id: string; status: string; amount: number }) => `Order ${o.id}: ${o.status}, amount ${o.amount}.`,
})

const orderGet = op({ group: 'order', name: 'get', describe: 'Show an order with refunds, history and cancellation terms.', method: 'get', path: '/api/v2/orders/{id}', positionals: [{ name: 'id', describe: 'Order id' }], auth: true })

const orderCancel = op({ group: 'order', name: 'cancel', describe: 'Abandon your unpaid order (stock and coupon come back).', method: 'post', path: '/api/v2/orders/{id}/cancel', positionals: [{ name: 'id', describe: 'Order id' }], auth: true })

const orderPay = op({
  group: 'order',
  name: 'pay',
  describe: 'Start paying your order: prints the checkout URL / WeChat or PayHub data.',
  method: 'post',
  path: '/api/v2/orders/{id}/payment',
  positionals: [{ name: 'id', describe: 'Order id' }],
  auth: true,
  body: [oneOf('mode', ['jsapi', 'cashier', 'checkout'], 'Payment mode'), s('openid', 'WeChat JSAPI: your openid'), s('return_url', 'Where the provider sends you back')],
})

const orderReport = op({
  group: 'order',
  name: 'report-tx',
  describe: 'Report the crypto transaction you broadcast (keeps the hold while it is mined).',
  method: 'post',
  path: '/api/v2/orders/{id}/transaction',
  positionals: [{ name: 'id', describe: 'Order id' }],
  auth: true,
  body: [s('txhash', 'Transaction hash (0x + 64 hex)', { required: true })],
})

const orderVerify = op({
  group: 'order',
  name: 'verify',
  describe: 'Confirm payment: a crypto transaction is verified on chain; card and WeChat are asked of the provider.',
  method: 'post',
  path: '/api/v2/orders/{id}/verify',
  positionals: [{ name: 'id', describe: 'Order id' }],
  auth: true,
  body: [s('txhash', 'Crypto transaction hash')],
})

const eventOrders = op({
  group: 'order',
  name: 'list',
  describe: "An event's orders (event owner and group managers).",
  method: 'get',
  path: '/api/v2/events/{id}/orders',
  positionals: [{ name: 'id', describe: 'Event id' }],
  query: [s('status', 'Only this status')],
  auth: true,
  readable: orders,
})

const eventMine = op({ group: 'order', name: 'mine', describe: 'Your orders on an event.', method: 'get', path: '/api/v2/events/{id}/orders/mine', positionals: [{ name: 'id', describe: 'Event id' }], auth: true, readable: orders })

const summary = op({
  group: 'order',
  name: 'summary',
  describe: "An event's revenue by rail and currency (WeChat: withdrawable after 4%).",
  method: 'get',
  path: '/api/v2/events/{id}/orders/summary',
  positionals: [{ name: 'id', describe: 'Event id' }],
  auth: true,
})

const myOrders = op({ group: 'order', name: 'all-mine', describe: 'All your orders, newest first.', method: 'get', path: '/api/v2/me/orders', auth: true, readable: orders })

const restricted = op({
  group: 'order',
  name: 'restricted',
  describe: 'Your paid orders on private-track events you can no longer see.',
  method: 'get',
  path: '/api/v2/me/orders/restricted',
  auth: true,
  readable: orders,
})

// Refunds
const refund = op({
  group: 'order',
  name: 'refund',
  describe: 'Refund a card or WeChat order (event owner, group managers); default amount: what is left.',
  method: 'post',
  path: '/api/v2/orders/{id}/refunds',
  positionals: [{ name: 'id', describe: 'Order id' }],
  auth: true,
  body: [int('amount', 'Part of the order to refund'), s('reason', 'Reason')],
})

const refundOffline = op({
  group: 'order',
  name: 'refund-offline',
  describe: 'Mark a paid crypto order refunded outside the system (event owner, group managers); no provider call.',
  method: 'post',
  path: '/api/v2/orders/{id}/offline-refund',
  positionals: [{ name: 'id', describe: 'Order id' }],
  auth: true,
  body: [s('note', 'How it was refunded (e.g. the refund transaction hash)')],
  readable: (o: { id: string; status: string }) => `Order ${o.id}: ${o.status}.`,
  examples: ['sola order refund-offline ORDER --note "sent back in 0xabc..."'],
})

const selfCancel = op({ group: 'order', name: 'self-cancel', describe: 'Cancel your own ticket before the deadline (paid ones are refunded).', method: 'post', path: '/api/v2/orders/{id}/self-cancel', positionals: [{ name: 'id', describe: 'Order id' }], auth: true })

const requests = op({ group: 'order', name: 'refund-requests', describe: "An order's exit-and-refund requests.", method: 'get', path: '/api/v2/orders/{id}/refund-requests', positionals: [{ name: 'id', describe: 'Order id' }], auth: true })

const requestRefund = op({
  group: 'order',
  name: 'request-refund',
  describe: 'Ask to leave the event and be refunded (before it starts).',
  method: 'post',
  path: '/api/v2/orders/{id}/refund-requests',
  positionals: [{ name: 'id', describe: 'Order id' }],
  auth: true,
  body: [s('reason', 'Reason')],
})

const rejectRequest = op({
  group: 'order',
  name: 'reject-request',
  describe: 'Reject an exit-and-refund request, with a reason.',
  method: 'post',
  path: '/api/v2/refund-requests/{id}/reject',
  positionals: [{ name: 'id', describe: 'Request id' }],
  auth: true,
  body: [s('reason', 'Reason', { required: true })],
})

const approveRequest = op({ group: 'order', name: 'approve-request', describe: 'Approve an exit-and-refund request: the rest of the order is refunded.', method: 'post', path: '/api/v2/refund-requests/{id}/approve', positionals: [{ name: 'id', describe: 'Request id' }], auth: true })

// Coupons
const couponFields: Field[] = [
  s('label', 'Label'),
  num('percent_off', 'Share taken off, 0-100'),
  int('amount_off', 'Amount taken off (minor units; x10000 on crypto)'),
  s('expires_at', 'Expiry (RFC 3339)', { flag: 'expires' }),
  int('max_uses', 'Uses (none: unlimited)', { noneIsNull: true }),
  list('ticket_ids', 'Only these tickets', { flag: 'tickets' }),
]

const couponList = op({
  group: 'coupon',
  name: 'list',
  describe: "An event's coupons (ticket managers).",
  method: 'get',
  path: '/api/v2/events/{id}/coupons',
  positionals: [{ name: 'id', describe: 'Event id' }],
  auth: true,
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'code', 'percent_off', 'amount_off', 'used_count', 'max_uses'], 'No coupons.'),
})

const couponCreate = op({
  group: 'coupon',
  name: 'create',
  describe: 'Create a coupon (code generated when left out).',
  method: 'post',
  path: '/api/v2/events/{id}/coupons',
  positionals: [{ name: 'id', describe: 'Event id' }],
  auth: true,
  body: [s('code', 'Code'), ...couponFields],
  examples: ['sola coupon create EVENT --code SAVE20 --percent-off 20 --max-uses 1'],
})

const couponGet = op({ group: 'coupon', name: 'get', describe: 'A coupon and the orders that used it.', method: 'get', path: '/api/v2/coupons/{id}', positionals: [{ name: 'id', describe: 'Coupon id' }], auth: true })

const couponUpdate = op({
  group: 'coupon',
  name: 'update',
  describe: 'Change a coupon.',
  method: 'patch',
  path: '/api/v2/coupons/{id}',
  positionals: [{ name: 'id', describe: 'Coupon id' }],
  auth: true,
  body: [s('code', 'Code'), ...couponFields],
})

const couponDelete = op({
  group: 'coupon',
  name: 'delete',
  describe: 'Remove a coupon (kept for its orders).',
  method: 'delete',
  path: '/api/v2/coupons/{id}',
  positionals: [{ name: 'id', describe: 'Coupon id' }],
  auth: true,
  done: (a: Args) => `Removed coupon ${a.positional.id}.`,
})

const couponLookup = op({
  group: 'coupon',
  name: 'lookup',
  describe: 'Find a coupon of an event by code.',
  method: 'get',
  path: '/api/v2/events/{id}/coupons/lookup',
  positionals: [{ name: 'id', describe: 'Event id' }],
  query: [s('code', 'Code', { required: true })],
})

// Waitlists
const waitlistJoin = op({
  group: 'waitlist',
  name: 'join',
  describe: "Join a sold-out ticket's waitlist.",
  method: 'post',
  path: '/api/v2/events/{id}/tickets/{ticket_id}/waitlist',
  positionals: [{ name: 'id', describe: 'Event id' }, { name: 'ticket_id', describe: 'Ticket id' }],
  auth: true,
})

const waitlistLeave = op({
  group: 'waitlist',
  name: 'leave',
  describe: "Leave a ticket's waitlist.",
  method: 'delete',
  path: '/api/v2/events/{id}/tickets/{ticket_id}/waitlist',
  positionals: [{ name: 'id', describe: 'Event id' }, { name: 'ticket_id', describe: 'Ticket id' }],
  auth: true,
  done: () => 'Left the waitlist.',
})

const waitlistList = op({
  group: 'waitlist',
  name: 'list',
  describe: "An event's ticket waitlist, first come first (organizers).",
  method: 'get',
  path: '/api/v2/events/{id}/waitlist',
  positionals: [{ name: 'id', describe: 'Event id' }],
  auth: true,
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'ticket_id', 'user', 'status', 'created_at'], 'Nobody waiting.'),
})

const waitlistRemove = op({
  group: 'waitlist',
  name: 'remove',
  describe: 'Remove someone from the waitlist (organizers).',
  method: 'delete',
  path: '/api/v2/events/{id}/waitlist/{entry_id}',
  positionals: [{ name: 'id', describe: 'Event id' }, { name: 'entry_id', describe: 'Entry id' }],
  auth: true,
  done: (a: Args) => `Removed ${a.positional.entry_id}.`,
})

// Group passes
const passEvent = op({
  group: 'pass',
  name: 'event',
  describe: "Designate the group's pass event; --require-pass makes joining the group's events need a pass.",
  method: 'put',
  path: '/api/v2/groups/{handle}/pass-event',
  positionals: [handleArg],
  auth: true,
  body: [s('event_id', 'Event id (none: no pass event)', { flag: 'event', required: true, noneIsNull: true }), bool('require_pass', 'Set can_join_event to ticket')],
})

const passDefaults = op({
  group: 'pass',
  name: 'defaults',
  describe: "A pass ticket's default private tracks and administrator-import-only switch.",
  method: 'put',
  path: '/api/v2/groups/{handle}/tickets/{ticket_id}/pass-defaults',
  positionals: [handleArg, { name: 'ticket_id', describe: 'Pass ticket id' }],
  auth: true,
  body: [list('track_ids', 'Private track ids', { flag: 'tracks', required: true }), bool('import_only', 'Hide it from sale')],
})

const passGrant = op({
  group: 'pass',
  name: 'grant',
  describe: 'Grant passes by email (unknown emails claim them on sign-in).',
  method: 'post',
  path: '/api/v2/groups/{handle}/passes/grants',
  positionals: [handleArg],
  auth: true,
  body: [list('emails', 'Emails', { required: true }), list('ticket_ids', 'Pass ticket ids', { flag: 'tickets', required: true }), bool('invite', 'Send the invitation email'), s('message', 'Message in the email')],
})

const passUpdate = op({
  group: 'pass',
  name: 'update',
  describe: "Grant pass tickets to, or revoke passes (order ids) from, a member.",
  method: 'patch',
  path: '/api/v2/groups/{handle}/members/{user_id}/passes',
  positionals: [handleArg, { name: 'user_id', describe: 'User id' }],
  auth: true,
  body: [list('grant_ticket_ids', 'Pass tickets to grant', { flag: 'grant' }), list('revoke_order_ids', 'Passes to revoke', { flag: 'revoke' })],
})

const passLookup = op({
  group: 'pass',
  name: 'lookup',
  describe: 'The valid passes of up to 100 emails.',
  method: 'post',
  path: '/api/v2/groups/{handle}/passes/lookup',
  positionals: [handleArg],
  auth: true,
  body: [list('emails', 'Emails', { required: true })],
})

const trackAccess = op({
  group: 'pass',
  name: 'track-access',
  describe: 'Grant or revoke a private track on passes.',
  method: 'post',
  path: '/api/v2/groups/{handle}/passes/track-access',
  positionals: [handleArg],
  auth: true,
  body: [s('track_id', 'Private track id', { flag: 'track', required: true }), list('order_ids', 'Pass (order) ids', { flag: 'passes', required: true }), oneOf('op', ['grant', 'revoke'], 'Grant or revoke', { required: true })],
})

// Platform admins
const feeRules = op({
  group: 'admin',
  name: 'refund-fee-rules',
  describe: 'Groups and their WeChat refund fee rule (platform admins).',
  method: 'get',
  path: '/api/v2/admin/refund-fee-rules',
  query: [s('q', 'Handle or name contains')],
  auth: true,
})

const setFeeRule = op({
  group: 'admin',
  name: 'set-refund-fee-rule',
  describe: "Set a group's WeChat refund fee rule (platform admins).",
  method: 'put',
  path: '/api/v2/admin/groups/{id}/refund-fee-rule',
  positionals: [{ name: 'id', describe: 'Group id or handle' }],
  auth: true,
  body: [oneOf('mode', ['none', 'organizer', 'buyer'], 'Who bears the 4% fee', { required: true })],
})

export const ticketCommands: Command<Context>[] = [ticketList, ticketCreate, ticketUpdate, ticketDelete, groupTickets, quote]
export const orderCommands: Command<Context>[] = [
  orderCreate,
  orderGet,
  orderCancel,
  orderPay,
  orderReport,
  orderVerify,
  eventOrders,
  eventMine,
  summary,
  myOrders,
  restricted,
  refund,
  refundOffline,
  selfCancel,
  requests,
  requestRefund,
  rejectRequest,
  approveRequest,
]
export const couponCommands: Command<Context>[] = [couponList, couponCreate, couponGet, couponUpdate, couponDelete, couponLookup]
export const waitlistCommands: Command<Context>[] = [waitlistJoin, waitlistLeave, waitlistList, waitlistRemove]
export const passCommands: Command<Context>[] = [passEvent, passDefaults, passGrant, passUpdate, passLookup, trackAccess]
export const ticketAdminCommands: Command<Context>[] = [feeRules, setFeeRule]
