import {
  deleteMySocialProfile, getMySocialProfile, getSocialProfile, hideSocialProfile,
  listSocialProfiles, saveMySocialProfile, unhideSocialProfile, removeSocialProfile,
} from '../api-social-profiles.js'
import { handleError, parseJsonOption } from '../utils.js'

export const command = 'social-profile <subcommand>'
export const describe = 'Community profiles (社区名片): list, read and edit your card in a group'

// Same vocabulary as soon's SocialProfile and Sola Agent's profile-v2.
const ROLE_TAGS = ['founder', 'engineer', 'designer', 'researcher', 'investor', 'product', 'student',
  'artist', 'marketing', 'operator', 'creator']
const FIELD_TAGS = ['ai', 'hardware', 'robotics', 'web3', 'biotech', 'health', 'education', 'media', 'games',
  'climate', 'finance', 'social_impact', 'consumer', 'enterprise', 'art']

const groupOption = (y) => y.option('group', { type: 'string', demandOption: true, describe: 'Community group ID or handle' })
const idOption = (y) => y.option('id', { type: 'string', demandOption: true, describe: 'Profile ID' })

const fieldsOptions = (y) => y
  .option('headline', { type: 'string', describe: 'One-line introduction (≤120)' })
  .option('intro', { type: 'string', describe: 'Longer introduction (≤2000)' })
  .option('role-tags', { type: 'string', describe: `Comma-separated, ≤3 of: ${ROLE_TAGS.join(', ')}` })
  .option('field-tags', { type: 'string', describe: `Comma-separated, ≤5 of: ${FIELD_TAGS.join(', ')}` })
  .option('offering', { type: 'string', describe: 'What you can offer (≤1000)' })
  .option('seeking', { type: 'string', describe: 'What you are looking for (≤1000)' })
  .option('want-to-meet', { type: 'string', describe: 'The kind of people you want to meet (≤500)' })
  .option('links-json', { type: 'string', describe: 'JSON object {"name": "https://..."}; {} clears' })
  .option('publish', { type: 'boolean', describe: '--publish to publish, --no-publish to unpublish; omit to keep' })

const splitTags = (value, allowed, name) => {
  if (value === undefined) return undefined
  const tags = value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
  const unknown = tags.filter((t) => !allowed.includes(t))
  if (unknown.length) throw new Error(`Unknown ${name}: ${unknown.join(', ')}`)
  return tags
}

function profileFields(argv) {
  const links = parseJsonOption(argv['links-json'], 'links-json')
  if (links !== undefined && (links === null || typeof links !== 'object' || Array.isArray(links))) {
    throw new Error('--links-json must be a JSON object')
  }
  const fields = {
    headline: argv.headline,
    intro: argv.intro,
    role_tags: splitTags(argv['role-tags'], ROLE_TAGS, 'role tags'),
    field_tags: splitTags(argv['field-tags'], FIELD_TAGS, 'field tags'),
    offering: argv.offering,
    seeking: argv.seeking,
    want_to_meet: argv['want-to-meet'],
    links,
  }
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
}

const output = (run) => handleError(async (argv) => {
  console.log(JSON.stringify((await run(argv)) ?? { result: 'ok' }, null, 2))
})

export function builder(yargs) {
  return yargs
    .command('list', 'List published profiles in a group', (y) => groupOption(y)
      .option('role-tag', { type: 'string', choices: ROLE_TAGS })
      .option('field-tag', { type: 'string', choices: FIELD_TAGS })
      .option('q', { type: 'string', describe: 'Search headline, intro, offering, seeking, want-to-meet' })
      .option('page', { type: 'number', default: 1 })
      .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
    output((argv) => listSocialProfiles(argv.group, {
      roleTag: argv['role-tag'], fieldTag: argv['field-tag'], q: argv.q, page: argv.page, limit: argv.limit,
    })))
    .command('get', 'Get one profile', idOption,
      output(({ id }) => getSocialProfile(id)))
    .command('mine', 'Get your own profile in a group (draft or published; null if none)', groupOption,
      output(({ group }) => getMySocialProfile(group)))
    .command('save', 'Create or update your profile in a group (needs an active membership)',
      (y) => fieldsOptions(groupOption(y)),
      output((argv) => saveMySocialProfile(argv.group, profileFields(argv), argv.publish)))
    .command('delete', 'Delete your profile in a group', groupOption,
      output(({ group }) => deleteMySocialProfile(group)))
    .command('remove', 'Delete any profile by id (its author or a group manager)', idOption,
      output(({ id }) => removeSocialProfile(id)))
    .command('hide', 'Hide a profile (group managers)', idOption,
      output(({ id }) => hideSocialProfile(id)))
    .command('unhide', 'Restore a hidden profile (group managers)', idOption,
      output(({ id }) => unhideSocialProfile(id)))
    .demandCommand(1, 'Specify a social-profile command')
}
