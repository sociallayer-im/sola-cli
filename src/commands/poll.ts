// Group polls (solax docs/api.md "Polls"): single choice, multiple choice or a number in a range.
import type { Args, Command } from '../args.ts'
import { UsageError } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, more } from '../format.ts'
import { cursor, type Field, int, limit, list, oneOf, op, readJson, s, time } from '../op.ts'

const handleArg = { name: 'handle', describe: 'Group handle (or id)' }
const idArg = [{ name: 'id', describe: 'Poll id' }]

// --options: `A,B,C` (titles), or JSON (@FILE) for titles with commas or for keeping options on update by id:
// `["A","B"]` or `[{"id":"...","title":"A"},{"title":"New"}]`. Always the full list.
export function pollOptions(raw: string, flag: string): { id?: string; title: string }[] {
  if (!/^[[{@]/.test(raw)) {
    return raw.split(',').map((t) => t.trim()).filter((t) => t !== '').map((title) => ({ title }))
  }
  const value = readJson(raw, flag)
  if (!Array.isArray(value)) throw new UsageError(`--${flag} must be a JSON array of titles or {id, title} objects.`)
  return value.map((o: unknown) => {
    if (typeof o === 'string') return { title: o }
    if (o !== null && typeof o === 'object' && typeof (o as { title?: unknown }).title === 'string') {
      const { id, title } = o as { id?: unknown; title: string }
      if (id === undefined) return { title }
      if (typeof id !== 'string') throw new UsageError(`--${flag}: an option id must be a string.`)
      return { id, title }
    }
    throw new UsageError(`--${flag}: each option must be a title or an object with a "title".`)
  })
}

// --groups / --teams: ids, comma-separated; `none` clears the list (back to the poll group's members).
export function idsOrNone(raw: string): string[] {
  return raw === 'none' ? [] : raw.split(',').map((x) => x.trim()).filter((x) => x !== '')
}

const pollFields = (create: boolean): Field[] => [
  s('title', 'Title (up to 200 characters)', create ? { required: true } : {}),
  s('content', 'Description'),
  oneOf('poll_type', ['single', 'multiple', 'number'], 'Kind', { flag: 'type' }),
  list('options', 'Choices (2-20): titles A,B,C, or JSON ["A","B"] / [{"id":"..","title":".."}] (the full list)', { parse: pollOptions }),
  int('min_value', 'Number polls: lowest value', { flag: 'min' }),
  int('max_value', 'Number polls: highest value', { flag: 'max' }),
  oneOf('visibility', ['public', 'participants', 'secret'], 'Voters: who and what / who / nobody'),
  oneOf('results', ['always', 'on_vote', 'on_close', 'manager_only'], 'When counts show'),
  time('close_at', 'Deadline (none: no deadline)', { noneIsNull: true }),
  list('eligible_group_ids', 'Only valid members of these groups vote (ids; none: the poll group)', { flag: 'groups', parse: idsOrNone }),
  list('eligible_team_ids', 'Only members of these teams vote (ids; none: the poll group)', { flag: 'teams', parse: idsOrNone }),
]

const tzOption = { timezone: { type: 'string' as const, describe: 'IANA zone a local --close-at time is read in', placeholder: 'TZ' } }

type Poll = { id: string; title: string; closed: boolean; votes_count: number | null; options: { id: string; title: string; votes_count: number | null }[]; my_vote: { option_ids: string[]; value: number | null } | null; min_value: number | null; max_value: number | null; poll_type: string }

export function pollView(p: Poll): string {
  const head = `${p.title} (${p.id}): ${p.poll_type}, ${p.closed ? 'closed' : 'open'}, ${p.votes_count ?? 'hidden'} voters`
  const mine = new Set(p.my_vote?.option_ids ?? [])
  const lines =
    p.poll_type === 'number'
      ? [`  range ${p.min_value ?? '?'}..${p.max_value ?? '?'}${p.my_vote?.value != null ? `, your vote ${p.my_vote.value}` : ''}`]
      : p.options.map((o) => `  ${mine.has(o.id) ? '*' : ' '} ${o.id}  ${o.title}  ${o.votes_count ?? '-'}`)
  return [head, ...lines].join('\n')
}

const pollList = op({
  group: 'poll',
  name: 'list',
  describe: "A page of a group's polls, newest first.",
  method: 'get',
  path: '/api/v2/groups/{handle}/polls',
  positionals: [handleArg],
  query: [oneOf('status', ['open', 'closed'], 'Only open or closed polls'), limit, cursor],
  readable: (d: { data: unknown[]; next_cursor?: string | null }) => autoTable(d.data, ['id', 'title', 'poll_type', 'closed', 'votes_count', 'close_at'], 'No polls.') + more(d),
})

const pollGet = op({ group: 'poll', name: 'get', describe: 'Show a poll as you see it (options with ids, counts if shown, your vote).', method: 'get', path: '/api/v2/polls/{id}', positionals: idArg, readable: pollView })

const pollCreate = op({
  group: 'poll',
  name: 'create',
  describe: "Create a poll in a group (by the group's can_create_poll; managers always).",
  method: 'post',
  path: '/api/v2/groups/{handle}/polls',
  positionals: [handleArg],
  auth: true,
  body: pollFields(true),
  options: tzOption,
  readable: (p: Poll) => `Created poll ${p.title} (${p.id}).`,
  examples: [
    'sola poll create my-meetup --title "Next venue?" --options "Cafe,Library,Park"',
    'sola poll create my-meetup --title "Topics" --type multiple --options \'["AI, ML","Web"]\' --close-at "2026-12-31 18:00" --timezone Asia/Shanghai',
    'sola poll create my-meetup --title "Rate it" --type number --min 1 --max 5 --results on_close',
  ],
})

const pollUpdate = op({
  group: 'poll',
  name: 'update',
  describe: 'Change a poll (its author). --options is the full list: keep an option by its id (JSON), or its votes go.',
  method: 'patch',
  path: '/api/v2/polls/{id}',
  positionals: idArg,
  auth: true,
  body: pollFields(false),
  options: tzOption,
  readable: (p: Poll) => `Updated poll ${p.id}.`,
})

const pollDelete = op({ group: 'poll', name: 'delete', describe: 'Delete a poll (its author or a manager; managers may restore it).', method: 'delete', path: '/api/v2/polls/{id}', positionals: idArg, auth: true, done: (a: Args) => `Deleted poll ${a.positional.id}.` })

// A vote is exactly one of option_id (single), option_ids (multiple: the full set) and value (number).
export function checkVote(body: Record<string, unknown>): void {
  const given = ['option_id', 'option_ids', 'value'].filter((k) => body[k] !== undefined)
  if (given.length !== 1) throw new UsageError('Give exactly one of --option (single choice), --options (multiple choice) and --value (number poll).')
}

const pollVote = op({
  group: 'poll',
  name: 'vote',
  describe: 'Vote, replacing your previous vote. Option ids are in `sola poll get`.',
  method: 'put',
  path: '/api/v2/polls/{id}/vote',
  positionals: idArg,
  auth: true,
  body: [
    s('option_id', 'Single choice: the option id', { flag: 'option' }),
    list('option_ids', 'Multiple choice: every option id you pick', { flag: 'options' }),
    int('value', 'Number poll: your value'),
  ],
  check: checkVote,
  readable: pollView,
  examples: ['sola poll vote POLL --option OPTION', 'sola poll vote POLL --options OPT1,OPT2', 'sola poll vote POLL --value 4'],
})

const pollRetract = op({ group: 'poll', name: 'retract', aliases: ['unvote'], describe: 'Withdraw your vote.', method: 'delete', path: '/api/v2/polls/{id}/vote', positionals: idArg, auth: true, readable: pollView })
const pollClose = op({ group: 'poll', name: 'close', describe: 'Close a poll now, no mail (its author or a manager).', method: 'post', path: '/api/v2/polls/{id}/close', positionals: idArg, auth: true, readable: (p: Poll) => `Closed poll ${p.id}.` })
const pollFlag = op({ group: 'poll', name: 'flag', describe: 'Hide a poll from all but its author and managers (managers).', method: 'post', path: '/api/v2/polls/{id}/flag', positionals: idArg, auth: true, body: [s('reason', 'Reason, shown to the author (up to 500 characters)')], readable: (p: Poll) => `Flagged poll ${p.id}.` })
const pollUnflag = op({ group: 'poll', name: 'unflag', describe: 'Show a flagged poll again (managers).', method: 'delete', path: '/api/v2/polls/{id}/flag', positionals: idArg, auth: true, readable: (p: Poll) => `Unflagged poll ${p.id}.` })
const pollRestore = op({ group: 'poll', name: 'restore', describe: 'Bring back a deleted poll (managers).', method: 'post', path: '/api/v2/polls/{id}/restore', positionals: idArg, auth: true, readable: (p: Poll) => `Restored poll ${p.id}.` })

const pollExport = op({
  group: 'poll',
  name: 'export',
  describe: 'The poll as CSV, printed as is (its author or a manager); --by voter needs who-chose-what access.',
  method: 'get',
  path: '/api/v2/polls/{id}/export',
  positionals: idArg,
  auth: true,
  query: [oneOf('by', ['option', 'voter'], 'Rows per option (default) or per voter')],
  text: true,
  examples: ['sola poll export POLL --by voter > votes.csv'],
})

export const pollCommands: Command<Context>[] = [pollList, pollGet, pollCreate, pollUpdate, pollDelete, pollVote, pollRetract, pollClose, pollFlag, pollUnflag, pollRestore, pollExport]
