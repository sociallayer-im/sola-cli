import { createReport, listReports, resolveReport } from '../api-social.js'
import { handleError } from '../utils.js'

export const command = 'report <subcommand>'
export const describe = 'Report content to the platform (any signed-in user); list and resolve reports (platform admins). Requires auth. Direct messages are reported with `message report`.'

const out = (v) => console.log(JSON.stringify(v, null, 2))

export function builder(yargs) {
  return yargs
    .command(
      'create',
      'File a report.',
      (y) => y
        .option('target-type', { type: 'string', demandOption: true, describe: 'What is reported, e.g. User, Event, Group, Comment' })
        .option('target-id', { type: 'string', describe: 'Its id' })
        .option('reason', { type: 'string', demandOption: true, describe: 'Why' }),
      handleError(async (argv) => out(await createReport({ target_type: argv['target-type'], target_id: argv['target-id'], reason: argv.reason })))
    )
    .command(
      'list',
      'Platform admin only: reports, newest first (paginated).',
      (y) => y
        .option('status', { type: 'string', choices: ['open', 'resolved', 'dismissed'], describe: 'Filter by status' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
      handleError(async (argv) => out(await listReports({ status: argv.status, page: argv.page, limit: argv.limit })))
    )
    .command(
      'resolve',
      'Platform admin only: close a report.',
      (y) => y
        .option('id', { type: 'string', demandOption: true, describe: 'Report id' })
        .option('status', { type: 'string', demandOption: true, choices: ['resolved', 'dismissed'] })
        .option('note', { type: 'string', describe: 'Note recorded with the decision' }),
      handleError(async (argv) => out(await resolveReport(argv.id, { status: argv.status, note: argv.note })))
    )
    .demandCommand(1, 'Specify a subcommand')
}
