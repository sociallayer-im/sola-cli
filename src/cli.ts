#!/usr/bin/env node
// sola: CLI for the Sola API v2 (solax). Exit codes: 0 ok, 1 API error, 2 usage error.
import { createInterface } from 'node:readline/promises'
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { commandHelp, parse, UsageError, type Command } from './args.ts'
import { ApiError } from './api/client.ts'
import { loadSession } from './config.ts'
import { makeContext, type Context, type IO } from './context.ts'
import { authCommands } from './commands/auth.ts'
import { groupCommands } from './commands/group.ts'
import { eventCommands } from './commands/event.ts'
import { handleCommands, meCommands, userCommands } from './commands/me.ts'
import { cardCommands, inviteCommands, memberCommands, teamCommands } from './commands/member.ts'
import { blockCommands, followCommands, searchCommands, uploadCommands } from './commands/social.ts'

export const commands: Command<Context>[] = [
  ...authCommands,
  ...meCommands,
  ...userCommands,
  ...handleCommands,
  ...groupCommands,
  ...memberCommands,
  ...inviteCommands,
  ...teamCommands,
  ...cardCommands,
  ...eventCommands,
  ...followCommands,
  ...blockCommands,
  ...searchCommands,
  ...uploadCommands,
]

export function formatApiError(err: ApiError): string {
  const lines = [`${err.code}: ${err.message}`]
  for (const [field, messages] of Object.entries(err.fields ?? {})) lines.push(`  ${field}: ${messages.join(', ')}`)
  return lines.join('\n')
}

export async function main(argv: readonly string[], io: IO): Promise<number> {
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
    const session = await loadSession(parsed.globals, io.env)
    try {
      await parsed.command.run(makeContext(io, json, session), parsed.args)
    } catch (err) {
      // A usage problem found while running (bad --start, ...) still shows the command's usage.
      if (err instanceof UsageError && !err.command) throw new UsageError(err.message, parsed.command)
      throw err
    }
    return 0
  } catch (err) {
    if (err instanceof UsageError) {
      if (json) io.err(JSON.stringify({ error: { code: 'usage', message: err.message } }, null, 2))
      else io.err(err.command ? `${err.message}\n\n${commandHelp(err.command).split('\n')[0]}\nRun with --help for details.` : err.message)
      return 2
    }
    if (err instanceof ApiError) {
      io.err(json ? JSON.stringify(err.body, null, 2) : formatApiError(err))
      return 1
    }
    // Local failures (config file unreadable, network down, ...) are structured too under --json.
    const message = (err as Error).message
    io.err(json ? JSON.stringify({ error: { code: 'local', message } }, null, 2) : `error: ${message}`)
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
