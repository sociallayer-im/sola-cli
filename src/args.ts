// Command table and argument parsing (node:util parseArgs, no CLI framework).
// A command is `sola <group> <name> [positionals] [--flags]`; every command also takes the global flags.
import { parseArgs } from 'node:util'

export class UsageError extends Error {
  // The command the error is about, so the caller can print its usage line.
  readonly command: Command | undefined
  constructor(message: string, command?: Command) {
    super(message)
    this.command = command
  }
}

export interface OptionSpec {
  type: 'string' | 'boolean'
  describe: string
  required?: boolean
  // Required, but may instead come in --data: checked when the request body is built, not by the parser.
  orData?: boolean
  short?: string
  // Shown in help instead of the generic value placeholder, e.g. `ISO`.
  placeholder?: string
}

export interface Args {
  // Positionals by declared name.
  readonly positional: Readonly<Record<string, string>>
  string(name: string): string | undefined
  // A required string flag (the parser already rejected a missing one; this narrows the type).
  need(name: string): string
  flag(name: string): boolean
}

export interface Globals {
  json: boolean
  api: string | undefined
  profile: string | undefined
}

export interface Command<Ctx = unknown> {
  group: string
  name: string
  aliases?: string[]
  describe: string
  positionals?: { name: string; describe: string }[]
  options?: Record<string, OptionSpec>
  examples?: string[]
  // The API operations it calls ("POST /api/v2/groups"), for COMMANDS.md and the coverage test.
  api?: string[]
  run(ctx: Ctx, args: Args): Promise<void>
}

export const globalOptions: Record<string, OptionSpec> = {
  json: { type: 'boolean', describe: 'Print the API response as JSON (machine output)' },
  api: { type: 'string', describe: 'API base URL, e.g. http://localhost:4000/api/v2 (env SOLA_API)', placeholder: 'URL' },
  profile: { type: 'string', describe: 'Config profile to use (env SOLA_PROFILE, default "default")', placeholder: 'NAME' },
  help: { type: 'boolean', short: 'h', describe: 'Show help' },
}

export type Parsed<Ctx> =
  | { kind: 'help'; text: string }
  | { kind: 'version' }
  | { kind: 'run'; command: Command<Ctx>; args: Args; globals: Globals }

export function parse<Ctx>(argv: readonly string[], commands: readonly Command<Ctx>[]): Parsed<Ctx> {
  const [group, name, ...rest] = argv
  if (group === undefined || group === '--help' || group === '-h' || group === 'help') {
    if (group === undefined) throw new UsageError(rootHelp(commands))
    return { kind: 'help', text: rootHelp(commands) }
  }
  if (group === '--version' || group === '-v') return { kind: 'version' }

  const inGroup = commands.filter((c) => c.group === group)
  if (inGroup.length === 0) throw new UsageError(`Unknown command "${group}".\n\n${rootHelp(commands)}`)
  if (name === undefined || name === '--help' || name === '-h') {
    if (name === undefined) throw new UsageError(groupHelp(group, inGroup))
    return { kind: 'help', text: groupHelp(group, inGroup) }
  }
  const command = inGroup.find((c) => c.name === name || c.aliases?.includes(name))
  if (!command) throw new UsageError(`Unknown command "${group} ${name}".\n\n${groupHelp(group, inGroup)}`)

  const specs = { ...globalOptions, ...command.options }
  let parsed
  try {
    parsed = parseArgs({
      args: rest,
      options: Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, s.short ? { type: s.type, short: s.short } : { type: s.type }])),
      allowPositionals: true,
      strict: true,
    })
  } catch (err) {
    throw new UsageError((err as Error).message.replace(/\. To specify a positional argument.*$/s, '.'), command)
  }
  const values = parsed.values as Record<string, string | boolean | undefined>
  if (values.help === true) return { kind: 'help', text: commandHelp(command) }

  const declared = command.positionals ?? []
  if (parsed.positionals.length !== declared.length) {
    const what = declared.length === 0 ? 'no arguments' : declared.map((p) => p.name.toUpperCase()).join(' ')
    throw new UsageError(`"${group} ${command.name}" takes ${what}, got ${parsed.positionals.length}.`, command)
  }
  const positional: Record<string, string> = {}
  declared.forEach((p, i) => {
    const v = parsed.positionals[i] ?? ''
    if (v === '') throw new UsageError(`${p.name.toUpperCase()} must not be empty.`, command)
    positional[p.name] = v
  })

  for (const [k, s] of Object.entries(specs)) {
    const v = values[k]
    if (s.required && !s.orData && v === undefined) throw new UsageError(`Missing required flag --${k}.`, command)
    if (s.type === 'string' && v === '') throw new UsageError(`--${k} must not be empty.`, command)
  }

  const args: Args = {
    positional,
    string: (k) => {
      const v = values[k]
      return typeof v === 'string' ? v : undefined
    },
    need: (k) => {
      const v = values[k]
      if (typeof v !== 'string') throw new UsageError(`Missing required flag --${k}.`, command)
      return v
    },
    flag: (k) => values[k] === true,
  }
  const globals: Globals = {
    json: values.json === true,
    api: args.string('api'),
    profile: args.string('profile'),
  }
  return { kind: 'run', command, args, globals }
}

// Parse a positive integer flag (e.g. --max); rejects 0, negatives, decimals and junk.
export function positiveInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined
  if (!/^\d+$/.test(value) || Number(value) < 1 || !Number.isSafeInteger(Number(value))) {
    throw new UsageError(`--${flag} must be a positive integer, got "${value}".`)
  }
  return Number(value)
}

export function usageLine<Ctx>(c: Command<Ctx>): string {
  const pos = (c.positionals ?? []).map((p) => p.name.toUpperCase())
  const opts = Object.entries(c.options ?? {}).map(([k, s]) => {
    const flag = s.type === 'boolean' ? `--${k}` : `--${k} ${s.placeholder ?? k.toUpperCase()}`
    return s.required ? flag : `[${flag}]`
  })
  return ['sola', c.group, c.name, ...pos, ...opts].join(' ')
}

function optionLines(specs: Record<string, OptionSpec>): string[] {
  const rows = Object.entries(specs).map(([k, s]) => {
    const left = s.type === 'boolean' ? `--${k}` : `--${k} ${s.placeholder ?? k.toUpperCase()}`
    return [left, s.describe + (s.required ? ' (required)' : '')] as const
  })
  const width = Math.max(...rows.map(([l]) => l.length))
  return rows.map(([l, r]) => `  ${l.padEnd(width)}  ${r}`)
}

export function commandHelp<Ctx>(c: Command<Ctx>): string {
  const lines = [`Usage: ${usageLine(c)}`, '', c.describe]
  if (c.aliases?.length) lines.push('', `Aliases: ${c.aliases.map((a) => `${c.group} ${a}`).join(', ')}`)
  if (c.positionals?.length) {
    lines.push('', 'Arguments:', ...c.positionals.map((p) => `  ${p.name.toUpperCase()}  ${p.describe}`))
  }
  if (c.options && Object.keys(c.options).length) lines.push('', 'Options:', ...optionLines(c.options))
  lines.push('', 'Global options:', ...optionLines(globalOptions))
  if (c.examples?.length) lines.push('', 'Examples:', ...c.examples.map((e) => `  ${e}`))
  return lines.join('\n')
}

function groupHelp<Ctx>(group: string, cs: readonly Command<Ctx>[]): string {
  const width = Math.max(...cs.map((c) => c.name.length))
  return [
    `Usage: sola ${group} <command> [options]`,
    '',
    'Commands:',
    ...cs.map((c) => `  ${c.group} ${c.name.padEnd(width)}  ${c.describe.split('\n')[0]}`),
    '',
    `Run "sola ${group} <command> --help" for a command's options.`,
  ].join('\n')
}

function rootHelp<Ctx>(cs: readonly Command<Ctx>[]): string {
  const width = Math.max(...cs.map((c) => `${c.group} ${c.name}`.length))
  return [
    'Usage: sola <group> <command> [options]',
    '',
    'Commands:',
    ...cs.map((c) => `  ${`${c.group} ${c.name}`.padEnd(width)}  ${c.describe.split('\n')[0]}`),
    '',
    'Global options:',
    ...optionLines(globalOptions),
    '',
    'Exit codes: 0 ok, 1 API error, 2 usage error.',
  ].join('\n')
}
