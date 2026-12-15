// Payment settings (Stripe keys) and payouts (WeChat Pay withdrawals, the platform's side).
import type { Args, Command } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable } from '../format.ts'
import { oneOf, op, s } from '../op.ts'

const keyId = [{ name: 'id', describe: 'Stripe key id (see `sola stripe list`)' }]
const handleArg = { name: 'handle', describe: 'Group handle (or id)' }

type Key = { id: string; name: string; mode: string; masked_key: string; delayed_confirmation: boolean; tickets_count?: number }
const keys = (d: { data: Key[] }) =>
  autoTable(
    d.data.map((k) => ({ ...k, delayed_confirmation: k.delayed_confirmation ? 'yes' : 'no' })),
    ['id', 'name', 'mode', 'masked_key', 'delayed_confirmation', 'tickets_count'],
    'No Stripe keys.',
  )
const key = (k: Key) =>
  `${k.name} ${k.masked_key} (${k.id}), ${k.mode} mode${k.delayed_confirmation ? ', delayed confirmation (no webhook)' : ''}`

const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`
type Balance = Record<string, number | string> & { group: { id: string; handle: string; nickname: string | null } }
const balance = (b: Balance) =>
  [
    `${b.group.nickname ?? b.group.handle} (${b.group.id})`,
    `available ${yuan(b.available_amount as number)} · income ${yuan(b.gross_amount as number)} · refunded ${yuan(b.refunded_amount as number)} · refunding ${yuan(b.refunding_amount as number)}`,
    `service fee ${yuan(b.fee_amount as number)} (${b.fee_percent}%) · refund fees ${yuan(b.refund_fee_amount as number)} (${b.refund_fee_mode})`,
    `frozen ${yuan(b.held_amount as number)} · pending ${yuan(b.pending_amount as number)} · withdrawn ${yuan(b.total_withdrawn as number)}${(b.overdrawn_amount as number) > 0 ? ` · OVERDRAWN ${yuan(b.overdrawn_amount as number)}` : ''}`,
  ].join('\n')

type W = { id: string; group: { handle: string }; amount: number; status: string; bank_account_number: string; requested_by: { display_name: string }; created_at: string; note: string | null }
const withdrawals = (d: { data: W[] }) =>
  autoTable(
    d.data.map((w) => ({ id: w.id, group: w.group.handle, amount: yuan(w.amount), status: w.status, account: w.bank_account_number, by: w.requested_by.display_name, at: w.created_at, note: w.note })),
    ['id', 'group', 'amount', 'status', 'account', 'by', 'at', 'note'],
    'No withdrawals.',
  )

const overview = op({
  group: 'payment',
  name: 'settings',
  describe: 'Which payment rails this deployment has (Stripe keys, WeChat Pay merchant, crypto).',
  method: 'get',
  path: '/api/v2/payment-settings',
  auth: true,
})

const stripeList = op({
  group: 'stripe',
  name: 'list',
  describe: 'Your Stripe keys (masked), with how many ticket prices use each.',
  method: 'get',
  path: '/api/v2/stripe-settings',
  auth: true,
  readable: keys,
})

const stripeCreate = op({
  group: 'stripe',
  name: 'create',
  describe: 'Connect a Stripe key (sk_… or rk_…); Stripe validates it and a webhook endpoint is created.',
  method: 'post',
  path: '/api/v2/stripe-settings',
  auth: true,
  body: [s('secret_key', 'Secret or restricted key (never printed)', { required: true }), s('name', 'Name (default "Stripe" / "Stripe (test)")'), s('currency', 'Currency (default usd)')],
  readable: (k: Key) => `Connected ${key(k)}.`,
  examples: ['sola stripe create --name Main --secret-key "$STRIPE_KEY"'],
})

const stripeUpdate = op({
  group: 'stripe',
  name: 'update',
  describe: 'Rename a key, or rotate it in place (refused while orders still need the old one).',
  method: 'patch',
  path: '/api/v2/stripe-settings/{id}',
  positionals: keyId,
  auth: true,
  body: [s('name', 'New name'), s('secret_key', 'New key (rotates)'), s('currency', 'Currency')],
  readable: (k: Key) => `Saved ${key(k)}.`,
})

const stripeRetry = op({
  group: 'stripe',
  name: 'retry-webhook',
  describe: 'Turn on instant confirmation: create the webhook endpoint the key was saved without.',
  method: 'post',
  path: '/api/v2/stripe-settings/{id}/retry-webhook',
  positionals: keyId,
  auth: true,
  readable: (k: Key) => key(k),
})

const stripeDelete = op({
  group: 'stripe',
  name: 'delete',
  describe: 'Remove a key (refused while orders still need it); prices charging to it become unbuyable.',
  method: 'delete',
  path: '/api/v2/stripe-settings/{id}',
  positionals: keyId,
  auth: true,
  done: (a: Args) => `Removed Stripe key ${a.positional.id}.`,
})

const stripeForEvent = op({
  group: 'stripe',
  name: 'for-event',
  describe: "The keys an event's card prices may charge to (the event owner's; organizers only).",
  method: 'get',
  path: '/api/v2/events/{id}/stripe-settings',
  positionals: [{ name: 'id', describe: 'Event id' }],
  auth: true,
  readable: keys,
})

const groups = op({
  group: 'withdrawal',
  name: 'groups',
  describe: 'The groups you manage, each with its WeChat Pay balance.',
  method: 'get',
  path: '/api/v2/payouts/groups',
  auth: true,
  readable: (d: { data: Balance[] }) => (d.data.length ? d.data.map(balance).join('\n\n') : 'No groups.'),
})

const groupBalance = op({
  group: 'withdrawal',
  name: 'balance',
  describe: "A group's WeChat Pay balance, explained (owners, managers, platform admins).",
  method: 'get',
  path: '/api/v2/groups/{handle}/payouts/balance',
  positionals: [handleArg],
  auth: true,
  readable: balance,
})

const history = op({
  group: 'withdrawal',
  name: 'list',
  describe: "Every withdrawal request against the group's pool, newest first.",
  method: 'get',
  path: '/api/v2/groups/{handle}/withdrawals',
  positionals: [handleArg],
  auth: true,
  readable: withdrawals,
})

const request = op({
  group: 'withdrawal',
  name: 'create',
  describe: "Ask for the group's whole available balance to be paid to a bank account.",
  method: 'post',
  path: '/api/v2/groups/{handle}/withdrawals',
  positionals: [handleArg],
  auth: true,
  body: [
    s('bank_name', 'Bank', { required: true, flag: 'bank' }),
    s('bank_account_number', 'Account number', { required: true, flag: 'account' }),
    s('bank_account_name', 'Account holder', { required: true, flag: 'holder' }),
  ],
  readable: (w: W) => `Requested ${yuan(w.amount)} (${w.id}), pending.`,
  examples: ['sola withdrawal create my-group --bank 招商银行 --account "6222 0000 1234" --holder 张三'],
})

const adminList = op({
  group: 'withdrawal',
  name: 'admin-list',
  describe: 'Every withdrawal request (platform admins).',
  method: 'get',
  path: '/api/v2/admin/withdrawals',
  auth: true,
  query: [oneOf('status', ['pending', 'completed', 'rejected'], 'Only this status')],
  readable: withdrawals,
})

const adminGet = op({
  group: 'withdrawal',
  name: 'admin-get',
  describe: 'One withdrawal request with its bank details (platform admins).',
  method: 'get',
  path: '/api/v2/admin/withdrawals/{id}',
  positionals: [{ name: 'id', describe: 'Withdrawal id' }],
  auth: true,
})

const adminUpdate = op({
  group: 'withdrawal',
  name: 'admin-update',
  describe: 'Mark a pending request paid (completed) or reject it (platform admins).',
  method: 'patch',
  path: '/api/v2/admin/withdrawals/{id}',
  positionals: [{ name: 'id', describe: 'Withdrawal id' }],
  auth: true,
  body: [oneOf('status', ['completed', 'rejected'], 'Outcome', { required: true }), s('note', 'Note for the group')],
  readable: (w: W) => `Withdrawal ${w.id}: ${w.status}.`,
})



export const paymentCommands: Command<Context>[] = [overview]
export const stripeCommands: Command<Context>[] = [stripeList, stripeCreate, stripeUpdate, stripeRetry, stripeDelete, stripeForEvent]
export const withdrawalCommands: Command<Context>[] = [groups, groupBalance, history, request]
export const adminPayoutCommands: Command<Context>[] = [adminList, adminGet, adminUpdate]
