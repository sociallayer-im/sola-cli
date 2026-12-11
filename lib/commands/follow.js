import { listFollows, followFeed, follow, unfollow } from '../api-social.js'
import { handleError } from '../utils.js'

export const command = 'follow <subcommand>'
export const describe = 'Follow users and groups; read the feed of people you follow. `list` is public for --user/--followers-of (your own list needs auth); everything else requires auth.'

const out = (v) => console.log(JSON.stringify(v, null, 2))
const TARGETS = ['User', 'Group']

export function builder(yargs) {
  return yargs
    .command(
      'list',
      'List follows (paginated). --followers-of: who follows a target; --user: who that user follows; neither: your own follows.',
      (y) => y
        .option('followers-of', { type: 'string', describe: 'Target id whose followers to list' })
        .option('target-type', { type: 'string', choices: TARGETS, describe: 'Type of --followers-of (default User)' })
        .option('user', { type: 'string', describe: 'User id whose follows to list' })
        .option('profiles', { type: 'boolean', describe: 'Embed user and target profile cards' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
      handleError(async (argv) => out(await listFollows({
        direction: argv['followers-of'] ? 'followers' : undefined,
        target_id: argv['followers-of'], target_type: argv['target-type'], user_id: argv.user,
        include: argv.profiles ? 'profiles' : undefined, page: argv.page, limit: argv.limit,
      })))
    )
    .command(
      'feed',
      'Recommendations and attendance roll-ups from people you follow (who share activity), newest first. Requires auth.',
      (y) => y
        .option('city', { type: 'string', describe: 'Only events in this city' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (max 50)' }),
      handleError(async (argv) => out(await followFeed({ city: argv.city, page: argv.page, limit: argv.limit })))
    )
    .command(
      'add',
      'Follow a user or group. Requires auth.',
      (y) => y
        .option('target-type', { type: 'string', choices: TARGETS, default: 'User' })
        .option('target-id', { type: 'string', demandOption: true, describe: 'User or group TSID' }),
      handleError(async (argv) => out(await follow(argv['target-type'], argv['target-id'])))
    )
    .command(
      'remove',
      'Unfollow, by the follow row id (from `follow list`). Requires auth.',
      (y) => y.option('id', { type: 'string', demandOption: true, describe: 'Follow id (not the target id)' }),
      handleError(async (argv) => {
        await unfollow(argv.id)
        out({ result: 'removed' })
      })
    )
    .demandCommand(1, 'Specify a subcommand')
}
