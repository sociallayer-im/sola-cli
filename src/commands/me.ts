// The signed-in account: profile, email, groups, invites, follows and feed.
import type { Command } from '../args.ts'
import { UsageError } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, kv, more, userLabel } from '../format.ts'
import { bool, cursor, dataOption, int, json, limit, list, oneOf, op, page, requireKeys, s, withData } from '../op.ts'

const get = op({
  group: 'me',
  name: 'get',
  describe: 'Show your own profile, with your email, contact and settings.',
  method: 'get',
  path: '/api/v2/me',
  auth: true,
})

const update = op({
  group: 'me',
  name: 'update',
  describe: 'Edit your profile; only the fields given change. Clear a field with --data \'{"bio":null}\'.',
  method: 'patch',
  path: '/api/v2/me',
  auth: true,
  body: [
    s('nickname', 'Display name', { flag: 'name' }),
    s('handle', 'Your handle (6-20 of a-z 0-9 -); check with `sola handle check`'),
    s('bio', 'Short bio'),
    s('introduction', 'Longer introduction'),
    s('city', 'City'),
    s('image_url', 'Avatar URL (see `sola upload image`)'),
    s('cover_image_url', 'Cover image URL'),
    s('contact_wechat', 'WeChat contact'),
    s('locale', 'Locale, e.g. zh-CN'),
    list('interests', 'Interests'),
    list('frequent_space_ids', 'Group ids you use most'),
    oneOf('visibility', ['public', 'private'], 'Profile visibility'),
    oneOf('dm_policy', ['everyone', 'community', 'following', 'nobody'], 'Who may message you'),
    bool('dm_email', 'Email me about messages'),
    bool('share_activity', 'Show my registrations in followers\' feeds'),
    bool('onboarded', 'Onboarding done'),
    json('social_links', 'Object; keys: website, twitter, github, telegram, discord, ens, lens, nostr'),
    json('public_links', 'Array of link objects'),
    json('notification_preferences', 'Object of notification settings'),
  ],
  examples: ['sola me update --name "Ada" --bio "Builds things" --social-links \'{"github":"ada"}\''],
})

const addEmail: Command<Context> = {
  group: 'me',
  name: 'add-email',
  describe:
    'Add an email to your account (for accounts that signed in with a wallet or WeChat).\n' +
    'Without --code: mails a code and prompts for it (or, without a terminal, prints how to finish). With --code (or "code" in --data): completes.\n' +
    'When the email belongs to another account yours may be merged into it; the new session token is saved.',
  options: {
    email: { type: 'string', required: true, orData: true, describe: 'Email address to add', placeholder: 'EMAIL' },
    'send-only': { type: 'boolean', describe: 'Send the code and exit (step 1)' },
    code: { type: 'string', describe: 'The emailed code (step 2)', placeholder: 'CODE' },
    ...dataOption,
  },
  api: ['POST /api/v2/me/email-codes', 'POST /api/v2/me/email'],
  async run(ctx, args) {
    // The body is --data with the flags over it; a `code` in either completes.
    const body = await withData<{ email: string; code?: string }>(args, { email: args.string('email'), code: args.string('code') })
    requireKeys(body, { email: 'email' })
    const email = String(body.email)
    let code = body.code
    if (code !== undefined && args.flag('send-only')) throw new UsageError('--send-only and --code cannot be combined.')
    const client = ctx.authed()
    if (code === undefined) {
      await ctx.send(client.POST('/api/v2/me/email-codes', { body }))
      if (args.flag('send-only') || !ctx.io.interactive) {
        const next = `sola me add-email --email ${email} --code <code>`
        ctx.print({ sent: true, email, next }, () => `Code sent to ${email}. Finish with:\n  ${next}`)
        return
      }
      ctx.io.err(`Code sent to ${email}.`)
      code = (await ctx.io.prompt('Enter the code: ')).trim()
      if (!code) throw new UsageError('No code entered.')
    }
    const { data } = await ctx.send(client.POST('/api/v2/me/email', { body: { ...body, code } }))
    if (data.merged && data.token) await ctx.session.save(data.token)
    // The new session token is saved, never printed.
    ctx.print({ merged: data.merged, user: data.user, session_saved: Boolean(data.merged && data.token) }, () =>
      data.merged
        ? `Added ${email}: your account was merged into ${userLabel(data.user)}; the new session is saved (profile "${ctx.session.profile}").`
        : `Added ${email} to ${userLabel(data.user)}.`,
    )
  },
}

const groups = op({
  group: 'me',
  name: 'groups',
  describe: 'The groups you are a member of, oldest first.',
  method: 'get',
  path: '/api/v2/me/groups',
  auth: true,
  query: [s('city', 'Only groups in this city'), limit, cursor],
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['handle', 'nickname', 'role', 'city', 'members_count', 'events_count']) + more(d),
})

const invites = op({
  group: 'me',
  name: 'invites',
  describe: 'Your open invites (accept with `sola invite accept ID`).',
  method: 'get',
  path: '/api/v2/me/invites',
  auth: true,
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'group', 'role', 'sender', 'status', 'expires_at'], 'No open invites.'),
})

const following = op({
  group: 'me',
  name: 'following',
  describe: 'Whom you follow, newest first. --target-ids checks a batch of users (comma-separated ids).',
  method: 'get',
  path: '/api/v2/me/following',
  auth: true,
  query: [s('target_ids', 'Only these user ids (comma-separated)'), limit, cursor],
  readable: followList,
})

const feed = op({
  group: 'me',
  name: 'feed',
  describe: 'Your follow feed: upcoming public events that people you follow attend.',
  method: 'get',
  path: '/api/v2/me/feed',
  auth: true,
  query: [s('city', 'Only events of groups in this city'), page, int('limit', 'Page size (at most 50)')],
  readable: (d: { data: { event: { id: string; title: string }; actors: unknown[]; count: number; created_at: string }[] }) =>
    d.data.length === 0
      ? 'Nothing in your feed.'
      : autoTable(
          d.data.map((i) => ({ event: i.event.id, title: i.event.title, people: i.count, who: i.actors, created_at: i.created_at })),
        ) + more(d),
})

// Follow lists show the other side of each follow (the target in "following", the user in "followers").
export function followList(d: { data: { id: string; target_type: string; target: unknown; user: unknown; created_at: string }[] }): string {
  return autoTable(d.data.map((f) => ({ id: f.id, type: f.target_type, target: f.target, created_at: f.created_at })), undefined, 'None.') + more(d)
}

export function followerList(d: { data: { id: string; user: unknown; created_at: string }[] }): string {
  return autoTable(d.data.map((f) => ({ id: f.id, user: f.user, created_at: f.created_at })), undefined, 'No followers.') + more(d)
}

export const meCommands = [get, update, addEmail, groups, invites, following, feed]

// `sola user ...`: other people.
const userGet = op({
  group: 'user',
  name: 'get',
  describe: 'Show a profile by id or handle.',
  method: 'get',
  path: '/api/v2/users/{id}',
  positionals: [{ name: 'id', describe: 'User id or handle' }],
})

const byEmail = op({
  group: 'user',
  name: 'by-email',
  describe: 'Find the account with this exact email (prints None. when there is none).',
  method: 'get',
  path: '/api/v2/users/by-email',
  auth: true,
  query: [s('email', 'Email address', { required: true })],
})

const followers = op({
  group: 'user',
  name: 'followers',
  describe: 'Who follows a user, newest first.',
  method: 'get',
  path: '/api/v2/users/{id}/followers',
  positionals: [{ name: 'id', describe: 'User id or handle' }],
  query: [limit, cursor],
  readable: followerList,
})

const userFollowing = op({
  group: 'user',
  name: 'following',
  describe: 'Whom a user follows, newest first.',
  method: 'get',
  path: '/api/v2/users/{id}/following',
  positionals: [{ name: 'id', describe: 'User id or handle' }],
  query: [limit, cursor],
  readable: followList,
})

const followCounts = op({
  group: 'user',
  name: 'follow-counts',
  describe: "A user's follow counts.",
  method: 'get',
  path: '/api/v2/users/{id}/follow-counts',
  positionals: [{ name: 'id', describe: 'User id or handle' }],
  readable: (d: { followers_count: number; following_count: number }) => kv([['followers', d.followers_count], ['following', d.following_count]]),
})

const userGroups = op({
  group: 'user',
  name: 'groups',
  describe: "A user's groups.",
  method: 'get',
  path: '/api/v2/users/{id}/groups',
  positionals: [{ name: 'id', describe: 'User id or handle' }],
  query: [s('role', 'Only these roles, comma-separated (e.g. owner,manager)')],
  readable: (d: { data: { group: unknown; role: string; joined_at: string }[] }) => autoTable(d.data, ['group', 'role', 'joined_at'], 'No groups.'),
})

const suggestions = op({
  group: 'user',
  name: 'suggestions',
  describe: 'People to follow.',
  method: 'get',
  path: '/api/v2/users/suggestions',
  query: [s('city', 'Prefer people in this city'), list('exclude', 'User ids to leave out (comma-separated)'), page, limit],
  readable: people,
})

const roleCandidates = op({
  group: 'user',
  name: 'role-candidates',
  describe: 'People to pick for an event role (Soda/Surf).',
  method: 'get',
  path: '/api/v2/users/role-candidates',
  auth: true,
  query: [s('keyword', 'Name to look for'), page, limit],
  readable: people,
})

function people(d: { data: unknown[] }): string {
  return autoTable(d.data, ['id', 'handle', 'display_name', 'city'], 'Nobody.') + more(d)
}

export const userCommands = [userGet, byEmail, followers, userFollowing, followCounts, userGroups, suggestions, roleCandidates]

const handleCheck = op({
  group: 'handle',
  name: 'check',
  describe: 'Whether a handle can be taken (users and groups share handles), with alternatives when it cannot.',
  method: 'get',
  path: '/api/v2/handles/{name}',
  positionals: [{ name: 'name', describe: 'The handle to check' }],
  query: [oneOf('for', ['user', 'group'], 'What the handle is for')],
  readable: (d: { name: string; available: boolean; reason: string | null; suggestions: string[] }) =>
    d.available ? `${d.name} is available.` : `${d.name} is not available${d.reason ? ` (${d.reason})` : ''}.${d.suggestions.length ? ` Try: ${d.suggestions.join(', ')}` : ''}`,
})

export const handleCommands = [handleCheck]
