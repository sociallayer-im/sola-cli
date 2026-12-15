import type { EventSummary, Group } from '../api/client.ts'
import type { Context } from '../context.ts'
import type { Command } from '../args.ts'
import { autoTable, eventsTable, groupView, more } from '../format.ts'
import { bool, cursor, type Field, json, limit, list, num, oneOf, op, s, tz } from '../op.ts'
import { followerList } from './me.ts'

const handleArg = [{ name: 'handle', describe: 'Group handle (or id)' }]
const who = ['everyone', 'member', 'manager'] as const
const whoTicket = ['everyone', 'member', 'manager', 'ticket'] as const

// Settings shared by `group create` and `group update`.
const settings: Field[] = [
  s('nickname', 'Display name (the API field `nickname`)', { flag: 'name' }),
  tz('timezone', 'IANA zone events default to, e.g. Asia/Shanghai'),
  s('bio', 'About the group'),
  s('image_url', 'Avatar URL (see `sola upload image`)'),
  s('city', 'City (from `sola group cities`)'),
  s('location', 'Pop-up city: where'),
  num('latitude', 'Latitude'),
  num('longitude', 'Longitude'),
  s('start_date', 'Pop-up city: first day (YYYY-MM-DD)'),
  s('end_date', 'Pop-up city: last day (YYYY-MM-DD)'),
  s('parent_id', 'Parent group id (one you manage)'),
  list('tags', "The group's tags (pin, top, featured: platform admins only)"),
  list('event_tags', 'Tags event creators pick from'),
  s('featured_image_url', 'Pop-up city cover image URL'),
  s('banner_image_url', 'Event-home banner image URL'),
  s('banner_link_url', 'Event-home banner link'),
  s('home_banner', 'Group home banner image URL'),
  s('home_banner_link', 'Group home banner link'),
  oneOf('can_publish_event', whoTicket, 'Who may publish events'),
  oneOf('can_join_event', whoTicket, 'Who may register for events'),
  oneOf('can_view_event', who, "Who may see the group's events"),
  oneOf('can_view_social_profile', who, 'Who may read community cards'),
  oneOf('can_post_topic', who, 'Who may post in discussions'),
  oneOf('can_create_poll', who, 'Who may create polls'),
  oneOf('can_create_hackathon', who, 'Who may create hackathons'),
  bool('require_event_approval', "Members' events wait for a manager"),
  bool('map_enabled', 'Map enabled'),
  bool('discussion_enabled', 'Discussion enabled'),
  bool('poll_enabled', 'Polls enabled'),
  bool('hackathon_enabled', 'Hackathons enabled'),
  bool('social_profile_enabled', 'Community cards enabled'),
  s('social_profile_intro', 'Community cards intro'),
  bool('community_projects_enabled', 'Community projects enabled'),
  s('community_projects_intro', 'Community projects intro'),
  bool('self_service_ticket_refunds', 'Self-service ticket refunds'),
  json('social_links', 'Object of social links'),
]

const create = op({
  group: 'group',
  name: 'create',
  describe: 'Create a group; you become its owner.',
  method: 'post',
  path: '/api/v2/groups',
  auth: true,
  body: [
    s('handle', 'Unique handle: 6-20 lowercase letters, digits and hyphens', { required: true }),
    ...settings,
    list('managers', 'User ids made managers at once (Soda/Surf; at most 10)'),
  ],
  readable: (g: Group) => `Created group ${g.handle}.\n\n${groupView(g)}`,
  examples: ['sola group create --handle my-meetup --name "My Meetup" --timezone Asia/Shanghai'],
})

const get = op({
  group: 'group',
  name: 'get',
  describe: 'Show a group (and your role in it when signed in).',
  method: 'get',
  path: '/api/v2/groups/{handle}',
  positionals: handleArg,
  readable: groupView,
  examples: ['sola group get my-meetup'],
})

const update = op({
  group: 'group',
  name: 'update',
  describe: "Change a group's settings (group managers, platform admins); only the fields given change.",
  method: 'patch',
  path: '/api/v2/groups/{handle}',
  positionals: handleArg,
  auth: true,
  body: settings,
  readable: (g: Group) => `Updated group ${g.handle}.\n\n${groupView(g)}`,
  examples: ['sola group update my-meetup --name "My Meetup" --can-join-event member'],
})

const remove = op({
  group: 'group',
  name: 'delete',
  describe: 'Delete a group for good, with its events (the owner only; not a frozen group).',
  method: 'delete',
  path: '/api/v2/groups/{handle}',
  positionals: handleArg,
  auth: true,
  done: (a) => `Deleted group ${a.positional.handle}.`,
})

const directory = op({
  group: 'group',
  name: 'list',
  describe: 'The group directory: groups that are not frozen, oldest first.',
  method: 'get',
  path: '/api/v2/groups',
  query: [
    s('tags', 'Any of these tags (comma-separated)'),
    s('exclude_tags', 'None of these tags (comma-separated)'),
    s('city', 'Only this city'),
    oneOf('purpose', ['event', 'post', 'campaign'], 'Group purpose'),
    limit,
    cursor,
  ],
  readable: groupCards,
})

function groupCards(d: { data: unknown[] }): string {
  return autoTable(d.data, ['handle', 'nickname', 'city', 'members_count', 'events_count'], 'No groups.') + more(d)
}

const events = op({
  group: 'group',
  name: 'events',
  describe: "List a group's events as visible to you.",
  method: 'get',
  path: '/api/v2/groups/{handle}/events',
  positionals: handleArg,
  query: [oneOf('when', ['upcoming', 'past'], 'Not ended (default) or ended'), limit, cursor],
  readable: (d: { data: EventSummary[]; next_cursor: string | null }) => eventsTable(d.data) + more(d),
  examples: ['sola group events my-meetup', 'sola group events my-meetup --json | jq -r ".data[].id"'],
})

const deletedEvents = op({
  group: 'group',
  name: 'deleted-events',
  describe: "The group's deleted events, latest first (group managers).",
  method: 'get',
  path: '/api/v2/groups/{handle}/deleted-events',
  positionals: handleArg,
  auth: true,
  query: [cursor],
})

const calendar = op({
  group: 'group',
  name: 'calendar',
  describe: "The group's public events as iCalendar (printed as is; subscribe to the URL with webcal://).",
  method: 'get',
  path: '/api/v2/groups/{handle}/calendar.ics',
  positionals: handleArg,
  text: true,
  examples: ['sola group calendar my-meetup > my-meetup.ics'],
})

const email = op({
  group: 'group',
  name: 'email',
  describe: "Email the group's members (group managers). --test-recipient sends a preview to one address only.",
  method: 'post',
  path: '/api/v2/groups/{handle}/emails',
  positionals: handleArg,
  auth: true,
  body: [
    s('subject', 'Subject', { required: true }),
    s('content', 'Plain-text body', { required: true }),
    s('test_recipient', 'Send only to this address (a preview)'),
  ],
  readable: (d: { sent_count: number; test: boolean }) => `${d.test ? 'Preview sent' : 'Sent'} to ${d.sent_count} recipient(s).`,
})

const followers = op({
  group: 'group',
  name: 'followers',
  describe: 'Who follows a group, newest first.',
  method: 'get',
  path: '/api/v2/groups/{handle}/followers',
  positionals: handleArg,
  query: [limit, cursor],
  readable: followerList,
})

const freeze = op({
  group: 'group',
  name: 'freeze',
  describe: 'Freeze (archive) a group: the owner or a platform admin.',
  method: 'post',
  path: '/api/v2/groups/{handle}/freeze',
  positionals: handleArg,
  auth: true,
  readable: (g: Group) => `Froze group ${g.handle}.`,
})

const unfreeze = op({
  group: 'group',
  name: 'unfreeze',
  describe: 'Unfreeze a group (platform admins).',
  method: 'delete',
  path: '/api/v2/groups/{handle}/freeze',
  positionals: handleArg,
  auth: true,
  readable: (g: Group) => `Unfroze group ${g.handle}.`,
})

const transfer = op({
  group: 'group',
  name: 'transfer',
  describe: 'Hand the group to a member: they become owner, you (the owner) a manager.',
  method: 'post',
  path: '/api/v2/groups/{handle}/owner-transfer',
  positionals: handleArg,
  auth: true,
  body: [s('user_id', "The new owner's user id", { flag: 'user', required: true })],
  readable: (g: Group) => `Transferred ${g.handle}.\n\n${groupView(g)}`,
})

const cities = op({
  group: 'group',
  name: 'cities',
  describe: 'The city list groups pick from (Soda/Surf).',
  method: 'get',
  path: '/api/v2/cities',
})

const popupCities = op({
  group: 'group',
  name: 'popup-cities',
  describe: 'The pop-up cities: groups tagged `top` and not hidden or frozen, latest first.',
  method: 'get',
  path: '/api/v2/popup-cities',
  readable: groupCards,
})

const popupRequests = op({
  group: 'group',
  name: 'popup-requests',
  describe: 'Pending pop-up city requests, oldest first (platform admins).',
  method: 'get',
  path: '/api/v2/popup-city-requests',
  auth: true,
  readable: groupCards,
})

const popupReview = op({
  group: 'group',
  name: 'popup-review',
  describe: "Approve (adds `top`) or reject a group's pop-up city request (platform admins).",
  method: 'post',
  path: '/api/v2/groups/{handle}/popup-city-review',
  positionals: handleArg,
  auth: true,
  body: [oneOf('decision', ['approve', 'reject'], 'The decision', { required: true })],
  readable: (g: Group) => `${g.handle}: pop-up city ${g.popup_city_status ?? 'reviewed'}.`,
})

export const groupCommands: Command<Context>[] = [
  directory,
  create,
  get,
  update,
  remove,
  events,
  deletedEvents,
  calendar,
  email,
  followers,
  freeze,
  unfreeze,
  transfer,
  cities,
  popupCities,
  popupRequests,
  popupReview,
]
