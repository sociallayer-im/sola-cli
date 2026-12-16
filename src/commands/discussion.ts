// Discussion (solax docs/api.md "Discussion"): group forum boards, topics and replies, generic comments, stars, and
// the Soda/Surf event discussion and profile posts. Reads are public; writes need a session.
import type { Args, Command } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, more } from '../format.ts'
import { bool, cursor, int, limit, list, oneOf, op, page, s } from '../op.ts'

const handleArg = { name: 'handle', describe: 'Group handle (or id)' }
const idArg = (what: string) => [{ name: 'id', describe: `${what} id` }]
const pages = [page, limit]

type Topic = { id: string; title: string; replies_count?: number; pinned?: boolean; closed?: boolean; flagged?: boolean }

function topicTable(d: { data: unknown[]; next_page?: number | null }): string {
  return autoTable(d.data, ['id', 'title', 'board.name', 'user', 'replies_count', 'last_active_at'], 'No topics.') + more(d)
}

function replyTable(d: { data: unknown[]; next_page?: number | null }): string {
  return autoTable(d.data, ['id', 'user', 'content', 'reply_to_id', 'stars_count', 'created_at'], 'No replies.') + more(d)
}

const topicState = (t: Topic) =>
  [t.pinned && 'pinned', t.closed && 'locked', t.flagged && 'hidden'].filter(Boolean).join(', ') || 'open'

const starred = (d: { starred: boolean; stars_count: number }) => `${d.starred ? 'Starred' : 'Not starred'} (${d.stars_count} stars).`

// Boards
const boardFields = [
  s('slug', 'Lowercase letters, digits and hyphens, unique in the group (default: from the name)'),
  s('summary', 'Summary (up to 500 characters)'),
  int('sort', 'Sort key (higher first)'),
  oneOf('visibility', ['public', 'member', 'team', 'manager'], 'Who sees it'),
  list('team_ids', 'Team visibility: the teams that see it (replaces the list)', { flag: 'teams' }),
  bool('archived', 'Archived (hidden from the default list, no new topics)'),
]

const boardList = op({
  group: 'board',
  name: 'list',
  describe: "The boards of a group's forum you may see.",
  method: 'get',
  path: '/api/v2/groups/{handle}/boards',
  positionals: [handleArg],
  query: [bool('include_archived', 'Include archived boards')],
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'name', 'slug', 'visibility', 'archived', 'topics_count'], 'No boards.'),
})

const boardCreate = op({
  group: 'board',
  name: 'create',
  describe: 'Create a board (group managers).',
  method: 'post',
  path: '/api/v2/groups/{handle}/boards',
  positionals: [handleArg],
  auth: true,
  body: [s('name', 'Name (up to 100 characters)', { required: true }), ...boardFields],
  readable: (b: { id: string; name: string }) => `Created board ${b.name} (${b.id}).`,
  examples: ['sola board create my-meetup --name Announcements --visibility member'],
})

const boardUpdate = op({
  group: 'board',
  name: 'update',
  describe: 'Change a board (group managers); --teams replaces its teams.',
  method: 'patch',
  path: '/api/v2/boards/{id}',
  positionals: idArg('Board'),
  auth: true,
  body: [s('name', 'Name'), ...boardFields],
  readable: (b: { id: string }) => `Updated board ${b.id}.`,
})

const boardDelete = op({
  group: 'board',
  name: 'delete',
  describe: 'Delete a board that never had a topic (group managers; archive it otherwise).',
  method: 'delete',
  path: '/api/v2/boards/{id}',
  positionals: idArg('Board'),
  auth: true,
  done: (a: Args) => `Deleted board ${a.positional.id}.`,
})

// Topics
const postFields = [
  s('content', 'Text'),
  s('content_type', 'Content format (e.g. markdown, html)'),
  s('image_url', 'Cover image URL'),
  list('tags', 'Tags (up to 10)'),
]
const idempotencyKey = s('idempotency_key', 'Retry key (12-100 of A-Z a-z 0-9 _ -): the same request replays the first answer', { flag: 'key' })

const topicList = op({
  group: 'topic',
  name: 'list',
  describe: "A page of a group's topics: pinned first, then last active (or --collection newest|unanswered).",
  method: 'get',
  path: '/api/v2/groups/{handle}/topics',
  positionals: [handleArg],
  query: [
    s('board', 'Board id'),
    s('board_slug', 'Board slug'),
    s('tags', 'Tags (comma-separated)'),
    s('search', 'Search text'),
    s('author', 'Author user id'),
    s('starred_by', 'Topics this user starred (user id)'),
    oneOf('collection', ['newest', 'unanswered'], 'newest: by creation; unanswered: no reply yet'),
    ...pages,
  ],
  readable: topicTable,
})

const topicCreate = op({
  group: 'topic',
  name: 'create',
  aliases: ['post'],
  describe: 'Post a topic in a board.',
  method: 'post',
  path: '/api/v2/boards/{id}/topics',
  positionals: idArg('Board'),
  auth: true,
  body: [s('title', 'Title (up to 200 characters)', { required: true }), ...postFields, idempotencyKey],
  readable: (t: Topic) => `Posted topic ${t.title} (${t.id}).`,
  examples: ['sola topic create BOARD --title "Welcome" --content "Say hi" --tags intro'],
})

const topicGet = op({ group: 'topic', name: 'get', describe: 'Show a topic with its content.', method: 'get', path: '/api/v2/topics/{id}', positionals: idArg('Topic') })

const topicUpdate = op({
  group: 'topic',
  name: 'update',
  describe: 'Change a topic: its author the text, a manager the board (--board, within the group).',
  method: 'patch',
  path: '/api/v2/topics/{id}',
  positionals: idArg('Topic'),
  auth: true,
  body: [s('title', 'Title'), ...postFields, s('board_id', 'Move to this board (managers)', { flag: 'board' })],
  readable: (t: Topic) => `Updated topic ${t.id}.`,
})

const topicDelete = op({
  group: 'topic',
  name: 'delete',
  describe: 'Delete a topic (its author or a manager; managers may restore it).',
  method: 'delete',
  path: '/api/v2/topics/{id}',
  positionals: idArg('Topic'),
  auth: true,
  done: (a: Args) => `Deleted topic ${a.positional.id}.`,
})

function topicAction(name: string, method: 'post' | 'delete', path: '/api/v2/topics/{id}/restore' | '/api/v2/topics/{id}/pin' | '/api/v2/topics/{id}/lock' | '/api/v2/topics/{id}/flag', describe: string, verb: string) {
  return op({
    group: 'topic',
    name,
    describe,
    method,
    path,
    positionals: idArg('Topic'),
    auth: true,
    ...(name === 'flag' ? { body: [s('reason', 'Reason, shown to the author')] } : {}),
    readable: (t: Topic) => `${verb} topic ${t.id} (${topicState(t)}).`,
  })
}

const topicRestore = topicAction('restore', 'post', '/api/v2/topics/{id}/restore', 'Restore a deleted topic (managers).', 'Restored')
const topicPin = topicAction('pin', 'post', '/api/v2/topics/{id}/pin', 'Pin a topic (managers).', 'Pinned')
const topicUnpin = topicAction('unpin', 'delete', '/api/v2/topics/{id}/pin', 'Unpin a topic (managers).', 'Unpinned')
const topicLock = topicAction('lock', 'post', '/api/v2/topics/{id}/lock', 'Lock a topic: no more replies (its author or a manager).', 'Locked')
const topicUnlock = topicAction('unlock', 'delete', '/api/v2/topics/{id}/lock', 'Unlock a topic (its author or a manager; one a manager locked: managers only).', 'Unlocked')
const topicFlag = topicAction('flag', 'post', '/api/v2/topics/{id}/flag', 'Hide a topic from all but its author and managers (managers).', 'Flagged')
const topicUnflag = topicAction('unflag', 'delete', '/api/v2/topics/{id}/flag', 'Show a hidden topic again (managers).', 'Unflagged')

const topicStar = op({ group: 'topic', name: 'star', describe: 'Star a topic (idempotent).', method: 'put', path: '/api/v2/topics/{id}/star', positionals: idArg('Topic'), auth: true, readable: starred })
const topicUnstar = op({ group: 'topic', name: 'unstar', describe: 'Unstar a topic (idempotent).', method: 'delete', path: '/api/v2/topics/{id}/star', positionals: idArg('Topic'), auth: true, readable: starred })

// Replies
const replyList = op({
  group: 'reply',
  name: 'list',
  describe: "A page of a topic's replies, oldest first.",
  method: 'get',
  path: '/api/v2/topics/{id}/replies',
  positionals: idArg('Topic'),
  query: [oneOf('sort', ['oldest', 'newest'], 'Order'), ...pages],
  readable: replyTable,
})

const replyCreate = op({
  group: 'reply',
  name: 'create',
  aliases: ['post'],
  describe: 'Reply to a topic (--reply-to quotes another reply of the same topic).',
  method: 'post',
  path: '/api/v2/topics/{id}/replies',
  positionals: idArg('Topic'),
  auth: true,
  body: [s('content', 'Text', { required: true }), s('content_type', 'Content format'), s('reply_to_id', 'Reply this one quotes', { flag: 'reply-to' })],
  readable: (r: { id: string }) => `Posted reply ${r.id}.`,
})

const replyUpdate = op({
  group: 'reply',
  name: 'update',
  describe: "Change a reply's content (its author, while the topic is not locked).",
  method: 'patch',
  path: '/api/v2/replies/{id}',
  positionals: idArg('Reply'),
  auth: true,
  body: [s('content', 'Text'), s('content_type', 'Content format')],
  readable: (r: { id: string }) => `Updated reply ${r.id}.`,
})

const replyDelete = op({
  group: 'reply',
  name: 'delete',
  describe: 'Delete a reply (its author or a manager; managers may restore it).',
  method: 'delete',
  path: '/api/v2/replies/{id}',
  positionals: idArg('Reply'),
  auth: true,
  done: (a: Args) => `Deleted reply ${a.positional.id}.`,
})

const replyDone = (verb: string) => (r: { id: string }) => `${verb} reply ${r.id}.`
const replyRestore = op({ group: 'reply', name: 'restore', describe: 'Restore a deleted reply (managers).', method: 'post', path: '/api/v2/replies/{id}/restore', positionals: idArg('Reply'), auth: true, readable: replyDone('Restored') })
const replyFlag = op({ group: 'reply', name: 'flag', describe: 'Hide a reply from all but its author and managers (managers).', method: 'post', path: '/api/v2/replies/{id}/flag', positionals: idArg('Reply'), auth: true, body: [s('reason', 'Reason, shown to the author')], readable: replyDone('Flagged') })
const replyUnflag = op({ group: 'reply', name: 'unflag', describe: 'Show a hidden reply again (managers).', method: 'delete', path: '/api/v2/replies/{id}/flag', positionals: idArg('Reply'), auth: true, readable: replyDone('Unflagged') })
const replyStar = op({ group: 'reply', name: 'star', describe: 'Star a reply (idempotent).', method: 'put', path: '/api/v2/replies/{id}/star', positionals: idArg('Reply'), auth: true, readable: starred })
const replyUnstar = op({ group: 'reply', name: 'unstar', describe: 'Unstar a reply (idempotent).', method: 'delete', path: '/api/v2/replies/{id}/star', positionals: idArg('Reply'), auth: true, readable: starred })

// Comments
const commentKinds = ['comment', 'feedback', 'recommendation', 'chat', 'checkin'] as const
const itemTypes = ['Event', 'Group', 'Topic', 'Reply', 'BadgeClass'] as const

const commentList = op({
  group: 'comment',
  name: 'list',
  describe: 'A page of comments of one kind, newest first (by item and/or author).',
  method: 'get',
  path: '/api/v2/comments',
  query: [
    oneOf('kind', commentKinds, 'Kind'),
    oneOf('item_type', itemTypes, 'Item type'),
    s('item_id', 'Item id', { flag: 'item' }),
    s('author', 'Author user id'),
    limit,
    cursor,
  ],
  readable: (d: { data: unknown[]; next_cursor?: string | null }) => autoTable(d.data, ['id', 'kind', 'user', 'content', 'created_at'], 'No comments.') + more(d),
  examples: ['sola comment list --kind feedback --item-type Event --item EVENT'],
})

const commentCreate = op({
  group: 'comment',
  name: 'create',
  aliases: ['add'],
  describe: 'Comment on an event, group, topic or reply (a feedback mails the event owner).',
  method: 'post',
  path: '/api/v2/comments',
  auth: true,
  body: [
    oneOf('kind', commentKinds, 'Kind', { required: true }),
    oneOf('item_type', itemTypes, 'Item type', { required: true }),
    s('item_id', 'Item id', { flag: 'item', required: true }),
    s('content', 'Text'),
    s('content_type', 'Content format'),
  ],
  readable: (c: { id: string }) => `Posted comment ${c.id}.`,
  examples: ['sola comment create --kind comment --item-type Event --item EVENT --content "See you there"'],
})

const commentDelete = op({
  group: 'comment',
  name: 'delete',
  describe: "Remove a comment (its author, the item's managers, platform admins).",
  method: 'delete',
  path: '/api/v2/comments/{id}',
  positionals: idArg('Comment'),
  auth: true,
  done: (a: Args) => `Deleted comment ${a.positional.id}.`,
})

// Events: stars and the Soda/Surf discussion
const eventStar = op({ group: 'event', name: 'star', describe: 'Star an event (idempotent).', method: 'put', path: '/api/v2/events/{id}/star', positionals: idArg('Event'), auth: true, readable: starred })
const eventUnstar = op({ group: 'event', name: 'unstar', describe: 'Unstar an event (idempotent).', method: 'delete', path: '/api/v2/events/{id}/star', positionals: idArg('Event'), auth: true, readable: starred })

const eventDiscussion = op({
  group: 'event',
  name: 'discussion',
  describe: "A page of an event's discussion topics (Soda/Surf).",
  method: 'get',
  path: '/api/v2/events/{id}/discussion',
  positionals: idArg('Event'),
  query: [oneOf('sort', ['active', 'newest'], 'Order'), ...pages],
  readable: topicTable,
})

const eventDiscuss = op({
  group: 'event',
  name: 'discuss',
  describe: "Post in an event's discussion (Soda/Surf); --sync-to-community also lists it in the group's forum.",
  method: 'post',
  path: '/api/v2/events/{id}/discussion',
  positionals: idArg('Event'),
  auth: true,
  body: [
    s('content', 'Text', { required: true }),
    s('title', 'Title'),
    s('image_url', 'Image URL'),
    bool('sync_to_community', "Also list it in the group's forum and your profile (public, published events)"),
    idempotencyKey,
  ],
  readable: (t: Topic) => `Posted topic ${t.id}.`,
})

const userTopics = op({
  group: 'user',
  name: 'topics',
  describe: "A person's topics, newest first (Soda/Surf profile posts).",
  method: 'get',
  path: '/api/v2/users/{id}/topics',
  positionals: idArg('User'),
  query: pages,
  readable: topicTable,
})

export const boardCommands: Command<Context>[] = [boardList, boardCreate, boardUpdate, boardDelete]
export const topicCommands: Command<Context>[] = [
  topicList,
  topicCreate,
  topicGet,
  topicUpdate,
  topicDelete,
  topicRestore,
  topicPin,
  topicUnpin,
  topicLock,
  topicUnlock,
  topicFlag,
  topicUnflag,
  topicStar,
  topicUnstar,
]
export const replyCommands: Command<Context>[] = [replyList, replyCreate, replyUpdate, replyDelete, replyRestore, replyFlag, replyUnflag, replyStar, replyUnstar]
export const commentCommands: Command<Context>[] = [commentList, commentCreate, commentDelete]
export const eventDiscussionCommands: Command<Context>[] = [eventStar, eventUnstar, eventDiscussion, eventDiscuss]
export const userTopicCommands: Command<Context>[] = [userTopics]
