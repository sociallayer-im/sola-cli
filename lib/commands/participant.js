import {
  listParticipants, joinEvent, updateParticipant, cancelParticipant,
  approveParticipant, rejectParticipant, checkInParticipant, getEvent,
  myRegistrations, getRegistration,
} from '../api.js'
import { handleError, parseJsonOption, requireAuth } from '../utils.js'

export const command = 'participant <subcommand>'
export const describe = 'Manage event participation (was folded into `event` in the old CLI). `list` is public (like the event itself); every other action requires auth.'

export function builder(yargs) {
  return yargs
    .command(
      'list',
      'List the public attendee roster. Organizers can use --status to filter by registration state.',
      (y) => y
        .option('event', { type: 'string', demandOption: true, describe: 'Event TSID' })
        .option('limit', { type: 'number', describe: 'Max per page (default 20, hard cap 500)' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('status', { type: 'string', choices: ['pending', 'waitlisted', 'declined', 'maybe'], describe: 'Organizer-only roster filter' })
        .option('include-email', { type: 'boolean', describe: 'Organizer-only: roster export view with attendee emails' })
        .example('$0 participant list --event 0GA2...', 'List participants'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await listParticipants(argv.event, {
          limit: argv.limit, page: argv.page, status: argv.status, include_email: argv['include-email'] ? 'true' : undefined,
        }), null, 2))
      })
    )
    .command(
      'join',
      'RSVP directly (events with tickets register through `ticket rsvp`). Full ticketless events return "waitlisted". Approval-required applications start as "pending".',
      (y) => y
        .option('event', { type: 'string', demandOption: true, describe: 'Event TSID to join' })
        .option('form-answers-json', { type: 'string', describe: 'JSON array of {field_id, value}, required only if the event has a required form' })
        .option('status', { type: 'string', choices: ['attending', 'pending', 'maybe'], describe: 'Registration status (default attending; forced to pending when approval is required)' })
        .option('message', { type: 'string', describe: 'Message to the organizers' })
        .example('$0 participant join --event 0GA2...', 'Join an event'),
      handleError(async (argv) => {
        const formAnswers = parseJsonOption(argv['form-answers-json'], 'form-answers-json')
        const participant = argv.status !== undefined || argv.message !== undefined
          ? { status: argv.status, message: argv.message } : undefined
        console.log(JSON.stringify(await joinEvent(argv.event, formAnswers, participant), null, 2))
      })
    )
    .command(
      'update',
      'Change your own participation status (e.g. to "maybe" or "cancelled"). Requires auth — only your own participant record. Find --id via `participant list`.',
      (y) => y
        .option('event', { type: 'string', demandOption: true, describe: 'Event TSID' })
        .option('id', { type: 'string', demandOption: true, describe: 'Your participant record id' })
        .option('status', { type: 'string', demandOption: true, choices: ['attending', 'maybe', 'declined', 'cancelled', 'pending'], describe: 'New status; must be a legal transition (e.g. attending -> maybe/cancelled; cancelled -> attending/pending/maybe). Waitlist status is assigned by the server.' })
        .example('$0 participant update --event 0GA2... --id 9001 --status cancelled', 'Cancel your own RSVP'),
      handleError(async (argv) => {
        // status=cancelled is handled as a withdrawal server-side and answers 204.
        const res = await updateParticipant(argv.event, argv.id, argv.status)
        console.log(JSON.stringify(res ?? { result: 'cancelled' }, null, 2))
      })
    )
    .command(
      'mine',
      'Your own registrations (not cancelled), newest first: { data: [{participant, event}], meta }. Requires auth.',
      (y) => y
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' }),
      handleError(async (argv) => {
        console.log(JSON.stringify(await myRegistrations({ limit: argv.limit, page: argv.page }), null, 2))
      })
    )
    .command(
      'registration',
      'One of your registrations by participant id: {participant, event, pending_ticket_item_id}. Requires auth.',
      (y) => y.option('id', { type: 'string', demandOption: true, describe: 'Your participant record id' }),
      handleError(async (argv) => {
        console.log(JSON.stringify(await getRegistration(argv.id), null, 2))
      })
    )
    .command(
      'cancel',
      'Cancel your own RSVP — a convenience that looks up your own participant record and withdraws it (soft delete; also cancels unpaid orders). Requires auth.',
      (y) => y
        .option('event', { type: 'string', demandOption: true, describe: 'Event TSID' })
        .example('$0 participant cancel --event 0GA2...', 'Cancel your own RSVP'),
      handleError(async (argv) => {
        await requireAuth()
        const event = await getEvent(argv.event, { includeParticipants: false })
        const own = event.current_participant
        if (!own) throw new Error('You are not a participant of this event')
        await cancelParticipant(argv.event, own.id)
        console.log(JSON.stringify({ result: 'cancelled' }, null, 2))
      })
    )
    .command(
      'approve',
      'Approve a pending (approval-required) participant. Requires auth and event ownership or group manager role. Find --id via `participant list`.',
      (y) => y
        .option('event', { type: 'string', demandOption: true, describe: 'Event TSID' })
        .option('id', { type: 'string', demandOption: true, describe: 'Participant record id' })
        .example('$0 participant approve --event 0GA2... --id 9001', 'Approve participant 9001'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await approveParticipant(argv.event, argv.id), null, 2))
      })
    )
    .command(
      'reject',
      'Decline a pending or waitlisted participant. Requires auth and event ownership or group manager role.',
      (y) => y
        .option('event', { type: 'string', demandOption: true, describe: 'Event TSID' })
        .option('id', { type: 'string', demandOption: true, describe: 'Participant record id' })
        .example('$0 participant reject --event 0GA2... --id 9001', 'Reject participant 9001'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await rejectParticipant(argv.event, argv.id), null, 2))
      })
    )
    .command(
      'check-in',
      'Stamp an attendee as checked in at the door. Requires auth and event ownership or an editor role/group manager. Idempotent; the user must be an active participant.',
      (y) => y
        .option('event', { type: 'string', demandOption: true, describe: 'Event TSID' })
        .option('user', { type: 'string', demandOption: true, describe: 'User TSID to check in' })
        .example('$0 participant check-in --event 0GA2... --user 0GB3...', 'Check in a user'),
      handleError(async (argv) => {
        console.log(JSON.stringify(await checkInParticipant(argv.event, argv.user), null, 2))
      })
    )
}
