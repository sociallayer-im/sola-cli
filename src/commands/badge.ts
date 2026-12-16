// Badges (solax docs/api.md "Badges"): badge classes, sending them as vouchers, minted badges, and remember (a badge
// minted for everyone who joined).
import type { Args, Command } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, label, more } from '../format.ts'
import { bool, int, list, oneOf, op, s } from '../op.ts'

const classArg = [{ name: 'id', describe: 'Badge class id (or legacy id)' }]
const voucherArg = [{ name: 'id', describe: 'Voucher id (or legacy id)' }]
const badgeArg = [{ name: 'id', describe: 'Badge id (or legacy id)' }]
const rememberArg = [{ name: 'id', describe: 'Remember id (its voucher id)' }]
const paging = [int('page', 'Page number, from 1'), int('limit', 'Page size (default 20)')]
const displays = ['normal', 'hidden', 'pinned'] as const

type Named = { id: string; title?: string | null; name?: string | null }
const classes = (d: { data: unknown[] }) =>
  autoTable(d.data, ['id', 'title', 'badge_type', 'group', 'creator', 'created_at'], 'No badge classes.') + more(d)
const badges = (d: { data: unknown[] }) => autoTable(d.data, ['id', 'title', 'owner', 'status', 'display', 'created_at'], 'No badges.') + more(d)
const vouchers = (d: { data: unknown[] }) =>
  autoTable(d.data, ['id', 'badge_class', 'sender', 'receiver', 'counter', 'expires_at'], 'No vouchers.') + more(d)

const classList = op({
  group: 'badge-class',
  name: 'list',
  describe: 'Badge classes, newest first.',
  method: 'get',
  path: '/api/v2/badge-classes',
  query: [
    s('group_id', 'Group id', { flag: 'group-id' }),
    s('group_handle', 'Group handle', { flag: 'group' }),
    s('badge_type', 'Type: badge, private, remember, ...', { flag: 'type' }),
    s('creator_handle', "Creator's handle or id", { flag: 'creator' }),
    ...paging,
  ],
  readable: classes,
})

const classGet = op({
  group: 'badge-class',
  name: 'get',
  describe: "A badge class (a private one's details only for its creator and holders).",
  method: 'get',
  path: '/api/v2/badge-classes/{id}',
  positionals: classArg,
})

const classCreate = op({
  group: 'badge-class',
  name: 'create',
  describe: 'Create a badge class: personal, or a group one with --group-id (group managers).',
  method: 'post',
  path: '/api/v2/badge-classes',
  auth: true,
  body: [
    s('title', 'Title', { required: true }),
    s('name', 'Name (default: the title)'),
    oneOf('badge_type', ['badge', 'private', 'remember'], 'Type (default badge; remember: platform admins)', { flag: 'type' }),
    s('group_id', 'Group id (you must manage it)', { flag: 'group-id' }),
    s('content', 'Description'),
    s('image_url', 'Image URL (see `sola upload image`)'),
    oneOf('can_send_badge', ['owner', 'group_member_send'], 'Who may send it (group classes)', { flag: 'can-send' }),
    oneOf('display', displays, 'How it is shown'),
    bool('transferable', 'Holders may give it away or swap it'),
    bool('weighted', 'Vouchers carry a value'),
    list('permissions', 'Permissions (group_member_pass: redeeming makes the holder a group member)'),
    s('metadata', 'Metadata (text)'),
  ],
  readable: (c: Named) => `Created badge class ${c.title ?? c.name} (${c.id}).`,
  examples: ['sola badge-class create --title "Speaker 2026" --group-id g1 --image-url https://…/speaker.png'],
})

const classForUser = op({
  group: 'badge-class',
  name: 'for-user',
  describe: "The badge classes of a user's groups, newest first.",
  method: 'get',
  path: '/api/v2/users/{id}/badge-classes',
  positionals: [{ name: 'id', describe: 'User id or handle' }],
  query: paging,
  readable: classes,
})

const classInvites = op({
  group: 'badge-class',
  name: 'invites',
  describe: "The open invites of a class's group, with the invited emails (group managers).",
  method: 'get',
  path: '/api/v2/badge-classes/{id}/invites',
  positionals: classArg,
  auth: true,
})

const classSend = op({
  group: 'badge-class',
  name: 'send',
  describe: 'Send a badge: one code voucher (default; --counter redemptions), or one voucher per --receivers entry.',
  method: 'post',
  path: '/api/v2/badge-classes/{id}/vouchers',
  positionals: classArg,
  auth: true,
  body: [
    oneOf('receiver_type', ['code', 'user', 'address', 'email'], 'code (default); user: handles, wallets or emails of accounts; address: 0x wallets; email: emails'),
    list('receivers', 'Receivers (with --receiver-type user, address or email)'),
    int('counter', 'Code voucher: redemptions (default 65535)'),
    s('message', 'Message to the receivers'),
    int('value', 'Value (weighted classes only)'),
    s('expires_at', 'Voucher expiry (RFC 3339; default in 90 days)', { flag: 'expires' }),
    s('start_time', 'Badge validity start (RFC 3339)', { flag: 'start' }),
    s('end_time', 'Badge validity end (RFC 3339)', { flag: 'end' }),
    s('badge_title', "The badges' title (default: the class's)"),
    s('badge_content', "The badges' description"),
    s('badge_image', "The badges' image URL"),
  ],
  readable: vouchers,
  examples: ['sola badge-class send c1 --counter 50', 'sola badge-class send c1 --receiver-type user --receivers ada,bob --message Thanks'],
})

const voucherList = op({
  group: 'voucher',
  name: 'list',
  describe: 'Active vouchers (redemptions left, not expired), newest first.',
  method: 'get',
  path: '/api/v2/vouchers',
  query: [s('sender_handle', "Sender's handle or id", { flag: 'sender' }), s('group_handle', 'Group handle', { flag: 'group' }), ...paging],
  readable: vouchers,
})

const voucherGet = op({
  group: 'voucher',
  name: 'get',
  describe: 'A voucher with the badges it gave.',
  method: 'get',
  path: '/api/v2/vouchers/{id}',
  positionals: voucherArg,
})

const voucherCode = op({
  group: 'voucher',
  name: 'code',
  describe: "A code voucher's code (the sender, or a manager of the class's group).",
  method: 'get',
  path: '/api/v2/vouchers/{id}/code',
  positionals: voucherArg,
  auth: true,
  readable: (d: { code: string }) => d.code,
})

const voucherRevoke = op({
  group: 'voucher',
  name: 'revoke',
  describe: "Revoke a voucher: no redemptions left (the sender, or a manager of the class's group).",
  method: 'post',
  path: '/api/v2/vouchers/{id}/revoke',
  positionals: voucherArg,
  auth: true,
  readable: (v: Named) => `Revoked voucher ${v.id}.`,
})

const voucherReject = op({
  group: 'voucher',
  name: 'reject',
  describe: 'Turn down a voucher sent to you.',
  method: 'post',
  path: '/api/v2/vouchers/{id}/reject',
  positionals: voucherArg,
  auth: true,
  readable: (v: Named) => `Rejected voucher ${v.id}.`,
})

const voucherUse = op({
  group: 'voucher',
  name: 'use',
  aliases: ['redeem'],
  describe: 'Redeem a voucher (code vouchers need --code); you get the badge.',
  method: 'post',
  path: '/api/v2/vouchers/{id}/use',
  positionals: voucherArg,
  auth: true,
  body: [s('code', 'Code (code vouchers)')],
  readable: (b: Named) => `Got badge ${b.title ? `${b.title} ` : ''}(${b.id}).`,
})

const badgeList = op({
  group: 'badge',
  name: 'list',
  describe: 'Minted badges, newest first (burned ones left out).',
  method: 'get',
  path: '/api/v2/badges',
  query: [
    s('owner_handle', "Holder's handle or id", { flag: 'owner' }),
    s('user_id', 'User id, with --owned or --created', { flag: 'user' }),
    bool('owned', 'Held by --user'),
    bool('created', 'Sent by --user'),
    s('badge_class_id', 'Badge class id', { flag: 'class' }),
    ...paging,
  ],
  readable: badges,
})

const badgeGet = op({
  group: 'badge',
  name: 'get',
  describe: "A badge, any status (a private one's details only for its holder and the class's creator).",
  method: 'get',
  path: '/api/v2/badges/{id}',
  positionals: badgeArg,
})

const badgeUpdate = op({
  group: 'badge',
  name: 'update',
  describe: 'How you show a badge you hold.',
  method: 'patch',
  path: '/api/v2/badges/{id}',
  positionals: badgeArg,
  auth: true,
  body: [oneOf('display', displays, 'How it is shown', { required: true })],
  readable: (b: Named & { display: string }) => `Badge ${b.id}: ${b.display}.`,
})

const badgeTransfer = op({
  group: 'badge',
  name: 'transfer',
  describe: 'Give a badge you hold to someone (transferable classes); they are notified.',
  method: 'post',
  path: '/api/v2/badges/{id}/transfer',
  positionals: badgeArg,
  auth: true,
  body: [s('target', 'Recipient (user id or handle)', { flag: 'to', required: true })],
  readable: (b: Named & { owner: unknown }) => `Gave badge ${b.id} to ${label(b.owner)}.`,
})

const badgeBurn = op({
  group: 'badge',
  name: 'burn',
  describe: 'Burn a badge you hold. Final.',
  method: 'post',
  path: '/api/v2/badges/{id}/burn',
  positionals: badgeArg,
  auth: true,
  readable: (b: Named) => `Burned badge ${b.id}.`,
})

const badgeSwapCode = op({
  group: 'badge',
  name: 'swap-code',
  describe: 'A swap token for a badge you hold (valid 30 days): give it to the holder you swap with.',
  method: 'post',
  path: '/api/v2/badges/{id}/swap-code',
  positionals: badgeArg,
  auth: true,
  readable: (d: { token: string }) => d.token,
})

const badgeSwap = op({
  group: 'badge',
  name: 'swap',
  describe: 'Swap your badge with the one a swap token names (both transferable).',
  method: 'post',
  path: '/api/v2/badges/{id}/swap',
  positionals: badgeArg,
  auth: true,
  body: [s('swap_token', "The other holder's `sola badge swap-code` token", { required: true })],
  readable: (b: Named & { owner: unknown }) => `Swapped: badge ${b.id} is now ${label(b.owner)}'s.`,
})

type Remember = { voucher: { id: string }; count: number; joined: unknown[]; minted: boolean }
const rememberView = (r: Remember) =>
  `Remember ${r.voucher.id}: ${r.joined.length} joined (${r.count} needed to mint)${r.minted ? ', minted' : ''}.`

const rememberMeta = op({
  group: 'remember',
  name: 'meta',
  describe: 'The remember badge class and how many joiners a mint needs.',
  method: 'get',
  path: '/api/v2/remember/meta',
})

const rememberCreate = op({
  group: 'remember',
  name: 'create',
  describe: 'Start a remember (you are its first joiner; needs a bound email).',
  method: 'post',
  path: '/api/v2/remember',
  auth: true,
  body: [
    s('badge_class_id', 'The remember class id (see `sola remember meta`)', { flag: 'class', required: true }),
    s('message', 'Message'),
    int('value', 'Value'),
    s('start_time', 'Start (RFC 3339)', { flag: 'start' }),
    s('end_time', 'End (RFC 3339)', { flag: 'end' }),
    s('expires_at', 'Expiry (RFC 3339)', { flag: 'expires' }),
  ],
  readable: rememberView,
})

const rememberGet = op({
  group: 'remember',
  name: 'get',
  describe: 'A remember: who joined, whether it is minted.',
  method: 'get',
  path: '/api/v2/remember/{id}',
  positionals: rememberArg,
  readable: rememberView,
})

const rememberJoin = op({
  group: 'remember',
  name: 'join',
  describe: 'Join a remember (idempotent; until it is minted or expires).',
  method: 'post',
  path: '/api/v2/remember/{id}/join',
  positionals: rememberArg,
  auth: true,
  readable: rememberView,
})

const rememberCancel = op({
  group: 'remember',
  name: 'cancel',
  describe: 'Leave a remember before it is minted.',
  method: 'post',
  path: '/api/v2/remember/{id}/cancel',
  positionals: rememberArg,
  auth: true,
  done: (a: Args) => `Left remember ${a.positional.id}.`,
})

const rememberMint = op({
  group: 'remember',
  name: 'mint',
  describe: 'Mint the remember: one badge per joiner (its creator, once, with at least 2 joiners).',
  method: 'post',
  path: '/api/v2/remember/{id}/mint',
  positionals: rememberArg,
  auth: true,
  readable: (r: Remember & { badges: unknown[] }) => `Minted ${r.badges.length} badges.`,
})

const rememberGroups = op({
  group: 'remember',
  name: 'related-groups',
  describe: 'Pop-up cities the users attended events in (only your own are revealed).',
  method: 'get',
  path: '/api/v2/remember/related-groups',
  query: [s('user_ids', 'User ids, comma-separated (at most 50)', { flag: 'users', required: true })],
  readable: (d: { data: Record<string, { groups: unknown[] }> }) => {
    const rows = Object.entries(d.data).map(([user, v]) => `${user}: ${v.groups.length ? v.groups.map(label).join(', ') : '-'}`)
    return rows.length ? rows.join('\n') : 'None.'
  },
})

export const badgeClassCommands: Command<Context>[] = [classList, classGet, classCreate, classForUser, classInvites, classSend]
export const voucherCommands: Command<Context>[] = [voucherList, voucherGet, voucherCode, voucherRevoke, voucherReject, voucherUse]
export const badgeCommands: Command<Context>[] = [badgeList, badgeGet, badgeUpdate, badgeTransfer, badgeBurn, badgeSwapCode, badgeSwap]
export const rememberCommands: Command<Context>[] = [rememberMeta, rememberCreate, rememberGet, rememberJoin, rememberCancel, rememberMint, rememberGroups]
