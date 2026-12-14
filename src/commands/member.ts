// Membership: the roster, invites and join requests, invite codes, teams.
import type { Args } from '../args.ts'
import { autoTable, label, more } from '../format.ts'
import { bool, cursor, int, json, limit, list, oneOf, op, s } from '../op.ts'

const handleArg = { name: 'handle', describe: 'Group handle (or id)' }
const roles = ['member', 'manager', 'owner'] as const

interface Member {
  id: string
  role: string
  user: unknown
}

function members(d: { data: unknown[] }): string {
  return autoTable(d.data, ['id', 'user', 'role', 'teams', 'joined_at'], 'No members.') + more(d)
}

const memberList = op({
  group: 'member',
  name: 'list',
  describe: "A group's roster: owners first, then managers, then members, by joining time.",
  method: 'get',
  path: '/api/v2/groups/{handle}/members',
  positionals: [handleArg],
  query: [oneOf('role', ['management', 'all'], 'Only owners and managers, or everyone (default)'), s('q', 'Name or handle contains'), limit, cursor],
  readable: members,
})

const memberAdd = op({
  group: 'member',
  name: 'add',
  describe: 'Add a user to the group directly (group managers, platform admins).',
  method: 'post',
  path: '/api/v2/groups/{handle}/members',
  positionals: [handleArg],
  auth: true,
  body: [s('user_id', 'User id', { flag: 'user', required: true }), oneOf('role', roles, 'Role (default member; owner only by an owner)')],
  readable: (m: Member) => `Added ${label(m.user)} as ${m.role} (membership ${m.id}).`,
})

const memberUpdate = op({
  group: 'member',
  name: 'update',
  describe: "Change a member's role, or your own event-submission mail preference.",
  method: 'patch',
  path: '/api/v2/groups/{handle}/members/{id}',
  positionals: [handleArg, { name: 'id', describe: 'Membership id (see `sola member list`)' }],
  auth: true,
  body: [oneOf('role', roles, 'New role'), bool('notify_on_event_submission', 'Mail me when members submit events (your own membership)')],
  readable: (m: Member) => `${label(m.user)} is ${m.role}.`,
})

const memberRemove = op({
  group: 'member',
  name: 'remove',
  aliases: ['leave'],
  describe: 'Remove a member, or leave the group (your own membership id).',
  method: 'delete',
  path: '/api/v2/groups/{handle}/members/{id}',
  positionals: [handleArg, { name: 'id', describe: 'Membership id' }],
  auth: true,
  done: (a: Args) => `Removed membership ${a.positional.id} from ${a.positional.handle}.`,
})

const memberCheck = op({
  group: 'member',
  name: 'check',
  describe: 'Is the person with this email or phone a valid member? (group managers, platform admins)',
  method: 'post',
  path: '/api/v2/groups/{handle}/member-check',
  positionals: [handleArg],
  auth: true,
  body: [s('email', 'Email'), s('phone', 'Phone')],
})

const memberEmails = op({
  group: 'member',
  name: 'emails',
  describe: "Members' verified email addresses by user id or handle (group managers, platform admins).",
  method: 'post',
  path: '/api/v2/groups/{handle}/member-emails',
  positionals: [handleArg],
  auth: true,
  body: [list('user_ids', 'User ids (comma-separated)', { flag: 'users' }), list('handles', 'Handles (comma-separated)')],
})

const candidates = op({
  group: 'member',
  name: 'candidates',
  describe: 'Member picker: accounts by name or exact phone (Soda/Surf; group managers).',
  method: 'get',
  path: '/api/v2/groups/{handle}/invite-candidates',
  positionals: [handleArg],
  auth: true,
  query: [s('keyword', 'Name or phone')],
})

export const memberCommands = [memberList, memberAdd, memberUpdate, memberRemove, memberCheck, memberEmails, candidates]

function invites(d: { data: unknown[] }): string {
  return autoTable(d.data, ['id', 'receiver', 'receiver_address', 'role', 'status', 'code', 'expires_at'], 'No invites.') + more(d)
}

interface Invite {
  id: string
  status: string
  role: string
  code: string | null
  group: unknown
}

const inviteList = op({
  group: 'invite',
  name: 'list',
  describe: "A group's invites and join requests, newest first (group managers, platform admins).",
  method: 'get',
  path: '/api/v2/groups/{handle}/invites',
  positionals: [handleArg],
  auth: true,
  query: [oneOf('status', ['sending', 'requesting', 'accepted', 'cancelled', 'revoked'], 'Only this status'), limit, cursor],
  readable: invites,
})

const inviteSend = op({
  group: 'invite',
  name: 'send',
  describe: 'Invite people by handle, email, eth address, user id or mainland phone (group managers, platform admins).',
  method: 'post',
  path: '/api/v2/groups/{handle}/invites',
  positionals: [handleArg],
  auth: true,
  body: [
    list('receivers', 'Who to invite (comma-separated)', { flag: 'to', required: true }),
    oneOf('role', roles, 'Role (default member)'),
    s('message', 'Message'),
    bool('require_confirmation', 'Ask accounts instead of adding them (Soda/Surf)'),
  ],
  readable: (d: { results: unknown[] }) => autoTable(d.results),
  examples: ['sola invite send my-meetup --to ada,bob@example.com --role manager'],
})

const inviteCode = op({
  group: 'invite',
  name: 'code',
  describe: 'Create a reusable invite code (8 characters, 30 days; group managers, platform admins).',
  method: 'post',
  path: '/api/v2/groups/{handle}/invite-codes',
  positionals: [handleArg],
  auth: true,
  body: [oneOf('role', roles, 'Role it grants (default member)'), s('message', 'Message')],
  readable: (i: Invite) => `Invite code ${i.code ?? '-'} (invite ${i.id}, role ${i.role}).`,
})

const redeem = op({
  group: 'invite',
  name: 'redeem',
  describe: 'Join a group with an invite code.',
  method: 'post',
  path: '/api/v2/groups/{handle}/invite-codes/redeem',
  positionals: [handleArg],
  auth: true,
  body: [s('code', 'The invite code', { required: true })],
  readable: (m: Member) => `Joined as ${m.role} (membership ${m.id}).`,
})

const request = op({
  group: 'invite',
  name: 'request',
  describe: 'Ask to join a group (managers approve with `sola invite approve ID`).',
  method: 'post',
  path: '/api/v2/groups/{handle}/join-requests',
  positionals: [handleArg],
  auth: true,
  readable: (i: Invite) => `Requested to join (request ${i.id}, ${i.status}).`,
})

const idArg = { name: 'id', describe: 'Invite (or join request) id' }

const inviteGet = op({
  group: 'invite',
  name: 'get',
  describe: 'Show an invite.',
  method: 'get',
  path: '/api/v2/invites/{id}',
  positionals: [idArg],
  auth: true,
})

const accept = op({
  group: 'invite',
  name: 'accept',
  describe: "Accept an invite (its recipient), or join with an invite code's link.",
  method: 'post',
  path: '/api/v2/invites/{id}/accept',
  positionals: [idArg],
  auth: true,
  readable: (i: Invite) => `Accepted: you are ${i.role} of ${label(i.group)}.`,
})

const approve = op({
  group: 'invite',
  name: 'approve',
  describe: 'Approve a join request (group managers, platform admins).',
  method: 'post',
  path: '/api/v2/invites/{id}/approve',
  positionals: [idArg],
  auth: true,
  readable: (i: Invite) => `Approved request ${i.id} (${i.status}).`,
})

const cancel = op({
  group: 'invite',
  name: 'cancel',
  aliases: ['revoke'],
  describe: 'End an open invite or join request.',
  method: 'delete',
  path: '/api/v2/invites/{id}',
  positionals: [idArg],
  auth: true,
  readable: (i: Invite) => `Invite ${i.id} is ${i.status}.`,
})

export const inviteCommands = [inviteList, inviteSend, inviteCode, redeem, request, inviteGet, accept, approve, cancel]

const teamList = op({
  group: 'team',
  name: 'list',
  describe: "A group's teams, highest `sort` first.",
  method: 'get',
  path: '/api/v2/groups/{handle}/teams',
  positionals: [handleArg],
  query: [bool('include_archived', 'Include archived teams')],
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'name', 'slug', 'members_count', 'is_public', 'archived'], 'No teams.'),
})

const teamFields = [
  s('description', 'Description'),
  s('color', 'Color, e.g. #ff8800'),
  s('slug', 'Lowercase letters, digits and hyphens, unique in the group (default: from the name)'),
  int('sort', 'Higher first'),
  bool('is_public', 'Its badge shows on the public roster'),
  bool('archived', 'Archived'),
]

const teamCreate = op({
  group: 'team',
  name: 'create',
  describe: 'Create a team (group managers, platform admins).',
  method: 'post',
  path: '/api/v2/groups/{handle}/teams',
  positionals: [handleArg],
  auth: true,
  body: [s('name', 'Team name', { required: true }), ...teamFields],
  readable: (t: { id: string; name: string }) => `Created team ${t.name} (${t.id}).`,
})

const teamUpdate = op({
  group: 'team',
  name: 'update',
  describe: 'Change a team (group managers, platform admins).',
  method: 'patch',
  path: '/api/v2/teams/{id}',
  positionals: [{ name: 'id', describe: 'Team id' }],
  auth: true,
  body: [s('name', 'Team name'), ...teamFields],
})

const teamDelete = op({
  group: 'team',
  name: 'delete',
  describe: 'Delete a team, even with members (nobody leaves the group).',
  method: 'delete',
  path: '/api/v2/teams/{id}',
  positionals: [{ name: 'id', describe: 'Team id' }],
  auth: true,
  done: (a: Args) => `Deleted team ${a.positional.id}.`,
})

const teamMembers = op({
  group: 'team',
  name: 'members',
  describe: "A team's members, in the order they were added.",
  method: 'get',
  path: '/api/v2/teams/{id}/members',
  positionals: [{ name: 'id', describe: 'Team id' }],
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'handle', 'display_name'], 'No members.'),
})

const teamAdd = op({
  group: 'team',
  name: 'add-member',
  describe: 'Put a member of the group in the team (idempotent).',
  method: 'post',
  path: '/api/v2/teams/{id}/members',
  positionals: [{ name: 'id', describe: 'Team id' }],
  auth: true,
  body: [s('user_id', 'User id', { flag: 'user', required: true })],
  done: (a: Args) => `Added ${a.string('user') ?? 'the user'} to team ${a.positional.id}.`,
})

const teamRemove = op({
  group: 'team',
  name: 'remove-member',
  describe: 'Take someone out of the team (idempotent).',
  method: 'delete',
  path: '/api/v2/teams/{id}/members/{user_id}',
  positionals: [{ name: 'id', describe: 'Team id' }, { name: 'user_id', describe: 'User id' }],
  auth: true,
  done: (a: Args) => `Removed ${a.positional.user_id} from team ${a.positional.id}.`,
})

export const teamCommands = [teamList, teamCreate, teamUpdate, teamDelete, teamMembers, teamAdd, teamRemove]

const cardFields = [
  s('social_profile.headline', 'One-line headline'),
  s('social_profile.intro', 'Introduction'),
  s('social_profile.offering', 'What you offer'),
  s('social_profile.seeking', 'What you are looking for'),
  s('social_profile.want_to_meet', 'Who you want to meet'),
  list('social_profile.role_tags', 'Up to 3 of: founder, engineer, designer, researcher, investor, product, student, artist, marketing, operator, creator', { flag: 'roles' }),
  list('social_profile.field_tags', 'Up to 5 of: ai, hardware, robotics, web3, biotech, health, education, media, games, climate, finance, social_impact, consumer, enterprise, art', { flag: 'fields' }),
  json('social_profile.links', 'Object: name -> http(s) URL, at most 8'),
  bool('publish', 'true publishes, false makes it a draft; absent leaves it'),
]

function cards(d: { data: unknown[] }): string {
  return autoTable(d.data, ['id', 'user', 'headline', 'role_tags', 'field_tags', 'published'], 'No cards.')
}

const cardList = op({
  group: 'card',
  name: 'list',
  describe: "A group's community cards.",
  method: 'get',
  path: '/api/v2/groups/{handle}/social-profiles',
  positionals: [handleArg],
  query: [s('role_tag', 'Only this role tag', { flag: 'role' }), s('field_tag', 'Only this field tag', { flag: 'field' }), s('q', 'Text contains')],
  readable: cards,
})

const cardMine = op({
  group: 'card',
  name: 'mine',
  describe: 'Your card in a group (draft or not); None. when you have none.',
  method: 'get',
  path: '/api/v2/groups/{handle}/social-profiles/mine',
  positionals: [handleArg],
  auth: true,
})

const cardSave = op({
  group: 'card',
  name: 'save',
  describe: 'Create or update your card in a group; only the fields given change.',
  method: 'put',
  path: '/api/v2/groups/{handle}/social-profiles/mine',
  positionals: [handleArg],
  auth: true,
  body: cardFields,
  examples: ['sola card save my-meetup --headline "Builder" --roles engineer,founder --fields ai,web3 --publish true'],
})

const cardDeleteMine = op({
  group: 'card',
  name: 'delete-mine',
  describe: 'Delete your card in a group.',
  method: 'delete',
  path: '/api/v2/groups/{handle}/social-profiles/mine',
  positionals: [handleArg],
  auth: true,
  done: (a: Args) => `Deleted your card in ${a.positional.handle}.`,
})

const cardIdArg = [{ name: 'id', describe: 'Card id' }]

const cardGet = op({ group: 'card', name: 'get', describe: 'Show one card.', method: 'get', path: '/api/v2/social-profiles/{id}', positionals: cardIdArg })

const cardDelete = op({
  group: 'card',
  name: 'delete',
  describe: 'Delete a card (its author or a group manager).',
  method: 'delete',
  path: '/api/v2/social-profiles/{id}',
  positionals: cardIdArg,
  auth: true,
  done: (a: Args) => `Deleted card ${a.positional.id}.`,
})

const cardHide = op({
  group: 'card',
  name: 'hide',
  describe: 'Hide a card (group managers).',
  method: 'post',
  path: '/api/v2/social-profiles/{id}/hide',
  positionals: cardIdArg,
  auth: true,
  readable: (c: { id: string }) => `Hid card ${c.id}.`,
})

const cardUnhide = op({
  group: 'card',
  name: 'unhide',
  describe: 'Show a hidden card again (group managers).',
  method: 'post',
  path: '/api/v2/social-profiles/{id}/unhide',
  positionals: cardIdArg,
  auth: true,
  readable: (c: { id: string }) => `Card ${c.id} is visible again.`,
})

export const cardCommands = [cardList, cardMine, cardSave, cardDeleteMine, cardGet, cardDelete, cardHide, cardUnhide]
