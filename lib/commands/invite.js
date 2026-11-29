import {
  listGroupInvites, pendingInvites, getInvite, sendGroupInvites,
  cancelInvite, revokeInvite, acceptInvite, requestToJoinGroup, acceptJoinRequest,
  sendInviteCode, acceptInviteCode, inviteGroupPasses,
} from '../api.js'
import { handleError, splitList } from '../utils.js'

export const command = 'invite <subcommand>'
export const describe = 'Send, accept, and request group invitations. Everything here requires auth — group_invites carry PII (receiver email), so there is no anonymous read.'

export function builder(yargs) {
  return yargs
    .command(
      'list',
      'List all invites for a group (paginated: { data, meta }; pending, accepted, cancelled, whitelist, ...). Requires auth and manager role.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' })
        .example('$0 invite list --group 10', 'List invites for group 10'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await listGroupInvites(argv.group, { page: argv.page, limit: argv.limit }), null, 2))
      })
    )
    .command(
      'send',
      'Invite people to a group by username, email, wallet address, or CN phone number. Requires auth and manager role. Known users (matched by phone, username, email or wallet) are added directly, or have a member role upgraded; unmatched emails receive an email invite (30-day expiry); unmatched phone numbers become whitelist invites that auto-join the group when that number signs in or is bound (no SMS is sent, never expires; CN deployment). Output is { results: [{ address, result: added|invited|role_updated|error, message? }] }.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID to invite into' })
        .option('receivers', {
          type: 'string',
          demandOption: true,
          describe: 'Comma-separated usernames, emails, wallet addresses, or +86 phone numbers (e.g. "alice,bob@example.com,13800138000")',
        })
        .option('role', { type: 'string', default: 'member', choices: ['member', 'manager', 'owner'], describe: 'Role to grant (default: member)' })
        .option('ticket-ids', { type: 'string', describe: 'Comma-separated group pass IDs. Requires email recipients and the member role. Sends one pass invitation email per recipient.' })
        .option('message', { type: 'string', describe: 'Optional message included in the invitation email / notification' })
        .example('$0 invite send --group 10 --receivers "alice,bob@example.com" --role member', 'Invite two people as members'),
      handleError(async (argv) => {
        const receivers = splitList(argv.receivers)
        if (argv.ticketIds !== undefined) {
          const ticketIds = [...new Set(splitList(argv.ticketIds) || [])]
          if (!ticketIds.length || ticketIds.length > 50) throw new Error('Select between 1 and 50 group passes')
          if (argv.role !== 'member') throw new Error('Pass invitations require the member role')
          const emails = [...new Set(receivers.map(address => address.toLowerCase()))]
          if (!emails.length || emails.some(email => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
            throw new Error('Pass invitations require email recipients')
          }
          const results = []
          for (const email of emails) {
            try {
              const { grants } = await inviteGroupPasses(argv.group, { email, ticketIds, message: argv.message })
              results.push({ address: email, result: 'invited', grants })
            } catch (error) {
              results.push({ address: email, result: 'error', message: error.message })
              process.exitCode = 1
            }
          }
          console.log(JSON.stringify({ results }, null, 2))
          return
        }
        console.log(JSON.stringify(await sendGroupInvites(argv.group, receivers, argv.role, argv.message), null, 2))
      })
    )
    .command(
      'pending',
      'List invites pending for your own email address. Requires auth.',
      (y) => y.example('$0 invite pending', 'Show your pending invitations'),
      handleError(async () => {
        console.log(JSON.stringify(await pendingInvites(), null, 2))
      })
    )
    .command(
      'show',
      'Fetch a single invite by id (the invite-preview page). Requires auth.',
      (y) => y
        .option('id', { type: 'string', demandOption: true, describe: 'Invite id' })
        .example('$0 invite show --id 55', 'Show invite 55'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await getInvite(argv.id), null, 2))
      })
    )
    .command(
      'accept',
      'Accept an email invite addressed to you. Requires auth — the signed-in user\'s email must match the invite\'s receiver_address.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID the invite belongs to' })
        .option('id', { type: 'string', demandOption: true, describe: 'Invite id (from `invite pending`)' })
        .example('$0 invite accept --group 10 --id 55', 'Accept invitation 55'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await acceptInvite(argv.group, argv.id), null, 2))
      })
    )
    .command(
      'cancel',
      'Cancel an invite (sets status to cancelled). Requires auth and manager role.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID' })
        .option('id', { type: 'string', demandOption: true, describe: 'Invite id' })
        .example('$0 invite cancel --group 10 --id 55', 'Cancel invite 55'),
      handleError(async (argv) => {
        await cancelInvite(argv.group, argv.id)
        console.log(JSON.stringify({ result: 'cancelled' }, null, 2))
      })
    )
    .command(
      'revoke',
      'Revoke an invite (sets status to revoked). Requires auth and manager role.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID' })
        .option('id', { type: 'string', demandOption: true, describe: 'Invite id' })
        .example('$0 invite revoke --group 10 --id 55', 'Revoke invite 55'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await revokeInvite(argv.group, argv.id), null, 2))
      })
    )
    .command(
      'request',
      'Request to join a group yourself as a member. Requires auth. A manager must approve the request with `invite accept-request`.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID to request to join' })
        .example('$0 invite request --group 10', 'Request to join group 10'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await requestToJoinGroup(argv.group), null, 2))
      })
    )
    .command(
      'accept-request',
      'Approve a pending self-service join request. Requires auth and manager role.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID' })
        .option('id', { type: 'string', demandOption: true, describe: 'The requesting invite\'s id (from `invite list`)' })
        .example('$0 invite accept-request --group 10 --id 55', 'Approve join request 55'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await acceptJoinRequest(argv.group, argv.id), null, 2))
      })
    )
    .command(
      'send-with-code',
      'Generate a reusable 8-character invite code (30-day expiry) — anyone with the code can join via `invite accept-with-code`. Requires auth and manager role.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID' })
        .option('role', { type: 'string', default: 'member', choices: ['member', 'manager', 'owner'], describe: 'Role granted to anyone who redeems the code (default: member)' })
        .option('message', { type: 'string', describe: 'Optional message stored on the invite' })
        .example('$0 invite send-with-code --group 10', 'Generate a reusable member invite code'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await sendInviteCode(argv.group, argv.role, argv.message), null, 2))
      })
    )
    .command(
      'accept-with-code',
      'Join a group using a reusable invite code. Requires auth.',
      (y) => y
        .option('group', { type: 'string', demandOption: true, describe: 'Group TSID' })
        .option('code', { type: 'string', demandOption: true, describe: 'The invite code' })
        .example('$0 invite accept-with-code --group 10 --code AB12CD34', 'Join using a code'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await acceptInviteCode(argv.group, argv.code), null, 2))
      })
    )
}
