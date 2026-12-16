// Thin commands over one API operation: positionals fill the path, flags fill the query and the JSON body.
// Most commands are declared with `op()`; hand-written ones (sign-in, event create, ...) reuse `fieldOptions` and
// `buildBody` for their body flags.
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { Args, Command, OptionSpec } from './args.ts'
import { UsageError } from './args.ts'
import type { Client } from './api/client.ts'
import type { paths } from './api/schema.d.ts'
import type { Context } from './context.ts'
import { auto } from './format.ts'
import { assertTimeZone, isLocalTime, toUtc } from './time.ts'

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'
// API paths that have `M` (checked at compile time: a path or method the API dropped fails `pnpm typecheck`).
export type PathWith<M extends Method> = { [P in keyof paths]: paths[P][M] extends undefined ? never : P }[keyof paths]

// How a flag's text becomes a JSON value.
//   string   as is              int/number  validated number       bool  true|false (also yes|no)
//   list     comma-separated -> string array                        json  any JSON value
//   time     ISO with offset, or local "YYYY-MM-DD HH:mm" read in the command's --timezone -> RFC 3339 UTC
//   tz       an IANA zone (validated)
export type Kind = 'string' | 'int' | 'number' | 'bool' | 'list' | 'json' | 'time' | 'tz'

export interface Field {
  // API name; a dotted key (`social_profile.headline`) sets a nested body field.
  key: string
  kind: Kind
  describe: string
  // Flag name (default: the last key segment with `_` as `-`).
  flag?: string
  required?: boolean
  // Allowed values (checked before any request).
  values?: readonly string[]
  // time: a local time without --timezone is sent without offset (the API reads it in the event's zone).
  serverLocal?: boolean
  // The value `none` sends null (clears the field).
  noneIsNull?: boolean
  // Custom conversion of the flag text (after `none` and `values`), for values with their own shorthand.
  parse?: (raw: string, flag: string) => unknown
}

export function flagName(f: Field): string {
  return f.flag ?? (f.key.split('.').at(-1) ?? f.key).replaceAll('_', '-')
}

const placeholders: Record<Kind, string> = {
  string: 'TEXT',
  int: 'N',
  number: 'NUM',
  bool: 'true|false',
  list: 'A,B',
  json: 'JSON|@FILE',
  time: 'TIME',
  tz: 'TZ',
}

// `body`: the fields are body fields, so required ones may come in --data instead.
export function fieldOptions(fields: readonly Field[], body = false): Record<string, OptionSpec> {
  const out: Record<string, OptionSpec> = {}
  for (const f of fields) {
    const spec: OptionSpec = {
      type: 'string',
      describe: f.values ? `${f.describe} (${f.values.join(', ')})` : f.describe,
      placeholder: f.values && f.values.length <= 4 ? f.values.join('|') : placeholders[f.kind],
    }
    if (f.required) spec.required = true
    if (f.required && body) spec.orData = true
    out[flagName(f)] = spec
  }
  return out
}

export const dataOption: Record<string, OptionSpec> = {
  data: {
    type: 'string',
    describe: 'Request body as a JSON object, or @FILE to read it from a file; flags override its fields',
    placeholder: 'JSON|@FILE',
  },
}

// Convert one flag value (already known to be present and non-empty).
export function convert(f: Field, raw: string, tz: string | undefined): unknown {
  const flag = flagName(f)
  if (f.noneIsNull && raw === 'none') return null
  if (f.values && !f.values.includes(raw)) throw new UsageError(`--${flag} must be one of ${f.values.join(', ')}; got "${raw}".`)
  if (f.parse) return f.parse(raw, flag)
  switch (f.kind) {
    case 'string':
      return raw
    case 'int': {
      if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new UsageError(`--${flag} must be an integer, got "${raw}".`)
      return Number(raw)
    }
    case 'number': {
      const n = Number(raw)
      if (!/^-?\d+(\.\d+)?$/.test(raw) || !Number.isFinite(n)) throw new UsageError(`--${flag} must be a number, got "${raw}".`)
      return n
    }
    case 'bool': {
      const v = raw.toLowerCase()
      if (v === 'true' || v === 'yes') return true
      if (v === 'false' || v === 'no') return false
      throw new UsageError(`--${flag} must be true or false, got "${raw}".`)
    }
    case 'list':
      return raw.split(',').map((s) => s.trim()).filter((s) => s !== '')
    case 'json':
      return readJson(raw, flag)
    case 'time':
      if (tz === undefined && f.serverLocal && isLocalTime(raw)) return raw.replace(' ', 'T')
      return toUtc(raw, tz, flag)
    case 'tz':
      return assertTimeZone(raw)
  }
}

// A JSON flag value: inline JSON, or @FILE holding JSON.
export function readJson(raw: string, flag: string): unknown {
  let text = raw
  if (raw.startsWith('@')) {
    try {
      text = readFileSync(raw.slice(1), 'utf8')
    } catch (err) {
      throw new UsageError(`--${flag}: cannot read ${raw.slice(1)}: ${(err as Error).message}`)
    }
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new UsageError(`--${flag} must be JSON (or @FILE holding JSON), got "${raw}".`)
  }
}

function setPath(target: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split('.')
  let node = target
  for (const part of parts.slice(0, -1)) {
    const next = node[part]
    if (next === null || typeof next !== 'object' || Array.isArray(next)) node[part] = {}
    node = node[part] as Record<string, unknown>
  }
  node[parts.at(-1) ?? key] = value
}

// `--data` as an object: inline JSON or @FILE.
async function readData(raw: string | undefined): Promise<Record<string, unknown>> {
  if (raw === undefined) return {}
  let text = raw
  if (raw.startsWith('@')) {
    try {
      text = await readFile(raw.slice(1), 'utf8')
    } catch (err) {
      throw new UsageError(`--data: cannot read ${raw.slice(1)}: ${(err as Error).message}`)
    }
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new UsageError('--data must be a JSON object (or @FILE holding one).')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new UsageError('--data must be a JSON object.')
  return value as Record<string, unknown>
}

// --data is read and parsed once per invocation (the request and the list of secrets to redact see the same value).
const parsedData = new WeakMap<Args, Promise<Record<string, unknown>>>()

// This invocation's --data as an object (a fresh copy: callers may change it).
export async function dataOf(args: Args): Promise<Record<string, unknown>> {
  let data = parsedData.get(args)
  if (!data) parsedData.set(args, (data = readData(args.string('data'))))
  return structuredClone(await data)
}

// The zone local --start/--end style times are read in: the command's --timezone flag when it has one.
function zoneOf(args: Args): string | undefined {
  const tz = args.string('timezone')
  return tz === undefined ? undefined : assertTimeZone(tz)
}

// Fields given as flags, as a (possibly nested) object. Only flags that were passed are included.
export function collect(fields: readonly Field[], args: Args, base: Record<string, unknown> = {}): Record<string, unknown> {
  const out = structuredClone(base)
  const tz = zoneOf(args)
  for (const f of fields) {
    const raw = args.string(flagName(f))
    if (raw !== undefined) setPath(out, f.key, convert(f, raw, tz))
  }
  return out
}

// The request body: --data first, then the flags over it.
export async function buildBody(fields: readonly Field[], args: Args): Promise<Record<string, unknown>> {
  const body = collect(fields, args, await dataOf(args))
  for (const f of fields) {
    if (f.required && getPath(body, f.key) === undefined) throw new UsageError(`Missing required flag --${flagName(f)} (or "${f.key}" in --data).`)
  }
  return body
}

function getPath(o: Record<string, unknown>, key: string): unknown {
  let v: unknown = o
  for (const p of key.split('.')) v = v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[p] : undefined
  return v
}

// Shorthands for field lists.
export const s = (key: string, describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'string', describe, ...extra })
export const int = (key: string, describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'int', describe, ...extra })
export const num = (key: string, describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'number', describe, ...extra })
export const bool = (key: string, describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'bool', describe, ...extra })
export const list = (key: string, describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'list', describe, ...extra })
export const json = (key: string, describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'json', describe, ...extra })
export const time = (key: string, describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'time', describe, ...extra })
export const tz = (key: string, describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'tz', describe, ...extra })
export const oneOf = (key: string, values: readonly string[], describe: string, extra: Partial<Field> = {}): Field => ({ key, kind: 'string', describe, values, ...extra })

// Common query fields.
export const limit = int('limit', 'Page size')
export const cursor = s('cursor', '`next_cursor` of the previous page')
export const page = int('page', 'Page number, from 1')
export const paged = [limit, cursor]

export interface Positional {
  name: string
  describe: string
  // Where the value goes: the path parameter of the same name (default), or a query field.
  query?: string
}

export interface OpSpec<M extends Method> {
  group: string
  name: string
  aliases?: string[]
  describe: string
  method: M
  path: PathWith<M>
  positionals?: Positional[]
  query?: Field[]
  // Body fields; `body: []` still takes --data. Absent: the operation has no body.
  body?: Field[]
  // Flags read by the command itself, not sent (e.g. --timezone for the `time` fields).
  options?: Record<string, OptionSpec>
  // Checks the built body (flags over --data) before the request, e.g. that exactly one of several fields is given.
  check?: (body: Record<string, unknown>) => void
  // Sends the saved token when there is one; true: fails locally, before any request, when signed out.
  auth?: boolean
  // multipart upload of the file named by --file.
  upload?: boolean
  // Response is text (iCalendar, SVG, CSV), printed as is (as a JSON string under --json).
  text?: boolean
  // Readable output. Default: `auto` for a body, or `done` for an empty answer.
  readable?: (data: never, args: Args) => string
  // Readable output for an empty (204) answer.
  done?: (args: Args) => string
  examples?: string[]
}

type Result = { data?: unknown; error?: unknown; response: Response }
type Call = (url: string, init: Record<string, unknown>) => Promise<Result>

export function callApi(client: Client, method: Method, path: string, init: Record<string, unknown>): Promise<Result> {
  const fn = (client as unknown as Record<string, Call>)[method.toUpperCase()]
  if (!fn) throw new Error(`unsupported method ${method}`)
  return fn(path, init)
}

export function op<M extends Method>(spec: OpSpec<M>): Command<Context> {
  const options: Record<string, OptionSpec> = { ...fieldOptions(spec.query ?? []) }
  // A field flagged --data (an API field named `data`) would be swallowed by the whole-body --data: rename its flag.
  const shadowed = [...(spec.query ?? []), ...(spec.body ?? [])].find((f) => flagName(f) === 'data')
  if (shadowed) throw new Error(`${spec.group} ${spec.name}: field "${shadowed.key}" needs a flag other than --data`)
  if (spec.body) Object.assign(options, fieldOptions(spec.body, true), dataOption)
  if (spec.options) Object.assign(options, spec.options)
  if (spec.upload) options.file = { type: 'string', required: true, describe: 'Path of the file to upload', placeholder: 'PATH' }
  const positionals: Positional[] = spec.positionals ?? pathParams(spec.path).map((name) => ({ name, describe: name }))
  const command: Command<Context> = {
    group: spec.group,
    name: spec.name,
    describe: spec.describe,
    positionals: positionals.map((p) => ({ name: p.name, describe: p.describe })),
    options,
    api: [`${spec.method.toUpperCase()} ${spec.path}`],
    async run(ctx, args) {
      const pathValues: Record<string, string> = {}
      const query = collect(spec.query ?? [], args)
      for (const p of positionals) {
        const v = args.positional[p.name] ?? ''
        if (p.query) query[p.query] = v
        else pathValues[p.name] = v
      }
      const init: Record<string, unknown> = { params: { path: pathValues, query } }
      if (spec.body) {
        const body = await buildBody(spec.body, args)
        spec.check?.(body)
        init.body = body
      }
      if (spec.upload) init.body = await formWithFile(args.need('file'))
      // Bytes, decoded here: Response.text() would drop a byte order mark (the CSV exports start with one for Excel).
      if (spec.text) init.parseAs = 'arrayBuffer'
      const client = spec.auth ? ctx.authed() : ctx.client
      const { data } = await ctx.send(callApi(client, spec.method, spec.path, init))
      if (spec.text) {
        const text = data instanceof ArrayBuffer ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(data) : ''
        ctx.print(text, () => text)
        return
      }
      if (data === undefined || data === null) {
        ctx.print(data ?? null, () => (spec.done ? spec.done(args) : data === null ? 'None.' : 'Done.'))
        return
      }
      ctx.print(data, () => (spec.readable ? spec.readable(data as never, args) : auto(data)))
    },
  }
  if (spec.aliases) command.aliases = spec.aliases
  if (spec.examples) command.examples = spec.examples
  return command
}

export function pathParams(path: string): string[] {
  return [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '')
}

async function formWithFile(path: string): Promise<FormData> {
  let bytes: Buffer
  try {
    bytes = await readFile(path)
  } catch (err) {
    throw new UsageError(`--file: cannot read ${path}: ${(err as Error).message}`)
  }
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(bytes)]), path.split(/[\\/]/).at(-1) ?? 'file')
  return form
}

// A hand-written command's JSON body: --data first, then the values from flags (undefined ones are left out).
export async function withData<T extends Record<string, unknown>>(args: Args, values: Record<string, unknown>): Promise<T> {
  const body = await dataOf(args)
  for (const [k, v] of Object.entries(values)) if (v !== undefined) body[k] = v
  return body as T
}

// Required fields that may come from a flag or from --data: `fields` maps the body key to its flag.
export function requireKeys(body: Record<string, unknown>, fields: Record<string, string>): void {
  for (const [key, flag] of Object.entries(fields)) {
    if (body[key] === undefined) throw new UsageError(`Missing required flag --${flag} (or "${key}" in --data).`)
  }
}
