// OAuth provider (solax docs/api.md "OAuth provider"): the developer portal, your grants and the admin console (v2),
// and the protocol endpoints, which keep legacy's paths outside /api/v2 (`/.well-known/*`, `/api/v1/oauth/*`) and
// answer RFC 6749 errors `{error, error_description}`. One-time values (client secrets, tokens) can go to a new
// owner-only file (--credentials-out, --out) instead of the terminal.
import { createHash, randomBytes } from 'node:crypto'
import { open, readFile, unlink } from 'node:fs/promises'
import type { Args, Command, OptionSpec } from '../args.ts'
import { UsageError } from '../args.ts'
import { ApiError } from '../api/client.ts'
import type { Context } from '../context.ts'
import { auto, autoTable, kv, more } from '../format.ts'
import { bool, buildBody, callApi, dataOption, type Field, fieldOptions, limit, list, oneOf, op, page, s } from '../op.ts'

const appArg = [{ name: 'id', describe: 'Application id' }]

// ---- files ----

// Reserve a new owner-only file before the call, so a one-time value is never lost to an existing path; the file
// is removed again when the call fails.
export async function savePrivately<T>(path: string, call: () => Promise<T>): Promise<T> {
  let file
  try {
    file = await open(path, 'wx', 0o600)
  } catch (err) {
    throw new UsageError(`Cannot create ${path}: ${(err as Error).message} (it must not exist yet).`)
  }
  let ok = false
  try {
    const result = await call()
    await file.writeFile(JSON.stringify(result, null, 2) + '\n')
    ok = true
    return result
  } finally {
    await file.close()
    if (!ok) await unlink(path).catch(() => {})
  }
}

async function readJsonFile(path: string, flag: string): Promise<Record<string, unknown>> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    throw new UsageError(`--${flag}: cannot read ${path}: ${(err as Error).message}`)
  }
  try {
    const v = JSON.parse(text) as unknown
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {
    // reported below
  }
  throw new UsageError(`--${flag}: ${path} must hold a JSON object.`)
}

async function stringFrom(path: string, flag: string, key: string): Promise<string> {
  const v = (await readJsonFile(path, flag))[key]
  if (typeof v !== 'string' || v === '') throw new UsageError(`--${flag}: no ${key} in ${path}.`)
  return v
}

// ---- protocol requests ----

export function originOf(api: string): string {
  return api.replace(/\/api\/v2$/, '')
}

interface Request {
  query?: Record<string, string | undefined>
  json?: Record<string, unknown>
  form?: Record<string, string | undefined>
  bearer?: string | undefined
  basic?: { id: string; secret: string }
}

const formEncode = (v: string) => new URLSearchParams({ v }).toString().slice(2)

// RFC 6749 §2.3.1: id and secret are form-encoded before Basic.
export function basicAuth(id: string, secret: string): string {
  return `Basic ${Buffer.from(`${formEncode(id)}:${formEncode(secret)}`).toString('base64')}`
}

// A protocol endpoint at the API's origin. Errors become ApiError with the OAuth error code.
export async function protocol(ctx: Context, method: 'GET' | 'POST', path: string, req: Request = {}): Promise<unknown> {
  const origin = originOf(ctx.session.api)
  const url = new URL(origin + path)
  for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined) url.searchParams.set(k, v)
  const headers: Record<string, string> = { Accept: 'application/json' }
  let body: string | undefined
  if (req.json) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(req.json)
  } else if (req.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    const form = new URLSearchParams()
    for (const [k, v] of Object.entries(req.form)) if (v !== undefined) form.set(k, v)
    body = form.toString()
  }
  if (req.bearer !== undefined) headers.Authorization = `Bearer ${req.bearer}`
  else if (req.basic) headers.Authorization = basicAuth(req.basic.id, req.basic.secret)
  let res: Response
  try {
    res = await fetch(url, body === undefined ? { method, headers } : { method, headers, body })
  } catch (err) {
    // A fixed message, as in `send`: the exception text could quote the headers (credentials).
    const code = (err as { cause?: { code?: unknown } }).cause?.code
    const detail = typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code) ? ` (${code})` : ''
    throw new ApiError(0, { code: 'network_error', message: `Could not reach ${origin}${detail}.` })
  }
  const text = await res.text()
  let data: unknown = null
  try {
    data = text === '' ? null : JSON.parse(text)
  } catch {
    data = text
  }
  if (res.ok) return data
  const e = data !== null && typeof data === 'object' ? (data as { error?: unknown; error_description?: unknown }) : {}
  if (typeof e.error === 'string') {
    throw new ApiError(res.status, { code: e.error, message: typeof e.error_description === 'string' ? e.error_description : e.error }, data)
  }
  throw new ApiError(res.status, { code: `http_${res.status}`, message: `${res.statusText || 'HTTP error'}${typeof data === 'string' && data ? `: ${data.slice(0, 200)}` : ''}` }, data)
}

const SCOPES = 'openid profile email phone wallet groups:read events:read badges:read tickets:read events:write social_profile:read social_profile:write'

// Scopes given as `a,b` or `a b`, sent space-separated.
export function scopeParam(raw: string): string {
  return raw.split(/[\s,]+/).filter((x) => x !== '').join(' ')
}

const str = (type: 'string' | 'boolean', describe: string, extra: Partial<OptionSpec> = {}): OptionSpec => ({ type, describe, ...extra })

const authorizeOptions: Record<string, OptionSpec> = {
  'client-id': str('string', 'client_id', { required: true, placeholder: 'ID' }),
  'redirect-uri': str('string', 'A registered redirect URI (exact match)', { required: true, placeholder: 'URL' }),
  scope: str('string', `Scopes, comma- or space-separated: ${SCOPES}`, { required: true, placeholder: 'A,B' }),
  'code-challenge': str('string', 'PKCE S256 challenge (see `sola oauth pkce`)', { required: true, placeholder: 'TEXT' }),
  state: str('string', 'Opaque state echoed back'),
  nonce: str('string', 'OIDC nonce, copied into the id_token'),
}

function authorizeParams(args: Args): Record<string, string | undefined> {
  return {
    client_id: args.need('client-id'),
    redirect_uri: args.need('redirect-uri'),
    response_type: 'code',
    scope: scopeParam(args.need('scope')),
    code_challenge: args.need('code-challenge'),
    code_challenge_method: 'S256',
    state: args.string('state'),
    nonce: args.string('nonce'),
  }
}

const clientOptions: Record<string, OptionSpec> = {
  'client-id': str('string', 'client_id (a public client needs only this)', { placeholder: 'ID' }),
  'credentials-file': str('string', 'JSON file with client_id and client_secret (from app-create/app-rotate-secret --credentials-out); or set SOLA_OAUTH_CLIENT_SECRET', { placeholder: 'FILE' }),
}

// The client: --client-id and/or --credentials-file; the secret never comes from a flag (shell history).
async function clientCredentials(ctx: Context, args: Args): Promise<{ id: string; secret: string | undefined }> {
  const file = args.string('credentials-file')
  const creds = file ? await readJsonFile(file, 'credentials-file') : {}
  const id = args.string('client-id') ?? (typeof creds.client_id === 'string' ? creds.client_id : undefined)
  if (!id) throw new UsageError('Give --client-id or --credentials-file.')
  const secret = typeof creds.client_secret === 'string' && creds.client_secret !== '' ? creds.client_secret : ctx.io.env.SOLA_OAUTH_CLIENT_SECRET || undefined
  return { id, secret }
}

// Confidential clients authenticate with HTTP Basic; public ones send client_id in the body.
function withClient(client: { id: string; secret: string | undefined }, form: Record<string, string | undefined>): Request {
  return client.secret ? { form, basic: { id: client.id, secret: client.secret } } : { form: { ...form, client_id: client.id } }
}

async function accessToken(ctx: Context, args: Args): Promise<string> {
  const file = args.string('token-file')
  if (file) return stringFrom(file, 'token-file', 'access_token')
  const env = ctx.io.env.SOLA_OAUTH_ACCESS_TOKEN
  if (!env) throw new UsageError('Give --token-file or set SOLA_OAUTH_ACCESS_TOKEN.')
  return env
}

const tokenFileOption = { 'token-file': str('string', 'JSON file holding access_token (from `sola oauth token --out`); or set SOLA_OAUTH_ACCESS_TOKEN', { placeholder: 'FILE' }) }

const discovery: Command<Context> = {
  group: 'oauth',
  name: 'discovery',
  describe: 'The OpenID discovery document (/.well-known/openid-configuration): issuer, endpoints, scopes.',
  async run(ctx) {
    const data = await protocol(ctx, 'GET', '/.well-known/openid-configuration')
    ctx.print(data, () => auto(data))
  },
}

const jwks: Command<Context> = {
  group: 'oauth',
  name: 'jwks',
  describe: 'The keys that sign id_tokens (/.well-known/jwks.json).',
  async run(ctx) {
    const data = await protocol(ctx, 'GET', '/.well-known/jwks.json')
    ctx.print(data, () => autoTable((data as { keys?: unknown[] } | null)?.keys ?? [], ['kid', 'kty', 'alg', 'use'], 'No keys.'))
  },
}

export function pkcePair(): { code_verifier: string; code_challenge: string; code_challenge_method: 'S256' } {
  const verifier = randomBytes(32).toString('base64url')
  return { code_verifier: verifier, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }
}

const pkce: Command<Context> = {
  group: 'oauth',
  name: 'pkce',
  describe: 'Make a PKCE pair locally (no request): keep code_verifier for `oauth token`, send code_challenge.',
  async run(ctx) {
    const pair = pkcePair()
    ctx.print(pair, () => kv(Object.entries(pair)))
  },
}

const authorizeInfo: Command<Context> = {
  group: 'oauth',
  name: 'authorize-info',
  describe: 'Check an authorization request and show what the consent page would (app, owner, scopes); session optional.',
  options: authorizeOptions,
  examples: ['sola oauth authorize-info --client-id CLIENT --redirect-uri https://example.com/cb --scope openid,profile --code-challenge CHALLENGE'],
  async run(ctx, args) {
    const data = await protocol(ctx, 'GET', '/api/v1/oauth/authorize', { query: authorizeParams(args), bearer: ctx.session.token })
    ctx.print(data, () => auto(data))
  },
}

const authorize: Command<Context> = {
  group: 'oauth',
  name: 'authorize',
  describe: 'Answer an authorization request as yourself: allow gives {code, redirect_uri, state} (the code lives 60 s).',
  options: {
    ...authorizeOptions,
    decision: str('string', 'allow (default; records the grant), deny, or trusted (only when consent may be skipped)', { placeholder: 'allow|deny|trusted' }),
  },
  examples: ['sola oauth authorize --client-id CLIENT --redirect-uri https://example.com/cb --scope openid,profile --code-challenge CHALLENGE --state xyz'],
  async run(ctx, args) {
    const decision = args.string('decision') ?? 'allow'
    if (!['allow', 'deny', 'trusted'].includes(decision)) throw new UsageError(`--decision must be one of allow, deny, trusted; got "${decision}".`)
    ctx.authed()
    const data = await protocol(ctx, 'POST', '/api/v1/oauth/authorize', { json: { ...authorizeParams(args), decision }, bearer: ctx.session.token })
    ctx.print(data, () => auto(data))
  },
}

// An answer without its one-time values (they went to a file).
const omit = (data: unknown, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(data !== null && typeof data === 'object' ? data : {}).filter(([k]) => !keys.includes(k)))

const token: Command<Context> = {
  group: 'oauth',
  name: 'token',
  describe: 'Exchange a code, or refresh a token, at the token endpoint. --out saves the tokens to a new private file.',
  options: {
    ...clientOptions,
    'grant-type': str('string', 'authorization_code (default) or refresh_token', { placeholder: 'authorization_code|refresh_token' }),
    code: str('string', 'authorization_code: the code from `oauth authorize`'),
    'redirect-uri': str('string', 'authorization_code: the redirect URI the code was issued for', { placeholder: 'URL' }),
    'code-verifier': str('string', 'authorization_code: the PKCE verifier'),
    'token-file': str('string', 'refresh_token: JSON file holding refresh_token (an earlier --out)', { placeholder: 'FILE' }),
    scope: str('string', 'refresh_token: narrow to some of the granted scopes', { placeholder: 'A,B' }),
    out: str('string', 'Save the token response to this new owner-only file; tokens are not printed', { placeholder: 'FILE' }),
  },
  examples: [
    'sola oauth token --credentials-file ./qa.json --code CODE --redirect-uri https://example.com/cb --code-verifier VERIFIER --out ./tok.json',
    'sola oauth token --credentials-file ./qa.json --grant-type refresh_token --token-file ./tok.json --out ./tok2.json',
  ],
  async run(ctx, args) {
    const grant = args.string('grant-type') ?? 'authorization_code'
    let form: Record<string, string | undefined>
    if (grant === 'authorization_code') {
      const code = args.string('code')
      const redirect = args.string('redirect-uri')
      const verifier = args.string('code-verifier')
      if (!code || !redirect || !verifier) throw new UsageError('authorization_code needs --code, --redirect-uri and --code-verifier.')
      form = { grant_type: grant, code, redirect_uri: redirect, code_verifier: verifier }
    } else if (grant === 'refresh_token') {
      const file = args.string('token-file')
      if (!file) throw new UsageError('refresh_token needs --token-file.')
      const scope = args.string('scope')
      form = { grant_type: grant, refresh_token: await stringFrom(file, 'token-file', 'refresh_token'), scope: scope === undefined ? undefined : scopeParam(scope) }
    } else {
      throw new UsageError(`--grant-type must be authorization_code or refresh_token; got "${grant}".`)
    }
    const client = await clientCredentials(ctx, args)
    const call = () => protocol(ctx, 'POST', '/api/v1/oauth/token', withClient(client, form))
    const out = args.string('out')
    if (!out) {
      const data = await call()
      ctx.print(data, () => auto(data))
      return
    }
    const safe = { ...omit(await savePrivately(out, call), ['access_token', 'refresh_token', 'id_token']), out }
    ctx.print(safe, () => `${auto(safe)}\n\nTokens saved to ${out}.`)
  },
}

const userinfo: Command<Context> = {
  group: 'oauth',
  name: 'userinfo',
  describe: "UserInfo with an OAuth access token (not your sola session): the granted scopes' claims.",
  options: tokenFileOption,
  examples: ['sola oauth userinfo --token-file ./tok.json'],
  async run(ctx, args) {
    const data = await protocol(ctx, 'GET', '/api/v1/oauth/userinfo', { bearer: await accessToken(ctx, args) })
    ctx.print(data, () => auto(data))
  },
}

const identity: Command<Context> = {
  group: 'oauth',
  name: 'identity',
  describe: "Identity assertion with an OAuth access token (flag oauth_identity): subject, and a group's membership.",
  options: { ...tokenFileOption, 'group-id': str('string', 'Also assert membership of this group (token needs groups:read)', { placeholder: 'ID' }) },
  async run(ctx, args) {
    const data = await protocol(ctx, 'GET', '/api/v1/oauth/identity', { query: { group_id: args.string('group-id') }, bearer: await accessToken(ctx, args) })
    ctx.print(data, () => auto(data))
  },
}

const revoke: Command<Context> = {
  group: 'oauth',
  name: 'revoke',
  describe: 'Revoke a token as the client holding it (RFC 7009); the refresh token ends the whole chain. Always ok.',
  options: {
    ...clientOptions,
    'token-file': str('string', 'JSON file holding the tokens (from `oauth token --out`)', { required: true, placeholder: 'FILE' }),
    which: str('string', 'Which token in the file (default refresh)', { placeholder: 'refresh|access' }),
  },
  examples: ['sola oauth revoke --credentials-file ./qa.json --token-file ./tok2.json'],
  async run(ctx, args) {
    const which = args.string('which') ?? 'refresh'
    if (which !== 'refresh' && which !== 'access') throw new UsageError(`--which must be refresh or access; got "${which}".`)
    const value = await stringFrom(args.need('token-file'), 'token-file', `${which}_token`)
    const client = await clientCredentials(ctx, args)
    const data = await protocol(ctx, 'POST', '/api/v1/oauth/revoke', withClient(client, { token: value }))
    ctx.print(data, () => auto(data))
  },
}

const wifiAdmission: Command<Context> = {
  group: 'oauth',
  name: 'wifi-admission',
  describe: 'Surf provider (flag wifi_admission): a code for a venue member by email, for a 60-second Wi-Fi token.',
  options: {
    'client-id': authorizeOptions['client-id'] as OptionSpec,
    'redirect-uri': authorizeOptions['redirect-uri'] as OptionSpec,
    'code-challenge': authorizeOptions['code-challenge'] as OptionSpec,
    email: str('string', "The member's email", { required: true, placeholder: 'EMAIL' }),
    scope: str('string', 'Scope (default wifi:admission)', { placeholder: 'A,B' }),
    state: str('string', 'Opaque state echoed back'),
  },
  async run(ctx, args) {
    const data = await protocol(ctx, 'POST', '/api/v1/oauth/wifi_admission', {
      json: {
        client_id: args.need('client-id'),
        redirect_uri: args.need('redirect-uri'),
        response_type: 'code',
        scope: scopeParam(args.string('scope') ?? 'wifi:admission'),
        code_challenge: args.need('code-challenge'),
        code_challenge_method: 'S256',
        state: args.string('state'),
        email: args.need('email'),
      },
    })
    ctx.print(data, () => auto(data))
  },
}

// ---- developer portal (v2) ----

const appFields = (create: boolean): Field[] => [
  s('name', 'Name (up to 100 characters; not a platform name)', create ? { required: true } : {}),
  s('description', 'Shown on the consent page (none clears it)', { noneIsNull: true }),
  s('logo_url', 'Logo URL (none clears it)', { noneIsNull: true }),
  s('homepage_url', 'Homepage URL (none clears it)', { noneIsNull: true }),
  list('redirect_uris', 'Redirect URIs (http(s), a host, no fragment; matched exactly; an active app needs one)'),
  list('allowed_scopes', `Scopes the app may request (default at registration: all): ${SCOPES.replaceAll(' ', ',')}`),
  oneOf('status', ['draft', 'active', 'disabled'], 'Status (active: usable now)'),
  s('accent_color', 'Consent page colour #rrggbb (flag oauth_accent_color; none clears it)', { noneIsNull: true }),
  ...(create
    ? [bool('confidential', 'false: a public client (no secret, PKCE only); fixed at registration'), s('group_id', 'Register for this group (its managers)', { flag: 'group' })]
    : []),
]

type App = { id: string; name: string; client_id: string; status: string; confidential: boolean; client_secret?: string | null; reviewed?: boolean; disabled_by_admin?: boolean }

const appLine = (verb: string) => (a: App) =>
  `${verb} application ${a.name} (${a.id}): client_id ${a.client_id}, ${a.status}${a.reviewed ? ', reviewed' : ''}${a.disabled_by_admin ? ', disabled by an admin' : ''}.`

const credentialsOut = { 'credentials-out': str('string', 'Save the answer with client_secret to this new owner-only file instead of printing the secret', { placeholder: 'FILE' }) }

// The secret is shown once: to the file with --credentials-out (not printed), else printed with a reminder.
async function withSecret(ctx: Context, args: Args, verb: string, call: () => Promise<unknown>): Promise<void> {
  const out = args.string('credentials-out')
  if (!out) {
    const app = (await call()) as App
    const secret = app.client_secret ? `\nclient_secret: ${app.client_secret}\nShown once: keep it (next time, --credentials-out FILE saves it to a private file).` : '\nPublic client: no secret (PKCE only).'
    ctx.print(app, () => appLine(verb)(app) + secret)
    return
  }
  const shown = { ...omit(await savePrivately(out, call), ['client_secret']), credentials_out: out }
  ctx.print(shown, () => `${appLine(verb)(shown as unknown as App)}\nCredentials saved to ${out}.`)
}

const appCreateFields = appFields(true)

const appCreate: Command<Context> = {
  group: 'oauth',
  name: 'app-create',
  describe: 'Register an application (at most 10 per owner). A confidential client gets its secret once.',
  options: { ...fieldOptions(appCreateFields, true), ...dataOption, ...credentialsOut },
  api: ['POST /api/v2/oauth/applications'],
  examples: [
    'sola oauth app-create --name "QA Tool" --redirect-uris https://example.com/cb --allowed-scopes openid,profile,email --status active --credentials-out ./qa.json',
    'sola oauth app-create --name "My CLI" --confidential false --redirect-uris http://127.0.0.1:8765/cb --status active',
  ],
  async run(ctx, args) {
    const body = await buildBody(appCreateFields, args)
    const client = ctx.authed()
    await withSecret(ctx, args, 'Registered', async () => (await ctx.send(callApi(client, 'post', '/api/v2/oauth/applications', { body }))).data)
  },
}

const appRotate: Command<Context> = {
  group: 'oauth',
  name: 'app-rotate-secret',
  describe: "Issue a new client secret (confidential clients); the old one stops working.",
  positionals: appArg,
  options: credentialsOut,
  api: ['POST /api/v2/oauth/applications/{id}/rotate-secret'],
  examples: ['sola oauth app-rotate-secret APP --credentials-out ./qa2.json'],
  async run(ctx, args) {
    const client = ctx.authed()
    const id = args.positional.id ?? ''
    await withSecret(ctx, args, 'Rotated', async () => (await ctx.send(callApi(client, 'post', '/api/v2/oauth/applications/{id}/rotate-secret', { params: { path: { id } } }))).data)
  },
}

const appColumns = ['id', 'name', 'client_id', 'status', 'confidential', 'reviewed', 'disabled_by_admin']

const appList = op({
  group: 'oauth',
  name: 'app-list',
  aliases: ['apps'],
  describe: 'Your applications, newest first.',
  method: 'get',
  path: '/api/v2/oauth/applications',
  auth: true,
  readable: (d: { data: unknown[] }) => autoTable(d.data, appColumns, 'No applications.'),
})

const appGet = op({ group: 'oauth', name: 'app-get', describe: 'One of your applications (never its secret).', method: 'get', path: '/api/v2/oauth/applications/{id}', positionals: appArg, auth: true })

const appUpdate = op({
  group: 'oauth',
  name: 'app-update',
  describe: 'Change an application; new redirect URIs or scopes end `trusted` (the consent page comes back).',
  method: 'patch',
  path: '/api/v2/oauth/applications/{id}',
  positionals: appArg,
  auth: true,
  body: appFields(false),
  readable: appLine('Updated'),
})

const appDelete = op({ group: 'oauth', name: 'app-delete', describe: 'Delete an application with its codes, tokens and grants.', method: 'delete', path: '/api/v2/oauth/applications/{id}', positionals: appArg, auth: true, done: (a: Args) => `Deleted application ${a.positional.id}.` })

const grants = op({
  group: 'oauth',
  name: 'grants',
  describe: 'The applications you granted access to, newest first.',
  method: 'get',
  path: '/api/v2/oauth/grants',
  auth: true,
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'app_name', 'client_id', 'owner_handle', 'scopes', 'updated_at'], 'No grants.'),
})

const grantRevoke = op({ group: 'oauth', name: 'grant-revoke', describe: "Withdraw a grant: the app's tokens for you are revoked.", method: 'delete', path: '/api/v2/oauth/grants/{id}', positionals: [{ name: 'id', describe: 'Grant id' }], auth: true, done: (a: Args) => `Revoked grant ${a.positional.id}.` })

const adminApps = op({
  group: 'oauth',
  name: 'admin-apps',
  describe: 'Every application of this provider, newest first (platform admins).',
  method: 'get',
  path: '/api/v2/admin/oauth/applications',
  auth: true,
  query: [s('q', 'Part of the name or client_id'), oneOf('status', ['draft', 'active', 'disabled'], 'Only this status'), page, limit],
  readable: (d: { data: unknown[]; next_page?: number | null }) => autoTable(d.data, ['id', 'name', 'client_id', 'owner_handle', 'status', 'reviewed', 'disabled_by_admin', 'active_token_count'], 'No applications.') + more(d),
})

const adminAppGet = op({ group: 'oauth', name: 'admin-app-get', describe: 'One application, admin view (trusted, token and grant counts; platform admins).', method: 'get', path: '/api/v2/admin/oauth/applications/{id}', positionals: appArg, auth: true })

const adminAppReview = op({
  group: 'oauth',
  name: 'admin-app-review',
  describe: 'Mark an application reviewed, shown on the consent page (--reviewed false clears it; platform admins).',
  method: 'post',
  path: '/api/v2/admin/oauth/applications/{id}/review',
  positionals: appArg,
  auth: true,
  body: [bool('reviewed', 'false clears the mark (default true)')],
  readable: appLine('Reviewed'),
})

const adminAppDisable = op({
  group: 'oauth',
  name: 'admin-app-disable',
  describe: 'Disable an application: live tokens revoked, grants deleted, the owner blocked from re-enabling (platform admins).',
  method: 'post',
  path: '/api/v2/admin/oauth/applications/{id}/disable',
  positionals: appArg,
  auth: true,
  readable: appLine('Disabled'),
})

const adminAppLiftBlock = op({
  group: 'oauth',
  name: 'admin-app-lift-block',
  describe: 'Lift an admin block so the owner may enable the app again; it stays disabled (platform admins).',
  method: 'post',
  path: '/api/v2/admin/oauth/applications/{id}/lift-block',
  positionals: appArg,
  auth: true,
  readable: appLine('Unblocked'),
})

export const oauthCommands: Command<Context>[] = [
  discovery,
  jwks,
  pkce,
  authorizeInfo,
  authorize,
  token,
  userinfo,
  revoke,
  identity,
  wifiAdmission,
  appList,
  appGet,
  appCreate,
  appUpdate,
  appRotate,
  appDelete,
  grants,
  grantRevoke,
  adminApps,
  adminAppGet,
  adminAppReview,
  adminAppDisable,
  adminAppLiftBlock,
]
