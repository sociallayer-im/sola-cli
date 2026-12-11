import {
  listCampaigns, getCampaign, createCampaign, updateCampaign, deleteCampaign, submitCampaign,
  listReviews, decideReview,
} from '../api-social.js'
import { handleError, splitList } from '../utils.js'

export const command = 'campaign <subcommand>'
export const describe = 'Campaigns: a curated page of events with an introduction. Published ones are public; the owner drafts, submits for review, and decides the review (approved publishes it when at least one of its events is published). Writes require auth and ownership.'

const out = (v) => console.log(JSON.stringify(v, null, 2))
const idOpt = (y) => y.option('id', { type: 'string', demandOption: true, describe: 'Campaign id' })

const fieldOptions = (y) => y
  .option('group-id', { type: 'string', describe: 'Group TSID' })
  .option('title', { type: 'string', describe: 'Title' })
  .option('kicker', { type: 'string', describe: 'Short line above the title' })
  .option('introduction', { type: 'string', describe: 'Introduction (Markdown)' })
  .option('featured-image-url', { type: 'string', describe: 'Cover image URL' })
  .option('event-ids', { type: 'string', describe: 'Comma-separated event ids (published or pending events)' })
  .option('resource-links', { type: 'string', describe: 'Comma-separated resource URLs' })

const fields = (argv) => ({
  group_id: argv['group-id'], title: argv.title, kicker: argv.kicker, introduction: argv.introduction,
  featured_image_url: argv['featured-image-url'], event_ids: splitList(argv['event-ids']),
  resource_links: splitList(argv['resource-links']),
})

export function builder(yargs) {
  return yargs
    .command(
      'list',
      'Published campaigns (paginated). With --owner set to yourself (signed in), also your drafts.',
      (y) => y
        .option('owner', { type: 'string', describe: 'Owner TSID or username' })
        .option('group-id', { type: 'string', describe: 'Group TSID' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
      handleError(async (argv) => out(await listCampaigns({ owner_id: argv.owner, group_id: argv['group-id'], page: argv.page, limit: argv.limit })))
    )
    .command('get', 'One campaign (published, or yours).', idOpt, handleError(async (argv) => out(await getCampaign(argv.id))))
    .command(
      'create',
      'Create a draft campaign. Requires auth.',
      (y) => fieldOptions(y).demandOption(['title']),
      handleError(async (argv) => out(await createCampaign(fields(argv))))
    )
    .command(
      'update',
      'Edit your campaign. Editing one in review starts a new round and supersedes its pending review.',
      (y) => fieldOptions(idOpt(y)),
      handleError(async (argv) => out(await updateCampaign(argv.id, fields(argv))))
    )
    .command(
      'delete',
      'Delete your campaign.',
      idOpt,
      handleError(async (argv) => {
        await deleteCampaign(argv.id)
        out({ result: 'deleted' })
      })
    )
    .command('submit', 'Submit a draft (or changes_requested) campaign for review.', idOpt, handleError(async (argv) => out(await submitCampaign(argv.id))))
    .command(
      'reviews',
      'Reviews of campaigns you own, newest first (paginated).',
      (y) => y
        .option('status', { type: 'string', choices: ['pending', 'approved', 'changes_requested', 'superseded'] })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
      handleError(async (argv) => out(await listReviews({ status: argv.status, page: argv.page, limit: argv.limit })))
    )
    .command(
      'decide',
      'Decide a pending review of the campaign\'s current round. approved publishes it (or falls back to changes_requested if none of its events is published).',
      (y) => y
        .option('review', { type: 'string', demandOption: true, describe: 'Review id (from `campaign reviews`)' })
        .option('decision', { type: 'string', demandOption: true, choices: ['approved', 'changes_requested'] })
        .option('note', { type: 'string', describe: 'Required for changes_requested' }),
      handleError(async (argv) => out(await decideReview(argv.review, { decision: argv.decision, note: argv.note })))
    )
    .demandCommand(1, 'Specify a subcommand')
}
