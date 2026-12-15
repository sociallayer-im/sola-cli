// Follows, blocks, search, discover and uploads.
import type { Command } from '../args.ts'
import { UsageError } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, kv, label, more } from '../format.ts'
import { cursor, dataOption, int, limit, oneOf, op, page, s, withData } from '../op.ts'
import { followList } from './me.ts'

const follow: Command<Context> = {
  group: 'follow',
  name: 'add',
  describe: 'Follow a user (--user) or a group (--group). Following again is a no-op.',
  options: {
    user: { type: 'string', describe: 'User id or handle', placeholder: 'USER' },
    group: { type: 'string', describe: 'Group handle or id', placeholder: 'HANDLE' },
    ...dataOption,
  },
  examples: ['sola follow add --user ada', 'sola follow add --group my-meetup'],
  api: ['POST /api/v2/follows'],
  async run(ctx, args) {
    const user = args.string('user')
    const group = args.string('group')
    if (user !== undefined && group !== undefined) throw new UsageError('Give exactly one of --user and --group.')
    const target = user !== undefined ? { target_id: user, target_type: 'user' } : group !== undefined ? { target_id: group, target_type: 'group' } : {}
    const body = await withData<{ target_id: string; target_type: 'user' | 'group' }>(args, target)
    if (body.target_id === undefined) throw new UsageError('Give exactly one of --user and --group (or target_id and target_type in --data).')
    const { data, status } = await ctx.send(ctx.authed().POST('/api/v2/follows', { body }))
    ctx.print(data, () => `${status === 201 ? 'Following' : 'Already following'} ${label(data.target)} (follow ${data.id}).`)
  },
}

const unfollow = op({
  group: 'follow',
  name: 'remove',
  aliases: ['unfollow'],
  describe: 'Unfollow, by the follow id (see `sola follow list`).',
  method: 'delete',
  path: '/api/v2/follows/{id}',
  positionals: [{ name: 'id', describe: 'Follow id' }],
  auth: true,
  done: (a) => `Removed follow ${a.positional.id}.`,
})

const followingList = op({
  group: 'follow',
  name: 'list',
  describe: 'Whom you follow (same as `sola me following`).',
  method: 'get',
  path: '/api/v2/me/following',
  auth: true,
  query: [s('target_ids', 'Only these user ids (comma-separated)'), limit, cursor],
  readable: followList,
})

export const followCommands = [follow, unfollow, followingList]

const blocks = op({
  group: 'block',
  name: 'list',
  describe: 'Your blocks, newest first.',
  method: 'get',
  path: '/api/v2/blocks',
  auth: true,
  query: [limit, cursor],
  readable: (d: { data: { id: string; target_user: unknown; created_at: string }[] }) =>
    autoTable(d.data, ['id', 'target_user', 'created_at'], 'No blocks.') + more(d),
})

const block = op({
  group: 'block',
  name: 'add',
  describe: 'Block a user (also ends follows both ways).',
  method: 'post',
  path: '/api/v2/blocks',
  auth: true,
  body: [s('user_id', 'User id or handle', { flag: 'user', required: true })],
  readable: (d: { id: string; target_user: unknown }) => `Blocked ${label(d.target_user)} (block ${d.id}).`,
})

const unblock = op({
  group: 'block',
  name: 'remove',
  aliases: ['unblock'],
  describe: 'Unblock, by the block id (see `sola block list`).',
  method: 'delete',
  path: '/api/v2/blocks/{id}',
  positionals: [{ name: 'id', describe: 'Block id' }],
  auth: true,
  done: (a) => `Removed block ${a.positional.id}.`,
})

export const blockCommands = [blocks, block, unblock]

function results(d: { counts?: Record<string, number>; events?: unknown[]; groups?: unknown[]; users?: unknown[]; search_id?: string | null }): string {
  const parts: string[] = []
  const sections = [
    ['Events', d.events, ['id', 'title', 'start_time', 'group']],
    ['Groups', d.groups, ['handle', 'nickname', 'city', 'members_count']],
    ['Users', d.users, ['id', 'handle', 'display_name']],
  ] as const
  for (const [title, items, cols] of sections) {
    if (items === undefined) continue
    const count = d.counts?.[title.toLowerCase()]
    parts.push(`${title}${count === undefined ? '' : ` (${count})`}:\n${autoTable(items, [...cols], '  none')}`)
  }
  if (d.search_id) parts.push(`search id: ${d.search_id}`)
  return parts.join('\n\n') + more(d)
}

const search = op({
  group: 'search',
  name: 'all',
  aliases: ['query'],
  describe: 'Search public events (by title), groups and users. Without --type: the first few of each kind.',
  method: 'get',
  path: '/api/v2/search',
  positionals: [{ name: 'keyword', describe: 'Words to look for (at least 2 characters)', query: 'keyword' }],
  query: [oneOf('type', ['all', 'event', 'group', 'user'], 'One kind of result, paged'), s('tab', 'Tab the search page opened on (logged)'), page, int('limit', 'Page size')],
  readable: results,
  examples: ['sola search all coffee', 'sola search all coffee --type event --page 2'],
})

const suggest = op({
  group: 'search',
  name: 'suggest',
  describe: 'Typeahead: up to 5 events, groups and users.',
  method: 'get',
  path: '/api/v2/search/suggest',
  positionals: [{ name: 'keyword', describe: 'Words to look for', query: 'keyword' }],
  readable: (d: { events: unknown[]; groups: unknown[]; users: unknown[] }) => results(d),
})

const click = op({
  group: 'search',
  name: 'click',
  describe: 'Record which result a search led to (only the first click of a search is kept).',
  method: 'post',
  path: '/api/v2/search/click',
  body: [
    s('search_id', 'The `search id` of the search', { required: true }),
    oneOf('type', ['event', 'group', 'user'], 'Kind of result', { required: true }),
    int('position', "The result's place in its list (0-1000)", { required: true }),
  ],
  done: () => 'Recorded.',
})

const discover = op({
  group: 'search',
  name: 'discover',
  describe: 'The discover page: featured groups, pop-up cities, pinned communities and the next public events.',
  method: 'get',
  path: '/api/v2/discover',
  readable: (d: Record<string, unknown[]>) =>
    Object.entries(d)
      .map(([k, v]) => `${k.replaceAll('_', ' ')}:\n${autoTable(v, k === 'events' ? ['id', 'title', 'start_time', 'group'] : ['handle', 'nickname', 'city'], '  none')}`)
      .join('\n\n'),
})

export const searchCommands = [search, suggest, click, discover]

const uploadImage = op({
  group: 'upload',
  name: 'image',
  describe: 'Upload an image (PNG, JPEG, GIF or WebP, at most 10 MB); prints its URL.',
  method: 'post',
  path: '/api/v2/uploads/images',
  auth: true,
  upload: true,
  readable: (d: { url: string }) => d.url,
})

const uploadFile = op({
  group: 'upload',
  name: 'file',
  describe: 'Upload a document or an image (PDF, text, CSV, ZIP, Office, images; at most 10 MB); prints its URL.',
  method: 'post',
  path: '/api/v2/uploads/files',
  auth: true,
  upload: true,
  readable: (d: { url: string; filename: string; size: number }) => `${d.url}\n\n${kv([['filename', d.filename], ['size', d.size]])}`,
})

export const uploadCommands = [uploadImage, uploadFile]

