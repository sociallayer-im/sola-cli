import { listBlocks, block, unblock } from '../api-social.js'
import { handleError } from '../utils.js'

export const command = 'block <subcommand>'
export const describe = 'Users you have blocked (hidden from suggestions, comments, feed and direct messages). Requires auth.'

const out = (v) => console.log(JSON.stringify(v, null, 2))

export function builder(yargs) {
  return yargs
    .command(
      'list',
      'List your blocks (paginated).',
      (y) => y
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
      handleError(async (argv) => out(await listBlocks({ page: argv.page, limit: argv.limit })))
    )
    .command(
      'add',
      'Block a user.',
      (y) => y.option('user', { type: 'string', demandOption: true, describe: 'User TSID to block' }),
      handleError(async (argv) => out(await block(argv.user)))
    )
    .command(
      'remove',
      'Unblock, by the block row id (from `block list`).',
      (y) => y.option('id', { type: 'string', demandOption: true, describe: 'Block id' }),
      handleError(async (argv) => {
        await unblock(argv.id)
        out({ result: 'removed' })
      })
    )
    .demandCommand(1, 'Specify a subcommand')
}
