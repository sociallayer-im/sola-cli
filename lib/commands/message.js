import {
  listConversations, unreadMessageCount, startConversation, getConversation, conversationMessages,
  sendMessage, conversationAction, deleteConversation, dmPermission, reportMessage, messageContext,
} from '../api-social.js'
import { handleError } from '../utils.js'

export const command = 'message <subcommand>'
export const describe = 'Direct messages: one-to-one conversations and message requests. Requires auth; every endpoint 404s unless the deployment has MESSAGES_ENABLED.'

const out = (v) => console.log(JSON.stringify(v, null, 2))
const idOpt = (y) => y.option('id', { type: 'string', demandOption: true, describe: 'Conversation id' })
const action = (name, text) => [name, text, idOpt, handleError(async (argv) => out(await conversationAction(argv.id, name)))]

export function builder(yargs) {
  return yargs
    .command(
      'list',
      'Your conversations (20 per page) with the other user, last message and unread count.',
      (y) => y
        .option('box', { type: 'string', choices: ['inbox', 'requests'], default: 'inbox', describe: 'requests = conversations from people you have not accepted yet' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' }),
      handleError(async (argv) => out(await listConversations({ box: argv.box, page: argv.page })))
    )
    .command('unread', 'Unread counts: {inbox, requests}.', {}, handleError(async () => out(await unreadMessageCount())))
    .command(
      'can-message',
      'Whether you may message a user (their dm_policy, blocks): {can_send, reason, conversation_id}.',
      (y) => y.option('user', { type: 'string', demandOption: true, describe: 'User TSID or username' }),
      handleError(async (argv) => out(await dmPermission(argv.user)))
    )
    .command(
      'send',
      'Send a message: --to starts (or continues) a conversation with a user; --id posts into an existing conversation.',
      (y) => y
        .option('to', { type: 'string', describe: 'Recipient TSID or username' })
        .option('id', { type: 'string', describe: 'Conversation id' })
        .option('body', { type: 'string', demandOption: true, describe: 'Message text' })
        .check((argv) => (!!argv.to !== !!argv.id) || (() => { throw new Error('Pass exactly one of --to or --id') })()),
      handleError(async (argv) => out(argv.to ? await startConversation(argv.to, argv.body) : await sendMessage(argv.id, argv.body)))
    )
    .command('get', 'One conversation, with can_send/reason.', idOpt, handleError(async (argv) => out(await getConversation(argv.id))))
    .command(
      'history',
      'Messages in a conversation, 30 per page, oldest first; page with --before/--after (a message id). {data, has_more}.',
      (y) => idOpt(y)
        .option('before', { type: 'string', describe: 'Messages before this message id' })
        .option('after', { type: 'string', describe: 'Messages after this message id' }),
      handleError(async (argv) => out(await conversationMessages(argv.id, { before: argv.before, after: argv.after })))
    )
    .command(...action('read', 'Mark a conversation read.'))
    .command(...action('accept', 'Accept a message request (moves it to your inbox).'))
    .command(...action('mute', 'Mute a conversation.'))
    .command(...action('unmute', 'Unmute a conversation.'))
    .command(
      'delete',
      'Clear a conversation\'s history for you only.',
      idOpt,
      handleError(async (argv) => {
        await deleteConversation(argv.id)
        out({ result: 'deleted' })
      })
    )
    .command(
      'report',
      'Report a message to the platform admins.',
      (y) => y
        .option('message', { type: 'string', demandOption: true, describe: 'Message id' })
        .option('reason', { type: 'string', describe: 'Reason (default "direct message")' }),
      handleError(async (argv) => out(await reportMessage(argv.message, argv.reason)))
    )
    .command(
      'context',
      'Platform admin only, reported messages only: the message, up to 20 earlier ones, and the users involved.',
      (y) => y.option('message', { type: 'string', demandOption: true, describe: 'Message id' }),
      handleError(async (argv) => out(await messageContext(argv.message)))
    )
    .demandCommand(1, 'Specify a subcommand')
}
