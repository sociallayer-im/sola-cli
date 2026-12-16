// Events: create/edit/cancel, listing and search, registration and the participant roster, roles, series.
import type { Args, Command } from '../args.ts'
import { UsageError, positiveInt } from '../args.ts'
import type { Event, EventSummary, Participant, Schemas } from '../api/client.ts'
import type { Context } from '../context.ts'
import { autoTable, eventView, eventsTable, kv, more, participantsTable, userLabel } from '../format.ts'
import { bool, collect, cursor, dataOf, dataOption, type Field, fieldOptions, int, json, limit, list, oneOf, op, requireKeys, s, time, tz } from '../op.ts'
import { assertTimeZone, formatInZone, isLocalTime, toUtc } from '../time.ts'
import { answersField } from './form.ts'

const idArg = [{ name: 'id', describe: 'Event id' }]
const participantArgs = [
  { name: 'id', describe: 'Event id' },
  { name: 'participant_id', describe: 'Registration id (the ID column of `sola event participants`)' },
]

// Event fields beyond title, times, content and size; shared by create, update and series.
const details: Field[] = [
  oneOf('status', ['draft', 'published', 'closed'], 'draft: only editors see it; published (held as pending when the group reviews events)'),
  oneOf('visibility', ['normal', 'open_registration', 'unlisted'], 'Who can find and join it'),
  bool('require_approval', 'Registrations wait for approval'),
  list('tags', 'Tags'),
  list('requirement_tags', 'Requirement tags'),
  s('kind', 'Kind'),
  s('category', 'Category'),
  s('city', 'City'),
  s('image_url', 'Cover image URL (see `sola upload image`)'),
  s('image_note', 'Image shown only to confirmed participants and organizers'),
  s('notes', 'Shown only to confirmed participants and organizers'),
  s('external_url', 'External page'),
  s('meeting_url', 'Online meeting link'),
  bool('pinned', 'Feature the event (group managers)'),
]
const placeFields: Field[] = [
  s('venue_id', 'Venue id (see `sola venue list`)', { flag: 'venue' }),
  s('place_id', 'Saved place id (see `sola place save`)', { flag: 'place' }),
  s('track_id', 'Program (track) id (see `sola track list`)', { flag: 'track' }),
]
const rolesField = json('roles', 'Hosts, co-hosts and speakers: array of {role, user_id|email|group_id, display_name}; on update replaces all')

const create: Command<Context> = {
  group: 'event',
  name: 'create',
  api: ['POST /api/v2/groups/{handle}/events'],
  describe:
    'Create an event in a group you manage.\n' +
    '--start/--end take an ISO time with offset (2026-12-20T19:00:00+08:00, ...Z) or a local time "YYYY-MM-DD HH:mm"\n' +
    'read in --timezone (or, without --timezone, in the group\'s timezone).',
  options: {
    group: { type: 'string', required: true, describe: 'Group handle', placeholder: 'HANDLE' },
    title: { type: 'string', required: true, orData: true, describe: 'Event title', placeholder: 'TITLE' },
    start: { type: 'string', required: true, orData: true, describe: 'Start time', placeholder: 'TIME' },
    end: { type: 'string', required: true, orData: true, describe: 'End time', placeholder: 'TIME' },
    timezone: { type: 'string', describe: "IANA zone the event is shown in (default: the group's)", placeholder: 'TZ' },
    content: { type: 'string', describe: 'Description (markdown)', placeholder: 'TEXT' },
    max: { type: 'string', describe: 'Maximum participants (positive integer; default unlimited)', placeholder: 'N' },
    ...fieldOptions([...details, ...placeFields, rolesField]),
    ...dataOption,
  },
  examples: [
    'sola event create --group my-meetup --title "Coffee" --start 2026-12-20T10:00:00+08:00 --end 2026-12-20T12:00:00+08:00',
    'sola event create --group my-meetup --title "Coffee" --start "2026-12-20 10:00" --end "2026-12-20 12:00" --timezone Asia/Shanghai --max 20',
    'sola event create --group my-meetup --title "Talk" --start "2026-12-20 19:00" --end "2026-12-20 21:00" --status draft --venue 3mloe3vkidht5',
  ],
  async run(ctx, args) {
    const handle = args.need('group')
    const start = args.string('start')
    const end = args.string('end')
    const tzFlag = args.string('timezone')
    const timezone = tzFlag === undefined ? undefined : assertTimeZone(tzFlag)
    // --data with the flags over it; --start/--end are converted below, `start_time`/`end_time` from --data are sent as is.
    const body: Record<string, unknown> = collect([...details, ...placeFields, rolesField], args, await dataOf(args))
    const flags = { title: args.string('title'), start_time: start, end_time: end, timezone, content: args.string('content'), max_participant: positiveInt(args.string('max'), 'max') }
    for (const [k, v] of Object.entries(flags)) if (v !== undefined) body[k] = v
    requireKeys(body, { title: 'title', start_time: 'start', end_time: 'end' })
    const flagTimes = ([['start', start], ['end', end]] as [string, string | undefined][]).filter((t): t is [string, string] => t[1] !== undefined)
    // Local times are read in --timezone, else the body's timezone, else the group's.
    let readIn = timezone ?? (typeof body.timezone === 'string' ? assertTimeZone(body.timezone) : undefined)
    // Reject malformed times before any request; local times may still need the group's zone below.
    for (const [flag, value] of flagTimes) if (!isLocalTime(value) || readIn !== undefined) toUtc(value, readIn, flag)
    const client = ctx.authed()

    if (readIn === undefined && flagTimes.some(([, value]) => isLocalTime(value))) {
      const { data: group } = await ctx.send(client.GET('/api/v2/groups/{handle}', { params: { path: { handle } } }))
      if (!group.timezone) throw new UsageError(`Group ${handle} has no timezone; pass --timezone or use times with an offset.`)
      readIn = group.timezone
    }
    if (start !== undefined) body.start_time = toUtc(start, readIn, 'start')
    if (end !== undefined) body.end_time = toUtc(end, readIn, 'end')

    const { data } = await ctx.send(
      client.POST('/api/v2/groups/{handle}/events', { params: { path: { handle } }, body: body as unknown as { title: string; start_time: string; end_time: string } }),
    )
    ctx.print(data, () => `Created event ${data.id}.\n\n${eventView(data)}`)
  },
}

const get: Command<Context> = {
  group: 'event',
  name: 'get',
  api: ['GET /api/v2/events/{id}'],
  describe: 'Show an event and what you may do with it.',
  positionals: idArg,
  async run(ctx, args) {
    const id = args.positional.id ?? ''
    const { data } = await ctx.send(ctx.client.GET('/api/v2/events/{id}', { params: { path: { id } } }))
    ctx.print(data, () => eventView(data))
  },
}

const update = op({
  group: 'event',
  name: 'update',
  describe:
    'Edit an event; only the fields given change.\n' +
    'Times: ISO with offset, or a local "YYYY-MM-DD HH:mm" read in --timezone (without it, in the event\'s own zone).',
  method: 'patch',
  path: '/api/v2/events/{id}',
  positionals: idArg,
  auth: true,
  body: [
    s('title', 'Title'),
    time('start_time', 'Start time', { flag: 'start', serverLocal: true }),
    time('end_time', 'End time', { flag: 'end', serverLocal: true }),
    tz('timezone', 'IANA zone the event is shown in (also reads local --start/--end)'),
    s('content', 'Description (markdown)'),
    int('max_participant', 'Maximum participants', { flag: 'max' }),
    s('place_id', 'Move to this saved place (see `sola place save`); clear it with --data \'{"place_id":null}\'', { flag: 'place' }),
    ...details,
    rolesField,
  ],
  readable: (e: Event) => `Updated event ${e.id}.\n\n${eventView(e)}`,
  examples: ['sola event update 3mloe3vkidht3 --title "Coffee & code" --start "2026-12-20 10:30"', 'sola event update 3mloe3vkidht3 --status published'],
})

const cancel = op({
  group: 'event',
  name: 'cancel',
  describe: 'Cancel an event (registrants are told).',
  method: 'post',
  path: '/api/v2/events/{id}/cancel',
  positionals: idArg,
  auth: true,
  readable: (e: Event) => `Cancelled event ${e.id} (${e.status}).`,
})

const eventFilters: Field[] = [
  s('group', 'Group handle or id'),
  oneOf('when', ['upcoming', 'past', 'ongoing'], 'Not ended, ended (latest first) or happening now; default all'),
  s('q', 'Words in the title'),
  s('tags', 'Any of these tags (comma-separated)'),
  s('kind', 'Kind'),
  s('category', 'Category'),
  s('city', 'City'),
  bool('pinned', 'Featured events only'),
  bool('skip_recurring', 'Leave out recurring events'),
  s('owner_id', 'Created by this user', { flag: 'owner' }),
  s('attendee_id', 'Attended by this user', { flag: 'attendee' }),
  oneOf('participant_status', ['attending', 'pending', 'waitlisted', 'cancelled'], "With --attendee: the registration's status"),
  s('co_host_id', 'Co-hosted by this user', { flag: 'co-host' }),
  s('agenda_id', 'In this user\'s agenda', { flag: 'agenda' }),
  s('role_name', 'Role holder name'),
  s('role_type', 'Role names (comma-separated)'),
  s('start_date', 'Window: first local date (YYYY-MM-DD)'),
  s('end_date', 'Window: last local date (YYYY-MM-DD)'),
  tz('timezone', 'IANA zone of the date window (default UTC)'),
  bool('overlap', 'Window: events overlapping it (not only starting in it)'),
  limit,
  cursor,
]

const listEvents = op({
  group: 'event',
  name: 'list',
  describe: 'Events listed for you, across groups (filters combine).',
  method: 'get',
  path: '/api/v2/events',
  query: eventFilters,
  readable: (d: { data: EventSummary[]; next_cursor: string | null }) => eventsTable(d.data) + more(d),
  examples: ['sola event list --when upcoming --city Shanghai', 'sola event list --group my-meetup --start-date 2026-12-01 --end-date 2026-12-31 --overlap true'],
})

const days = op({
  group: 'event',
  name: 'days',
  describe: 'The local dates that have listed events in a window (the schedule day strip).',
  method: 'get',
  path: '/api/v2/events/days',
  query: [
    s('start_date', 'First local date (YYYY-MM-DD)', { required: true }),
    s('end_date', 'Last local date (YYYY-MM-DD)', { required: true }),
    s('group', 'Group handle or id'),
    tz('timezone', 'IANA zone the dates are read in'),
    s('tags', 'Any of these tags (comma-separated)'),
    bool('joined', 'Only events you attend'),
    bool('skip_multi_day', 'Leave out events spanning several days'),
    bool('overlap', 'Count every day an event spans'),
  ],
  readable: (d: { days: string[] }) => (d.days.length ? d.days.join('\n') : 'No days with events.'),
})

const tags = op({
  group: 'event',
  name: 'tags',
  describe: 'Tags of publicly discoverable events containing the text, most used first.',
  method: 'get',
  path: '/api/v2/events/tag-suggestions',
  query: [s('q', 'Text the tag contains'), int('limit', 'At most this many (<= 20)')],
  readable: (d: { data: string[] }) => (d.data.length ? d.data.join('\n') : 'No tags.'),
})

const importEvent = op({
  group: 'event',
  name: 'import',
  describe: 'Read an external (Luma) event into fields for `event create` (nothing is created).',
  method: 'post',
  path: '/api/v2/event-imports',
  auth: true,
  body: [s('url', 'A Luma event link (https://luma.com/<slug>)', { required: true })],
})

const calendar = op({
  group: 'event',
  name: 'calendar',
  describe: 'The event as an iCalendar file (printed as is).',
  method: 'get',
  path: '/api/v2/events/{id}/calendar.ics',
  positionals: idArg,
  text: true,
  examples: ['sola event calendar 3mloe3vkidht3 > event.ics'],
})

const activities = op({
  group: 'event',
  name: 'activities',
  describe: "The event's change history, latest first (organizers).",
  method: 'get',
  path: '/api/v2/events/{id}/activities',
  positionals: idArg,
  auth: true,
  query: [
    oneOf('category', ['event', 'registration', 'ticket', 'pricing', 'order', 'payment'], 'Only this kind of change'),
    s('actor_id', 'Only changes by this user', { flag: 'actor' }),
    s('from', 'From this time (ISO)'),
    s('until', 'Until this time (ISO)'),
    cursor,
  ],
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['created_at', 'category', 'action', 'actor_name'], 'No activity.') + more(d),
})

const recipients = op({
  group: 'event',
  name: 'email-recipients',
  describe: 'How many registrants each email audience reaches (organizers).',
  method: 'get',
  path: '/api/v2/events/{id}/email-recipients',
  positionals: idArg,
  auth: true,
})

const email = op({
  group: 'event',
  name: 'email',
  describe: "Email the event's registrants (organizers). --test true sends only to your own email.",
  method: 'post',
  path: '/api/v2/events/{id}/emails',
  positionals: idArg,
  auth: true,
  body: [
    s('subject', 'Subject', { required: true }),
    s('content', 'Plain-text body', { required: true }),
    list('audiences', 'Comma-separated audiences: attending, pending, waitlisted (default attending; see `sola event email-recipients`)'),
    bool('test', 'Send only to your own verified email (a preview)'),
  ],
  readable: (d: { sent_count: number; test: boolean }) => `${d.test ? 'Preview sent' : 'Sent'} to ${d.sent_count} recipient(s).`,
})

const track = op({
  group: 'event',
  name: 'track',
  describe: 'Move an event into a program (track), or out of any with --track none.',
  method: 'put',
  path: '/api/v2/events/{id}/track',
  positionals: idArg,
  auth: true,
  body: [s('track_id', 'Track id, or "none" to take it out of any track', { flag: 'track', required: true, noneIsNull: true })],
  readable: (e: Event) => `Event ${e.id} moved.`,
})

const joinFields = [
  s('message', 'A note to the organizers'),
  oneOf('status', ['attending', 'maybe'], 'maybe: no seat, not on the public roster (default attending)'),
  answersField("Answers to the event's application form"),
]

const join: Command<Context> = {
  group: 'event',
  name: 'join',
  aliases: ['register'],
  api: ['POST /api/v2/events/{id}/registration'],
  describe: 'Register yourself for an event (idempotent: joining again shows the existing registration).',
  positionals: idArg,
  options: {
    ...fieldOptions(joinFields),
    ...dataOption,
  },
  async run(ctx, args) {
    const id = args.positional.id ?? ''
    const body = collect(joinFields, args, await dataOf(args)) as Schemas['RegistrationRequest']
    const { data, status } = await ctx.send(ctx.authed().POST('/api/v2/events/{id}/registration', { params: { path: { id } }, body }))
    ctx.print(data, () =>
      status === 201 ? `Registered for event ${id}: ${data.status} (registration ${data.id}).` : `Already registered for event ${id}: ${data.status} (registration ${data.id}).`,
    )
  },
}

const participants = op({
  group: 'event',
  name: 'participants',
  describe: "List an event's participants (everyone for those who run it, otherwise those attending).",
  method: 'get',
  path: '/api/v2/events/{id}/participants',
  positionals: idArg,
  query: [
    oneOf('status', ['all', 'attending', 'pending', 'awaiting_payment', 'waitlisted', 'declined', 'maybe', 'cancelled'], 'Only this status (organizers)'),
    bool('include_email', 'Include emails (organizers)'),
  ],
  readable: (d: { data: Participant[] }, args) => participantsTable(d.data, /^(true|yes)$/i.test(args.string('include-email') ?? '')),
})

const checkin: Command<Context> = {
  group: 'event',
  name: 'checkin',
  aliases: ['check-in'],
  api: ['POST /api/v2/events/{id}/participants/{user_id}/check-in'],
  describe: 'Check a registered participant in (event organizers; idempotent).',
  positionals: idArg,
  options: {
    user: { type: 'string', required: true, describe: "The participant's user id (see `sola event participants`)", placeholder: 'USER_ID' },
  },
  examples: ['sola event checkin 3mloe3vkidht3 --user 3mloe3vkidht4'],
  async run(ctx, args) {
    const id = args.positional.id ?? ''
    const user_id = args.need('user')
    const { data } = await ctx.send(
      ctx.authed().POST('/api/v2/events/{id}/participants/{user_id}/check-in', { params: { path: { id, user_id } } }),
    )
    const at = data.checked_in_at ? ` at ${formatInZone(data.checked_in_at, null)}` : ''
    ctx.print(data, () => `Checked in ${userLabel(data.user)}${at}.`)
  },
}

const teamCheckin = op({
  group: 'event',
  name: 'team-checkin',
  describe: 'Check in an event team member (Soda/Surf; owner or role holders; idempotent).',
  method: 'post',
  path: '/api/v2/events/{id}/team/{user_id}/check-in',
  positionals: [{ name: 'id', describe: 'Event id' }, { name: 'user_id', describe: "The team member's user id" }],
  auth: true,
})

const reviewed = (verb: string) => (p: Participant) => `${verb} ${userLabel(p.user)}: ${p.status}.`

const approve = op({
  group: 'event',
  name: 'approve',
  describe: 'Approve an application (organizers).',
  method: 'post',
  path: '/api/v2/events/{id}/participants/{participant_id}/approve',
  positionals: participantArgs,
  auth: true,
  readable: reviewed('Approved'),
})

const reject = op({
  group: 'event',
  name: 'reject',
  describe: 'Reject an application or a waitlisted registration (organizers); --reason is mailed to them.',
  method: 'post',
  path: '/api/v2/events/{id}/participants/{participant_id}/reject',
  positionals: participantArgs,
  auth: true,
  body: [s('reason', 'Mailed to the registrant')],
  readable: reviewed('Rejected'),
})

const withdraw = op({
  group: 'event',
  name: 'withdraw',
  aliases: ['remove-participant'],
  describe: 'Withdraw your registration, or remove anyone\'s (organizers). It becomes cancelled.',
  method: 'delete',
  path: '/api/v2/events/{id}/participants/{participant_id}',
  positionals: participantArgs,
  auth: true,
  readable: reviewed('Withdrew'),
})

const rsvp = op({
  group: 'event',
  name: 'rsvp',
  describe: 'Change your own registration: attending, maybe or cancelled.',
  method: 'patch',
  path: '/api/v2/events/{id}/participants/{participant_id}',
  positionals: participantArgs,
  auth: true,
  body: [
    oneOf('status', ['attending', 'maybe', 'cancelled'], 'New status', { required: true }),
    answersField("Re-joining: answers to the event's application form (omitted: your saved answers must cover every required question)"),
  ],
  readable: (p: Participant) => `Your registration is ${p.status}.`,
})

export const eventCommands: Command<Context>[] = [
  listEvents,
  create,
  get,
  update,
  cancel,
  days,
  tags,
  importEvent,
  calendar,
  activities,
  recipients,
  email,
  track,
  join,
  rsvp,
  participants,
  approve,
  reject,
  withdraw,
  checkin,
  teamCheckin,
]

// `sola event-role ...`: hosts, co-hosts, speakers and judges.
const roleKinds = ['group_host', 'custom_host', 'co_host', 'speaker', 'judge'] as const
const roleArgs = [{ name: 'id', describe: 'Event id' }, { name: 'role_id', describe: 'Role id (see `sola event-role list`)' }]

const roleList = op({
  group: 'event-role',
  name: 'list',
  describe: "The event's hosts, co-hosts, speakers and judges.",
  method: 'get',
  path: '/api/v2/events/{id}/roles',
  positionals: idArg,
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'role', 'display_name', 'user', 'group', 'email'], 'No roles.'),
})

const roleAdd = op({
  group: 'event-role',
  name: 'add',
  describe: 'Add a role: an account (--user), a group (--group-id), or someone by --email or just a --name.',
  method: 'post',
  path: '/api/v2/events/{id}/roles',
  positionals: idArg,
  auth: true,
  body: [
    oneOf('role', roleKinds, 'Kind of role', { required: true }),
    s('user_id', 'An account (user id)', { flag: 'user' }),
    s('group_id', 'A group id (shown as host)'),
    s('email', 'Invite by email'),
    s('display_name', 'Name shown', { flag: 'name' }),
    s('image_url', 'Image URL'),
  ],
  readable: (r: { id: string; role: string }) => `Added ${r.role} (role ${r.id}).`,
  examples: ['sola event-role add 3mloe3vkidht3 --role speaker --user 3mloe3vkidht4', 'sola event-role add 3mloe3vkidht3 --role co_host --email ada@example.com'],
})

const roleUpdate = op({
  group: 'event-role',
  name: 'update',
  describe: "Change a role's kind, name or image.",
  method: 'patch',
  path: '/api/v2/events/{id}/roles/{role_id}',
  positionals: roleArgs,
  auth: true,
  body: [oneOf('role', roleKinds, 'Kind of role'), s('display_name', 'Name shown', { flag: 'name' }), s('image_url', 'Image URL')],
})

const roleRemove = op({
  group: 'event-role',
  name: 'remove',
  describe: 'Remove a role.',
  method: 'delete',
  path: '/api/v2/events/{id}/roles/{role_id}',
  positionals: roleArgs,
  auth: true,
  done: (a: Args) => `Removed role ${a.positional.role_id}.`,
})

export const eventRoleCommands = [roleList, roleAdd, roleUpdate, roleRemove]

// `sola series ...`: recurring events.
const seriesCreate = op({
  group: 'series',
  name: 'create',
  describe:
    'Create a recurring series: --count events, one every --interval, the first at --start/--end.\n' +
    'Times: ISO with offset, or a local "YYYY-MM-DD HH:mm" read in --timezone (without it, in the group\'s zone).',
  method: 'post',
  path: '/api/v2/groups/{handle}/event-series',
  positionals: [{ name: 'handle', describe: 'Group handle (or id)' }],
  auth: true,
  body: [
    s('title', 'Title', { required: true }),
    time('start_time', 'First start', { flag: 'start', required: true, serverLocal: true }),
    time('end_time', 'First end', { flag: 'end', required: true, serverLocal: true }),
    oneOf('interval', ['day', 'week', 'month'], 'Repeat every', { required: true }),
    int('event_count', 'Number of events', { flag: 'count', required: true }),
    tz('timezone', 'IANA zone (default: the group\'s)'),
    s('content', 'Description (markdown)'),
    int('max_participant', 'Maximum participants', { flag: 'max' }),
    // A series is created as draft or published (not closed), and cannot be pinned.
    ...details.filter((f) => f.key !== 'pinned').map((f) => (f.key === 'status' ? oneOf('status', ['draft', 'published'], 'draft: only editors see the events; published (held as pending when the group reviews events)') : f)),
  ],
  readable: series,
  examples: ['sola series create my-meetup --title "Weekly coffee" --start "2027-01-05 10:00" --end "2027-01-05 11:00" --interval week --count 8'],
})

function series(d: { id: string; interval: string; event_count: number; events: EventSummary[] }): string {
  return `${kv([['series', d.id], ['every', d.interval], ['events', d.event_count]])}\n\n${eventsTable(d.events)}`
}

const seriesGet = op({
  group: 'series',
  name: 'get',
  describe: 'A series and its occurrences you may see.',
  method: 'get',
  path: '/api/v2/event-series/{id}',
  positionals: [{ name: 'id', describe: 'Series id (`series_id` of its events)' }],
  readable: series,
})

const seriesUpdate = op({
  group: 'series',
  name: 'update',
  describe: 'Edit every occurrence, or --from one occurrence on. Move times with --start-shift/--end-shift (seconds).',
  method: 'patch',
  path: '/api/v2/event-series/{id}',
  positionals: [{ name: 'id', describe: 'Series id' }],
  auth: true,
  body: [
    s('from_event_id', 'Change this occurrence and the later ones only (default: all)', { flag: 'from' }),
    s('title', 'Title'),
    int('start_time_shift', "Seconds to move each occurrence's start", { flag: 'start-shift' }),
    int('end_time_shift', "Seconds to move each occurrence's end", { flag: 'end-shift' }),
    tz('timezone', 'IANA zone'),
    s('content', 'Description (markdown)'),
    int('max_participant', 'Maximum participants', { flag: 'max' }),
    ...details,
  ],
  readable: (d: { data: EventSummary[] }) => `Updated ${d.data.length} event(s).\n\n${eventsTable(d.data)}`,
})

const seriesCancel = op({
  group: 'series',
  name: 'cancel',
  describe: 'Cancel every occurrence, or --from one occurrence on.',
  method: 'post',
  path: '/api/v2/event-series/{id}/cancel',
  positionals: [{ name: 'id', describe: 'Series id' }],
  auth: true,
  body: [s('from_event_id', 'Cancel this occurrence and the later ones only (default: all)', { flag: 'from' })],
  readable: (d: { cancelled: number }) => `Cancelled ${d.cancelled} event(s).`,
})

export const seriesCommands = [seriesCreate, seriesGet, seriesUpdate, seriesCancel]

// Your registrations and team events (`sola me ...`).
const registrations = op({
  group: 'me',
  name: 'registrations',
  describe: 'Your registrations.',
  method: 'get',
  path: '/api/v2/me/registrations',
  auth: true,
})

const registration = op({
  group: 'me',
  name: 'registration',
  describe: 'One of your registrations.',
  method: 'get',
  path: '/api/v2/me/registrations/{id}',
  positionals: [{ name: 'id', describe: 'Registration id' }],
  auth: true,
})

const teamEvents = op({
  group: 'me',
  name: 'team-events',
  describe: 'Events you are on the team of.',
  method: 'get',
  path: '/api/v2/me/team-events',
  auth: true,
})

export const myEventCommands = [registrations, registration, teamEvents]
