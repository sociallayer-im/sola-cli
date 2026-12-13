import type { Command } from '../args.ts'
import type { Context } from '../context.ts'
import { eventsTable, groupView } from '../format.ts'
import { assertTimeZone } from '../time.ts'

const create: Command<Context> = {
  group: 'group',
  name: 'create',
  describe: 'Create a group; you become its owner.',
  options: {
    handle: { type: 'string', required: true, describe: 'Unique handle: 6-20 lowercase letters, digits and hyphens', placeholder: 'HANDLE' },
    name: { type: 'string', describe: 'Display name (the API field `nickname`)', placeholder: 'NAME' },
    timezone: { type: 'string', describe: 'IANA zone events default to, e.g. Asia/Shanghai', placeholder: 'TZ' },
  },
  examples: ['sola group create --handle my-meetup --name "My Meetup" --timezone Asia/Shanghai'],
  async run(ctx, args) {
    const name = args.string('name')
    const timezone = args.string('timezone')
    const body: { handle: string; nickname?: string; timezone?: string } = { handle: args.need('handle') }
    if (name !== undefined) body.nickname = name
    if (timezone !== undefined) body.timezone = assertTimeZone(timezone)
    const { data } = await ctx.send(ctx.authed().POST('/api/v2/groups', { body }))
    ctx.print(data, () => `Created group ${data.handle}.\n\n${groupView(data)}`)
  },
}

const get: Command<Context> = {
  group: 'group',
  name: 'get',
  describe: 'Show a group (and your role in it when signed in).',
  positionals: [{ name: 'handle', describe: 'Group handle' }],
  examples: ['sola group get my-meetup'],
  async run(ctx, args) {
    const handle = args.positional.handle ?? ''
    const { data } = await ctx.send(ctx.client.GET('/api/v2/groups/{handle}', { params: { path: { handle } } }))
    ctx.print(data, () => groupView(data))
  },
}

const events: Command<Context> = {
  group: 'group',
  name: 'events',
  describe: "List a group's events as visible to you.",
  positionals: [{ name: 'handle', describe: 'Group handle' }],
  examples: ['sola group events my-meetup', 'sola group events my-meetup --json | jq -r ".data[].id"'],
  async run(ctx, args) {
    const handle = args.positional.handle ?? ''
    const { data } = await ctx.send(ctx.client.GET('/api/v2/groups/{handle}/events', { params: { path: { handle } } }))
    ctx.print(data, () => eventsTable(data.data))
  },
}

export const groupCommands = [create, get, events]
