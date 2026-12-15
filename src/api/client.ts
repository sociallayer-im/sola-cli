// Typed client for the solax v2 API (types generated into ./schema.d.ts by `pnpm gen:api`).
import createClient from 'openapi-fetch'
import type { components, paths } from './schema.d.ts'

export type Schemas = components['schemas']
export type User = Schemas['User']
export type UserRef = Schemas['UserRef']
export type Group = Schemas['Group']
export type Event = Schemas['Event']
export type EventSummary = Schemas['EventSummary']
export type Participant = Schemas['Participant']
// `code` is widened: the CLI adds its own (`network_error`, `http_<status>`, `unauthorized`).
export type ErrorBody = Omit<Schemas['Error']['error'], 'code'> & { code: string }

export type Client = ReturnType<typeof createClient<paths>>

// An error answer from the API (or a transport failure, code `network_error`).
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string[]> | undefined
  readonly body: unknown
  constructor(status: number, body: ErrorBody & { [k: string]: unknown }, raw: unknown = { error: body }) {
    super(body.message)
    this.status = status
    this.code = body.code
    this.fields = body.fields
    this.body = raw
  }
}

// The generated paths carry the `/api/v2` prefix (the document has no `servers`), so the client's base URL is
// the API URL with that suffix removed. Both `https://host/api/v2` and `https://host` work as --api values.
export function makeClient(api: string, token: string | undefined): Client {
  const baseUrl = api.replace(/\/api\/v2$/, '')
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  return createClient<paths>({ baseUrl, headers })
}

function isErrorBody(v: unknown): v is { error: ErrorBody } {
  if (v === null || typeof v !== 'object' || !('error' in v)) return false
  const e = (v as { error: unknown }).error
  return e !== null && typeof e === 'object' && typeof (e as ErrorBody).code === 'string' && typeof (e as ErrorBody).message === 'string'
}

type Result<D> = { data?: D; error?: unknown; response: Response }

// Await an openapi-fetch call: resolve with the data and HTTP status, or throw ApiError.
export async function send<D>(api: string, call: Promise<Result<D>>): Promise<{ data: D; status: number }> {
  let r: Result<D>
  try {
    r = await call
  } catch (err) {
    // A fixed message: the exception text can quote request headers, credentials included (e.g. a Headers error on a
    // malformed token). Only a system error code such as ECONNREFUSED is added.
    const code = (err as { cause?: { code?: unknown } }).cause?.code
    const detail = typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code) ? ` (${code})` : ''
    throw new ApiError(0, { code: 'network_error', message: `Could not reach ${api}${detail}.` })
  }
  if (r.response.ok && r.error === undefined) return { data: r.data as D, status: r.response.status }
  const status = r.response.status
  if (isErrorBody(r.error)) throw new ApiError(status, r.error.error, r.error)
  const text = typeof r.error === 'string' ? r.error.slice(0, 200) : ''
  throw new ApiError(status, {
    code: `http_${status}`,
    message: `${r.response.statusText || 'HTTP error'}${text ? `: ${text}` : ''}`,
  }, r.error ?? null)
}
