import type { Command } from '../args.ts'
import { UsageError, positiveInt } from '../args.ts'
import type { Context } from '../context.ts'
import { dataOption, readData, withData } from '../op.ts'
import { eventView, participantsTable, userLabel } from '../format.ts'
import { assertTimeZone, formatInZone, isLocalTime, toUtc } from '../time.ts'

const idArg = [{ name: 'id', describe: 'Event id' }]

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
    title: { type: 'string', required: true, describe: 'Event title', placeholder: 'TITLE' },
    start: { type: 'string', required: true, describe: 'Start time', placeholder: 'TIME' },
    end: { type: 'string', required: true, describe: 'End time', placeholder: 'TIME' },
    timezone: { type: 'string', describe: "IANA zone the event is shown in (default: the group's)", placeholder: 'TZ' },
    content: { type: 'string', describe: 'Description', placeholder: 'TEXT' },
    max: { type: 'string', describe: 'Maximum participants (positive integer; default unlimited)', placeholder: 'N' },
    ...dataOption,
  },
  examples: [
    'sola event create --group my-meetup --title "Coffee" --start 2026-12-20T10:00:00+08:00 --end 2026-12-20T12:00:00+08:00',
    'sola event create --group my-meetup --title "Coffee" --start "2026-12-20 10:00" --end "2026-12-20 12:00" --timezone Asia/Shanghai --max 20',
  ],
  async run(ctx, args) {
    const handle = args.need('group')
    const start = args.need('start')
    const end = args.need('end')
    const max = positiveInt(args.string('max'), 'max')
    await readData(args.string('data')) // a bad --data is a usage error before any request
    const tzFlag = args.string('timezone')
    const timezone = tzFlag === undefined ? undefined : assertTimeZone(tzFlag)
    // Reject malformed times before any request; local times may still need the group's zone below.
    for (const [flag, value] of [['start', start], ['end', end]] as const) {
      if (!isLocalTime(value) || timezone !== undefined) toUtc(value, timezone, flag)
    }
    const client = ctx.authed()

    let readIn = timezone
    if (readIn === undefined && (isLocalTime(start) || isLocalTime(end))) {
      const { data: group } = await ctx.send(client.GET('/api/v2/groups/{handle}', { params: { path: { handle } } }))
      if (!group.timezone) throw new UsageError(`Group ${handle} has no timezone; pass --timezone or use times with an offset.`)
      readIn = group.timezone
    }
    const body = await withData<{ title: string; start_time: string; end_time: string }>(args, {
      title: args.need('title'),
      start_time: toUtc(start, readIn, 'start'),
      end_time: toUtc(end, readIn, 'end'),
      timezone,
      content: args.string('content'),
      max_participant: max,
    })

    const { data } = await ctx.send(client.POST('/api/v2/groups/{handle}/events', { params: { path: { handle } }, body }))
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

const join: Command<Context> = {
  group: 'event',
  name: 'join',
  api: ['POST /api/v2/events/{id}/registration'],
  aliases: ['register'],
  describe: 'Register yourself for an event (idempotent: joining again shows the existing registration).',
  positionals: idArg,
  async run(ctx, args) {
    const id = args.positional.id ?? ''
    const { data, status } = await ctx.send(ctx.authed().POST('/api/v2/events/{id}/registration', { params: { path: { id } } }))
    ctx.print(data, () =>
      status === 201 ? `Registered for event ${id}: ${data.status}.` : `Already registered for event ${id}: ${data.status}.`,
    )
  },
}

const participants: Command<Context> = {
  group: 'event',
  name: 'participants',
  api: ['GET /api/v2/events/{id}/participants'],
  describe: "List an event's participants (everyone for those who run it, otherwise those attending).",
  positionals: idArg,
  async run(ctx, args) {
    const id = args.positional.id ?? ''
    const { data } = await ctx.send(ctx.client.GET('/api/v2/events/{id}/participants', { params: { path: { id } } }))
    ctx.print(data, () => participantsTable(data.data))
  },
}

const checkin: Command<Context> = {
  group: 'event',
  name: 'checkin',
  api: ['POST /api/v2/events/{id}/participants/{user_id}/check-in'],
  aliases: ['check-in'],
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

export const eventCommands = [create, get, join, participants, checkin]
