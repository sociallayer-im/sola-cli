import { discoverHome, search, searchSuggest } from '../api.js'
import { handleError } from '../utils.js'

export const command = 'discover <subcommand>'
export const describe = 'Public discovery surfaces: the homepage payload, global search and typeahead. No auth required — they only ever expose public, published content (search personalizes when signed in).'

export function builder(yargs) {
  return yargs
    .command(
      'home',
      'Fetch the homepage payload: `groups` (featured), `communities` (pinned, max 40), `popup_cities` and `events` (next public).',
      (y) => y.example('$0 discover home', 'Fetch featured groups, popup cities, and upcoming events'),
      handleError(async () => {
        console.log(JSON.stringify(await discoverHome(), null, 2))
      })
    )
    .command(
      'search',
      'Global keyword search, ranked by relevance. Without --type: {events, groups, users, badge_classes}, 10 each. --type all: top results per type plus counts and a search_id; --type event|group|user: one type, paged ({events|groups|users, meta}). Requires at least 2 characters. Personalizes (is_attending/is_starred) when signed in.',
      (y) => y
        .option('keyword', { type: 'string', demandOption: true, describe: 'Search text (min 2 characters)' })
        .option('type', { type: 'string', choices: ['all', 'event', 'group', 'user'], describe: 'Result shape (omit for the legacy mixed shape)' })
        .option('tab', { type: 'string', choices: ['all', 'event', 'group', 'user'], describe: 'With --type all: the tab being viewed (logged)' })
        .option('page', { type: 'number', describe: 'Page (with --type event|group|user; max 1000)' })
        .option('limit', { type: 'number', describe: 'Page size (max 50)' })
        .example('$0 discover search --keyword solaverse', 'Search everything for "solaverse"')
        .example('$0 discover search --keyword hack --type event --page 2', 'Second page of event matches'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await search(argv.keyword, { type: argv.type, tab: argv.tab, page: argv.page, limit: argv.limit }), null, 2))
      })
    )
    .command(
      'suggest',
      'Typeahead: up to 5 events, groups and users matching the keyword. Public.',
      (y) => y.option('keyword', { type: 'string', demandOption: true, describe: 'Search text' }),
      handleError(async (argv) => {
        console.log(JSON.stringify(await searchSuggest(argv.keyword), null, 2))
      })
    )
}
