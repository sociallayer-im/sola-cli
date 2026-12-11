import {
  getUser, getMe, updateUser, getUserGroups, userByEmail, userSuggestions, checkHandle,
  listPlatformAdmins, addPlatformAdmin, removePlatformAdmin,
} from '../api.js'
import { handleError, parseJsonOption, splitList } from '../utils.js'

export const command = 'user <subcommand>'
export const describe = 'Look up and manage Sola users (soon\'s User model — sails called this "profile"). me/update require auth.'

export function builder(yargs) {
  return yargs
    .command(
      'me',
      'Fetch the currently authenticated user. Requires auth. Includes private fields (email, permissions) that public lookups never see.',
      (y) => y.example('$0 user me', 'Show your own user record'),
      handleError(async () => {
        console.log(JSON.stringify(await getMe(), null, 2))
      })
    )
    .command(
      'get',
      'Fetch a user by TSID or username. No auth required (looking up your own id returns the same private fields as `user me`, if signed in).',
      (y) => y
        .option('id', {
          type: 'string',
          demandOption: true,
          describe: 'User TSID or username (e.g. "alice")',
        })
        .example('$0 user get --id alice', 'Look up user "alice"'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await getUser(argv.id), null, 2))
      })
    )
    .command(
      'update',
      'Update your own user record. Requires auth. Only the fields you pass are changed. Email is not updatable here (use `auth bind-email` once if you have none).',
      (y) => y
        .option('name', { type: 'string', describe: 'Unique handle (shared namespace with group slugs): 6-20 lowercase letters, digits and hyphens, hyphen only between other characters (e.g. "alice-tan"). Cannot be blanked once set. Accounts that signed in via WeChat must bind a phone first on the CN deployment.' })
        .option('nickname', { type: 'string', describe: 'Display name (e.g. "Alice Tan")' })
        .option('bio', { type: 'string', describe: 'Bio / about text. Markdown supported.' })
        .option('image-url', { type: 'string', describe: 'Avatar image URL (e.g. https://cdn.example.com/me.jpg)' })
        .option('dm-policy', { type: 'string', choices: ['everyone', 'community', 'following', 'nobody'], describe: 'Who may start a direct message with you' })
        .option('dm-email', { type: 'boolean', describe: 'Email digest of unread direct messages' })
        .option('data-json', { type: 'string', describe: 'Profile data merged into the existing data (closed key list): city, introduction, share_activity, visibility, locale, onboarded, interests[], frequent_space_ids[], notification_preferences{}, public_links[{kind,label,url}], contact{wechat}' })
        .example('$0 user update --name alice --nickname "Alice"', 'Set your username and display name')
        .example('$0 user update --bio "Builder"', 'Update just your bio'),
      handleError(async (argv) => {
        const fields = {
          name: argv.name,
          nickname: argv.nickname,
          bio: argv.bio,
          image_url: argv['image-url'],
          dm_policy: argv['dm-policy'],
          dm_email: argv['dm-email'],
          data: parseJsonOption(argv['data-json'], 'data-json'),
        }
        console.log(JSON.stringify(await updateUser(fields), null, 2))
      })
    )
    .command(
      'groups',
      'List the groups a user belongs to. Optionally filter by membership role. No auth required (signed in, also returns member_group_ids).',
      (y) => y
        .option('id', {
          type: 'string',
          demandOption: true,
          describe: 'User TSID or username whose groups to list (e.g. "alice")',
        })
        .option('role', {
          type: 'string',
          describe: 'Comma-separated role filter (e.g. "owner,manager"). Omit for all memberships.',
        })
        .example('$0 user groups --id alice', 'List all groups alice belongs to')
        .example('$0 user groups --id alice --role owner,manager', 'Only groups alice manages'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await getUserGroups(argv.id, argv.role), null, 2))
      })
    )
    .command(
      'by-email',
      'Find an active account by exact email address: a public profile, or null. Requires auth; 30 lookups/hour (platform admins unlimited).',
      (y) => y.option('email', { type: 'string', demandOption: true, describe: 'Email address' }),
      handleError(async (argv) => {
        console.log(JSON.stringify(await userByEmail(argv.email), null, 2))
      })
    )
    .command(
      'suggestions',
      'People to follow: public profiles, newest first (paginated). Signed in, excludes you and users you blocked.',
      (y) => y
        .option('city', { type: 'string', describe: 'Only profiles in this city' })
        .option('exclude', { type: 'string', describe: 'Comma-separated user ids to leave out' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
      handleError(async (argv) => {
        console.log(JSON.stringify(await userSuggestions({
          city: argv.city, exclude: splitList(argv.exclude), page: argv.page, limit: argv.limit,
        }), null, 2))
      })
    )
    .command(
      'check-handle',
      'Is a handle (user/group `name`, one shared namespace) available? Prints {name, available, reason, suggestions}. Public.',
      (y) => y
        .option('name', { type: 'string', demandOption: true, describe: 'Handle to check' })
        .option('for-user', { type: 'boolean', describe: 'Checking for your own account: your current handle counts as available (sends your token)' }),
      handleError(async (argv) => {
        console.log(JSON.stringify(await checkHandle(argv.name, { forUser: argv['for-user'] }), null, 2))
      })
    )
    .command(
      'admins',
      'Platform admin only: list platform admins (paginated).',
      (y) => y
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
      handleError(async (argv) => {
        console.log(JSON.stringify(await listPlatformAdmins({ page: argv.page, limit: argv.limit }), null, 2))
      })
    )
    .command(
      'admin-add',
      'Platform admin only: grant platform admin to a user.',
      (y) => y.option('id', { type: 'string', demandOption: true, describe: 'User TSID or username' }),
      handleError(async (argv) => {
        console.log(JSON.stringify(await addPlatformAdmin(argv.id), null, 2))
      })
    )
    .command(
      'admin-remove',
      'Platform admin only: revoke a user\'s platform admin (not your own, not the last admin).',
      (y) => y.option('id', { type: 'string', demandOption: true, describe: 'User TSID or username' }),
      handleError(async (argv) => {
        await removePlatformAdmin(argv.id)
        console.log(JSON.stringify({ result: 'removed' }, null, 2))
      })
    )
}
