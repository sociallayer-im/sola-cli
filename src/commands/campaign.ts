// Campaigns (solax docs/api.md "Campaigns"): a titled series of events. Sola: the creator submits and decides
// reviews; Soda/Surf: platform admins review published campaigns. The other model's paths answer 404.
import type { Args, Command } from '../args.ts'
import { UsageError } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, more } from '../format.ts'
import { bool, cursor, type Field, limit, list, oneOf, op, readJson, s } from '../op.ts'

const idArg = [{ name: 'id', describe: 'Campaign id' }]

// --media: image URLs `U1,U2`, or JSON (@FILE) for the API's own `[{"type":"image","url":"..."}]` (or bare URLs).
export function mediaList(raw: string, flag: string): { type: 'image'; url: string }[] {
  if (!/^[[@]/.test(raw)) return raw.split(',').map((u) => u.trim()).filter((u) => u !== '').map((url) => ({ type: 'image', url }))
  const value = readJson(raw, flag)
  if (!Array.isArray(value)) throw new UsageError(`--${flag} must be a JSON array of image URLs or {type, url} objects.`)
  return value.map((m: unknown) => {
    if (typeof m === 'string') return { type: 'image', url: m }
    if (m !== null && typeof m === 'object' && typeof (m as { url?: unknown }).url === 'string') return { type: 'image', url: (m as { url: string }).url }
    throw new UsageError(`--${flag}: each image must be a URL or an object with a "url".`)
  })
}

const campaignFields = (create: boolean): Field[] => [
  s('title', 'Title (up to 200 characters)', create ? { required: true } : {}),
  s('kicker', 'Line above the title (none clears it)', { noneIsNull: true }),
  s('introduction', 'Introduction (required to publish on Soda/Surf; none clears it)', { noneIsNull: true }),
  s('cover_url', 'Cover image URL (default: the first gallery image; none clears it)', { noneIsNull: true }),
  list('media', 'Gallery, up to 12 image URLs: U1,U2 or JSON [{"type":"image","url":".."}] (the full list)', { parse: mediaList }),
  list('resource_links', 'Resource URLs, up to 50 (the full list)'),
  list('event_ids', 'Event ids, in order, up to 200 (the full list)'),
  list('positions', 'The order of the events: every linked event id exactly once'),
  s('group_id', create ? 'Group id (optional on Sola, required on Soda/Surf)' : 'Group id (Sola; the group never changes on Soda/Surf)', { flag: 'group' }),
  oneOf('status', ['draft', 'published', 'archived'], 'Soda/Surf only (Sola: submit and decide set it)'),
]

type Campaign = { id: string; title: string; status: string; round: number | null; review_status: string | null }
type Review = { id: string; campaign_id: string; round: number; status: string }

const campaignLine = (verb: string) => (c: Campaign) => `${verb} campaign ${c.title} (${c.id}): ${c.status}${c.review_status ? `, review ${c.review_status}` : ''}.`
const campaignTable = (d: { data: unknown[]; next_cursor?: string | null }) =>
  autoTable(d.data, ['id', 'title', 'owner', 'group', 'status', 'review_status', 'round', 'created_at'], 'No campaigns.') + more(d)

const campaignList = op({
  group: 'campaign',
  name: 'list',
  describe: 'A page of campaigns, newest first: published ones; --mine (or --owner yourself) also your drafts.',
  method: 'get',
  path: '/api/v2/campaigns',
  query: [s('group', 'Group handle or id'), s('owner', 'Creator id or handle'), bool('mine', 'Your campaigns (signed in)'), s('city', 'A group city (exact)'), limit, cursor],
  readable: campaignTable,
})

const campaignGet = op({ group: 'campaign', name: 'get', describe: 'Show a campaign as you see it.', method: 'get', path: '/api/v2/campaigns/{id}', positionals: idArg })

const campaignCreate = op({
  group: 'campaign',
  name: 'create',
  describe: 'Create a campaign (Sola: anyone signed in, a draft; Soda/Surf: managers of --group).',
  method: 'post',
  path: '/api/v2/campaigns',
  auth: true,
  body: [...campaignFields(true), s('idempotency_key', 'Retry key (12-100 of A-Z a-z 0-9 _ -): a retry with the same body replays the answer', { flag: 'key' })],
  readable: campaignLine('Created'),
  examples: [
    'sola campaign create --title "Weekend series" --event-ids E1,E2 --introduction "Every Saturday"',
    'sola campaign create --title Talks --group GROUP_ID --status published --introduction "..." --event-ids E1 --media https://cdn.example/a.png',
  ],
})

const campaignUpdate = op({
  group: 'campaign',
  name: 'update',
  describe: 'Change a campaign; only the flags given change. Sola: a change while in review opens the next round.',
  method: 'patch',
  path: '/api/v2/campaigns/{id}',
  positionals: idArg,
  auth: true,
  body: campaignFields(false),
  readable: campaignLine('Updated'),
})

const campaignDelete = op({ group: 'campaign', name: 'delete', describe: 'Delete a campaign with its reviews (the events stay).', method: 'delete', path: '/api/v2/campaigns/{id}', positionals: idArg, auth: true, done: (a: Args) => `Deleted campaign ${a.positional.id}.` })

const campaignSubmit = op({ group: 'campaign', name: 'submit', describe: 'Sola: submit a draft or changes-requested campaign for review (its creator).', method: 'post', path: '/api/v2/campaigns/{id}/submit', positionals: idArg, auth: true, readable: campaignLine('Submitted') })

const campaignReviews = op({
  group: 'campaign',
  name: 'reviews',
  describe: "Sola: the reviews of your campaigns, newest first.",
  method: 'get',
  path: '/api/v2/campaign-reviews',
  auth: true,
  query: [oneOf('status', ['pending', 'approved', 'changes_requested', 'superseded'], 'Only reviews in this state'), limit, cursor],
  readable: (d: { data: unknown[]; next_cursor?: string | null }) => autoTable(d.data, ['id', 'campaign_id', 'round', 'status', 'note', 'created_at'], 'No reviews.') + more(d),
})

const campaignDecide = op({
  group: 'campaign',
  name: 'decide',
  describe: "Sola: decide the pending review of a campaign's current round (its creator); approved publishes it.",
  method: 'post',
  path: '/api/v2/campaign-reviews/{id}/decide',
  positionals: [{ name: 'id', describe: 'Review id (from `sola campaign reviews`)' }],
  auth: true,
  body: [oneOf('decision', ['approved', 'changes_requested'], 'The decision', { required: true }), s('note', 'Note (required for changes_requested)')],
  readable: (r: Review) => `Review ${r.id} (round ${r.round}): ${r.status}.`,
  examples: ['sola campaign decide REVIEW --decision changes_requested --note "Add a cover"', 'sola campaign decide REVIEW --decision approved'],
})

const campaignAdminReviews = op({
  group: 'campaign',
  name: 'admin-reviews',
  describe: 'Soda/Surf, platform admins: published campaigns by review state (default pending), newest first.',
  method: 'get',
  path: '/api/v2/admin/campaign-reviews',
  auth: true,
  query: [oneOf('status', ['pending', 'approved', 'rejected'], 'Review state (default pending)'), limit, cursor],
  readable: campaignTable,
})

const campaignAdminReview = op({
  group: 'campaign',
  name: 'admin-review',
  describe: 'Soda/Surf, platform admins: approve or reject a published campaign waiting for review (once).',
  method: 'post',
  path: '/api/v2/admin/campaign-reviews/{id}/review',
  positionals: idArg,
  auth: true,
  body: [oneOf('decision', ['approved', 'rejected'], 'The decision', { required: true }), s('reason', 'Reason, required to reject (up to 1000 characters; shown to the editors)')],
  readable: campaignLine('Reviewed'),
})

export const campaignCommands: Command<Context>[] = [
  campaignList,
  campaignGet,
  campaignCreate,
  campaignUpdate,
  campaignDelete,
  campaignSubmit,
  campaignReviews,
  campaignDecide,
  campaignAdminReviews,
  campaignAdminReview,
]
