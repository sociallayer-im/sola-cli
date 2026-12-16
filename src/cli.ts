#!/usr/bin/env node
// sola: CLI for the Sola API v2 (solax). Exit codes: 0 ok, 1 API error, 2 usage error.
import { createInterface } from 'node:readline/promises'
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { commandHelp, parse, UsageError, type Args, type Command } from './args.ts'
import { dataOf } from './op.ts'
import { ApiError } from './api/client.ts'
import { loadSession } from './config.ts'
import { makeContext, type Context, type IO } from './context.ts'
import { authCommands } from './commands/auth.ts'
import { groupCommands } from './commands/group.ts'
import { eventCommands, eventRoleCommands, myEventCommands, seriesCommands } from './commands/event.ts'
import { groupMapCommands, markerCommands, placeCommands, trackCommands, venueCommands } from './commands/place.ts'
import { handleCommands, meCommands, userCommands } from './commands/me.ts'
import { cardCommands, inviteCommands, memberCommands, teamCommands } from './commands/member.ts'
import { blockCommands, followCommands, searchCommands, uploadCommands } from './commands/social.ts'
import { couponCommands, orderCommands, passCommands, ticketAdminCommands, ticketCommands, waitlistCommands } from './commands/ticket.ts'
import { adminPayoutCommands, paymentCommands, stripeCommands, withdrawalCommands } from './commands/payment.ts'
import { cashierCommands } from './commands/cashier.ts'
import { eventReviewCommands, notificationCommands, platformAdminCommands } from './commands/notification.ts'
import { conversationCommands, messageCommands } from './commands/message.ts'
import { contentReportCommands, reportCommands } from './commands/report.ts'
import { badgeClassCommands, badgeCommands, rememberCommands, voucherCommands } from './commands/badge.ts'
import { boardCommands, commentCommands, eventDiscussionCommands, replyCommands, topicCommands, userTopicCommands } from './commands/discussion.ts'
import { pollCommands } from './commands/poll.ts'
import { eventFormCommands, formCommands, myFormCommands } from './commands/form.ts'
import { campaignCommands } from './commands/campaign.ts'
import { communityProjectCommands, hackathonCommands, hackathonProjectCommands } from './commands/hackathon.ts'
import { oauthCommands } from './commands/oauth.ts'

export const commands: Command<Context>[] = [
  ...authCommands,
  ...meCommands,
  ...myFormCommands,
  ...myEventCommands,
  ...userCommands,
  ...userTopicCommands,
  ...handleCommands,
  ...groupCommands,
  ...groupMapCommands,
  ...memberCommands,
  ...inviteCommands,
  ...teamCommands,
  ...cardCommands,
  ...eventCommands,
  ...eventDiscussionCommands,
  ...eventRoleCommands,
  ...eventFormCommands,
  ...seriesCommands,
  ...venueCommands,
  ...placeCommands,
  ...markerCommands,
  ...trackCommands,
  ...followCommands,
  ...blockCommands,
  ...searchCommands,
  ...ticketCommands,
  ...orderCommands,
  ...couponCommands,
  ...waitlistCommands,
  ...passCommands,
  ...ticketAdminCommands,
  ...uploadCommands,
  ...paymentCommands,
  ...stripeCommands,
  ...withdrawalCommands,
  ...adminPayoutCommands,
  ...cashierCommands,
  ...notificationCommands,
  ...eventReviewCommands,
  ...platformAdminCommands,
  ...conversationCommands,
  ...messageCommands,
  ...reportCommands,
  ...contentReportCommands,
  ...badgeClassCommands,
  ...voucherCommands,
  ...badgeCommands,
  ...rememberCommands,
  ...boardCommands,
  ...topicCommands,
  ...replyCommands,
  ...commentCommands,
  ...pollCommands,
  ...formCommands,
  ...campaignCommands,
  ...hackathonCommands,
  ...hackathonProjectCommands,
  ...communityProjectCommands,
  ...oauthCommands,
]

export function formatApiError(err: ApiError): string {
  const lines = [`${err.code}: ${err.message}`]
  for (const [field, messages] of Object.entries(err.fields ?? {})) lines.push(`  ${field}: ${messages.join(', ')}`)
  return lines.join('\n')
}

export const REDACTED = '[redacted]'

// Replace every credential in a printed string (any non-empty one; overlapping ones longest first, in one pass).
export function redact(text: string, secrets: readonly string[]): string {
  const known = [...new Set(secrets)].filter((s) => s !== '').toSorted((a, b) => b.length - a.length)
  if (known.length === 0) return text
  return text.replace(new RegExp(known.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g'), REDACTED)
}

// `redact` every string (keys and values) inside a value, before it is serialized: --json output stays valid JSON.
export function redactValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return redact(value, secrets)
  if (Array.isArray(value)) return value.map((v) => redactValue(v, secrets))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [redact(k, secrets), redactValue(v, secrets)]))
  }
  return value
}

// Credentials this invocation knows: tokens and Stripe secret keys given as flags or in --data (the stored token is
// added once loaded).
async function givenSecrets(args: Args): Promise<string[]> {
  const found = [args.string('token'), args.string('access-token'), args.string('secret-key')].filter(
    (v): v is string => v !== undefined,
  )
  try {
    const data = await dataOf(args)
    for (const k of ['token', 'access_token', 'secret_key']) if (typeof data[k] === 'string') found.push(data[k])
  } catch {
    // A bad --data is reported by the command itself.
  }
  return found
}

export async function main(argv: readonly string[], rawIO: IO): Promise<number> {
  // Everything printed is redacted: an API error may echo the bearer token or an access token. Plain text is
  // redacted as text; JSON is redacted as a value before it is serialized (so it stays parseable).
  const secrets: string[] = []
  const io: IO = { ...rawIO, out: (t) => rawIO.out(redact(t, secrets)), err: (t) => rawIO.err(redact(t, secrets)) }
  const toJson = (value: unknown) => JSON.stringify(redactValue(value, secrets), null, 2)
  let json = argv.includes('--json')
  try {
    const parsed = parse(argv, commands)
    if (parsed.kind === 'help') {
      io.out(parsed.text)
      return 0
    }
    if (parsed.kind === 'version') {
      const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
      io.out(pkg.version)
      return 0
    }
    json = parsed.globals.json
    secrets.push(...(await givenSecrets(parsed.args)))
    const session = await loadSession(parsed.globals, io.env)
    if (session.token) secrets.push(session.token)
    try {
      await parsed.command.run(makeContext(io, json, session, (data) => rawIO.out(toJson(data))), parsed.args)
    } catch (err) {
      // A usage problem found while running (bad --start, ...) still shows the command's usage.
      if (err instanceof UsageError && !err.command) throw new UsageError(err.message, parsed.command)
      throw err
    }
    return 0
  } catch (err) {
    if (err instanceof UsageError) {
      if (json) rawIO.err(toJson({ error: { code: 'usage', message: err.message } }))
      else io.err(err.command ? `${err.message}\n\n${commandHelp(err.command).split('\n')[0]}\nRun with --help for details.` : err.message)
      return 2
    }
    if (err instanceof ApiError) {
      if (json) rawIO.err(toJson(err.body))
      else io.err(formatApiError(err))
      return 1
    }
    // Local failures (config file unreadable, network down, ...) are structured too under --json.
    const message = (err as Error).message
    if (json) rawIO.err(toJson({ error: { code: 'local', message } }))
    else io.err(`error: ${message}`)
    return 1
  }
}

function terminalIO(): IO {
  return {
    out: (t) => process.stdout.write(t + '\n'),
    err: (t) => process.stderr.write(t + '\n'),
    interactive: Boolean(process.stdin.isTTY),
    env: process.env,
    async prompt(question) {
      const rl = createInterface({ input: process.stdin, output: process.stderr })
      try {
        return await rl.question(question)
      } finally {
        rl.close()
      }
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2), terminalIO())
}
