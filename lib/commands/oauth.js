import { open, readFile, unlink } from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import {
  listOauthApps, getOauthApp, createOauthApp, updateOauthApp, deleteOauthApp, rotateOauthSecret,
  listOauthGrants, revokeOauthGrant,
  adminListOauthApps, adminGetOauthApp, adminReviewOauthApp, adminDisableOauthApp, adminLiftOauthBlock,
  oidcDiscovery, oidcJwks, oauthAuthorizeInfo, oauthAuthorizeDecision, oauthToken, oauthRevoke, oauthUserinfo,
} from '../api-assets.js'
import { handleError, requireAuth, splitList } from '../utils.js'

export const command = 'oauth <subcommand>'
export const describe = 'OAuth 2.0 / OIDC provider: the developer portal (your apps, client secrets), the grants you gave to third-party apps, platform-admin review, and the protocol endpoints (discovery, authorize, token, userinfo, revoke) for testing a client end to end.'

const out = (v) => console.log(JSON.stringify(v, null, 2))
const idOpt = (y, d = 'Application id') => y.option('id', { type: 'string', demandOption: true, describe: d })

const SCOPES = 'openid, profile, email, phone, wallet, groups:read, events:read, badges:read, tickets:read, events:write, social_profile:read, social_profile:write'

const appOptions = (y) => y
  .option('name', { type: 'string', describe: 'App name (names that read as first-party, e.g. containing "sola", are rejected for non-admins)' })
  .option('description', { type: 'string', describe: 'Shown on the consent screen' })
  .option('logo-url', { type: 'string', describe: 'Logo URL' })
  .option('homepage-url', { type: 'string', describe: 'App homepage URL' })
  .option('redirect-uris', { type: 'string', describe: 'Comma-separated redirect URIs (http or https, with a host, no fragment; matched exactly). Required for status active.' })
  .option('allowed-scopes', { type: 'string', describe: `Comma-separated scopes: ${SCOPES} (default on create: all)` })
  .option('status', { type: 'string', choices: ['draft', 'active', 'disabled'], describe: 'Lifecycle status (active = self-activation, no review; an admin-disabled app cannot change status)' })

const appFields = (argv) => ({
  name: argv.name, description: argv.description, logo_url: argv['logo-url'],
  homepage_url: argv['homepage-url'], status: argv.status,
  redirect_uris: splitList(argv['redirect-uris']), allowed_scopes: splitList(argv['allowed-scopes']),
})

// Mirrors OauthApplication.redirect_uri_valid? (http/https, host, no fragment),
// plus no embedded credentials.
const badRedirect = (value) => {
  try {
    const url = new URL(value)
    return !['http:', 'https:'].includes(url.protocol) || !url.hostname || url.hash || url.username || url.password
  } catch { return true }
}

// Reserve an owner-only file BEFORE the call, so the one-time value cannot be
// lost to an existing path; remove it again if the call fails.
async function savePrivately(path, call) {
  const file = await open(path, 'wx', 0o600)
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

const readJson = async (path) => {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch (e) { throw new Error(`Cannot read JSON from ${path}: ${e.message}`) }
}

// Client credentials come from the file `app-create --credentials-out` wrote,
// or --client-id plus SOLA_OAUTH_CLIENT_SECRET — never from a flag, so the
// secret stays out of shell history and process listings.
async function clientCredentials(argv) {
  const creds = argv['credentials-file'] ? await readJson(argv['credentials-file']) : {}
  const clientId = argv['client-id'] || creds.client_id
  if (!clientId) throw new Error('Provide --client-id or --credentials-file')
  const secret = creds.client_secret || process.env.SOLA_OAUTH_CLIENT_SECRET || undefined
  return { clientId, secret }
}

const clientOptions = (y) => y
  .option('client-id', { type: 'string', describe: 'client_id (public clients need only this)' })
  .option('credentials-file', { type: 'string', describe: 'JSON file with client_id/client_secret (as written by app-create/app-rotate-secret --credentials-out). Or set SOLA_OAUTH_CLIENT_SECRET.' })

const authorizeOptions = (y) => y
  .option('client-id', { type: 'string', demandOption: true, describe: 'client_id' })
  .option('redirect-uri', { type: 'string', demandOption: true, describe: 'A registered redirect URI (exact match)' })
  .option('scope', { type: 'string', demandOption: true, describe: `Space- or comma-separated scopes: ${SCOPES}` })
  .option('code-challenge', { type: 'string', demandOption: true, describe: 'PKCE S256 challenge (required for every client; see `oauth pkce`)' })
  .option('state', { type: 'string', describe: 'Opaque state echoed back' })
  .option('nonce', { type: 'string', describe: 'OIDC nonce, copied into the id_token' })

const authorizeParams = (argv) => ({
  client_id: argv['client-id'], redirect_uri: argv['redirect-uri'], response_type: 'code',
  scope: argv.scope.split(/[\s,]+/).filter(Boolean).join(' '),
  code_challenge: argv['code-challenge'], code_challenge_method: 'S256',
  state: argv.state, nonce: argv.nonce,
})

const b64url = (buf) => buf.toString('base64url')

export function builder(yargs) {
  return yargs
    // ── Developer portal (session) ──
    .command('apps', 'List your registered OAuth applications.', {}, handleError(async () => out(await listOauthApps())))
    .command('app-get', 'Fetch one of your applications.', (y) => idOpt(y), handleError(async (argv) => out(await getOauthApp(argv.id))))
    .command(
      'app-create',
      'Register an application. A confidential client\'s secret is returned once; --credentials-out saves it to a new owner-only file and it is not printed. Max 10 apps per owner (admins exempt).',
      (y) => appOptions(y).demandOption(['name'])
        .option('credentials-out', { type: 'string', describe: 'Save registration JSON (incl. client_secret) in a new owner-only file. Required for confidential clients.' })
        .option('group-id', { type: 'string', describe: 'Attach to a group (you must be able to update it)' })
        .option('public', { type: 'boolean', describe: 'Public client (no secret; PKCE only). Fixed at creation.' })
        .example('$0 oauth app-create --name "My Tool" --redirect-uris https://example.com/cb --allowed-scopes openid,profile --status active --credentials-out ./oauth-private.json', 'Register a confidential client')
        .example('$0 oauth app-create --name "My CLI" --public --redirect-uris http://127.0.0.1:8765/cb --status active', 'Register a public (PKCE) client'),
      handleError(async (argv) => {
        const application = appFields(argv)
        if (argv.public) application.confidential = false
        const output = argv['credentials-out']
        if (!output && !argv.public) throw new Error('Confidential clients require --credentials-out')
        if (application.status === 'active' && !application.redirect_uris?.length) throw new Error('An active application needs --redirect-uris')
        if (application.redirect_uris?.some(badRedirect)) throw new Error('Redirect URIs must be http(s) with a host, no fragment and no credentials')
        if (!output) return out(await createOauthApp(application, argv['group-id']))
        await requireAuth()
        const { client_secret: _secret, ...safe } = await savePrivately(output, () => createOauthApp(application, argv['group-id']))
        out({ ...safe, credentials_out: output })
      })
    )
    .command('app-update', 'Update one of your applications. confidential cannot change after creation; changing redirect URIs or scopes drops `trusted` (consent screen returns).', (y) => appOptions(idOpt(y)), handleError(async (argv) => {
      const application = appFields(argv)
      if (application.redirect_uris?.some(badRedirect)) throw new Error('Redirect URIs must be http(s) with a host, no fragment and no credentials')
      out(await updateOauthApp(argv.id, application))
    }))
    .command('app-delete', 'Delete an application and end every session it holds.', (y) => idOpt(y), handleError(async (argv) => out(await deleteOauthApp(argv.id))))
    .command(
      'app-rotate-secret',
      'Issue a new client secret for a confidential client; the old one stops working. The new secret is saved to --credentials-out (owner-only, new file), not printed.',
      (y) => idOpt(y).option('credentials-out', { type: 'string', demandOption: true, describe: 'New owner-only file for the rotated credentials' }),
      handleError(async (argv) => {
        await requireAuth()
        const { client_secret: _secret, ...safe } = await savePrivately(argv['credentials-out'], () => rotateOauthSecret(argv.id))
        out({ ...safe, credentials_out: argv['credentials-out'] })
      })
    )
    // ── The signed-in user's own consents ──
    .command('grants', 'List the apps you have granted access to.', {}, handleError(async () => out(await listOauthGrants())))
    .command('grant-revoke', 'Revoke a grant and the tokens it produced.', (y) => idOpt(y, 'Grant id'), handleError(async (argv) => out(await revokeOauthGrant(argv.id))))
    // ── Platform admin (users.admin) ──
    .command(
      'admin-apps',
      'Platform admin only (users.admin): list every application, paginated.',
      (y) => y
        .option('status', { type: 'string', choices: ['draft', 'active', 'disabled'], describe: 'Filter by status' })
        .option('q', { type: 'string', describe: 'Search name or client_id' })
        .option('page', { type: 'number', describe: 'Page number (default 1)' })
        .option('limit', { type: 'number', describe: 'Page size (default 20, max 500)' }),
      handleError(async (argv) => out(await adminListOauthApps({ status: argv.status, q: argv.q, page: argv.page, limit: argv.limit })))
    )
    .command('admin-app-get', 'Platform admin only: fetch any application (admin view, incl. trusted, token/grant counts).', (y) => idOpt(y), handleError(async (argv) => out(await adminGetOauthApp(argv.id))))
    .command(
      'admin-app-review',
      'Platform admin only: mark an application as reviewed (informational, shown on the consent screen). --no-reviewed clears it.',
      (y) => idOpt(y).option('reviewed', { type: 'boolean', describe: 'Pass --no-reviewed to unmark' }),
      handleError(async (argv) => out(await adminReviewOauthApp(argv.id, argv.reviewed)))
    )
    .command('admin-app-disable', 'Platform admin only: disable an application, burn its live tokens and drop its grants. The owner cannot re-enable it until the block is lifted.', (y) => idOpt(y), handleError(async (argv) => out(await adminDisableOauthApp(argv.id))))
    .command('admin-app-lift-block', 'Platform admin only: lift an admin disable so the owner may reactivate the app. It stays disabled; dropped grants stay dropped.', (y) => idOpt(y), handleError(async (argv) => out(await adminLiftOauthBlock(argv.id))))
    // ── Protocol (for testing a client) ──
    .command('discovery', 'OIDC discovery document (/.well-known/openid-configuration): issuer, endpoints, supported scopes. Public.', {}, handleError(async () => out(await oidcDiscovery())))
    .command('jwks', 'The JSON Web Key Set that signs id_tokens (/.well-known/jwks.json). Public.', {}, handleError(async () => out(await oidcJwks())))
    .command(
      'pkce',
      'Generate a PKCE pair locally (no network): code_verifier (keep it for `oauth token`) and its S256 code_challenge.',
      {},
      handleError(async () => {
        const verifier = b64url(randomBytes(32))
        out({ code_verifier: verifier, code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' })
      })
    )
    .command(
      'authorize-info',
      'Validate an authorization request and show what the consent screen would (app, owner, scopes, previously_granted, can_skip_consent). Session optional.',
      (y) => authorizeOptions(y),
      handleError(async (argv) => out(await oauthAuthorizeInfo(authorizeParams(argv))))
    )
    .command(
      'authorize',
      'As the signed-in user, answer an authorization request. allow returns {code, redirect_uri, state}; deny returns error=access_denied. Requires auth.',
      (y) => authorizeOptions(y)
        .option('decision', { type: 'string', choices: ['allow', 'deny', 'trusted'], default: 'allow', describe: 'trusted = no consent interaction (only when the app is trusted or already granted these scopes)' }),
      handleError(async (argv) => out(await oauthAuthorizeDecision({ ...authorizeParams(argv), decision: argv.decision })))
    )
    .command(
      'token',
      'Exchange an authorization code, or refresh a token, at the token endpoint. Confidential clients authenticate with HTTP Basic; public clients send client_id + PKCE. With --out the token response is saved to a new owner-only file and tokens are not printed.',
      (y) => clientOptions(y)
        .option('grant-type', { type: 'string', choices: ['authorization_code', 'refresh_token'], default: 'authorization_code' })
        .option('code', { type: 'string', describe: 'authorization_code: the code from `oauth authorize`' })
        .option('redirect-uri', { type: 'string', describe: 'authorization_code: the same redirect_uri the code was issued for' })
        .option('code-verifier', { type: 'string', describe: 'authorization_code: the PKCE verifier' })
        .option('token-file', { type: 'string', describe: 'refresh_token: JSON file holding refresh_token (e.g. an earlier --out)' })
        .option('scope', { type: 'string', describe: 'refresh_token: narrow to a subset of the original scopes' })
        .option('out', { type: 'string', describe: 'Save the token response in a new owner-only file' }),
      handleError(async (argv) => {
        const { clientId, secret } = await clientCredentials(argv)
        let fields
        if (argv['grant-type'] === 'authorization_code') {
          if (!argv.code || !argv['redirect-uri'] || !argv['code-verifier']) throw new Error('authorization_code needs --code, --redirect-uri and --code-verifier')
          fields = { grant_type: 'authorization_code', code: argv.code, redirect_uri: argv['redirect-uri'], code_verifier: argv['code-verifier'] }
        } else {
          if (!argv['token-file']) throw new Error('refresh_token needs --token-file')
          const { refresh_token: refreshToken } = await readJson(argv['token-file'])
          if (!refreshToken) throw new Error(`No refresh_token in ${argv['token-file']}`)
          fields = { grant_type: 'refresh_token', refresh_token: refreshToken, scope: argv.scope?.split(/[\s,]+/).filter(Boolean).join(' ') }
        }
        if (!argv.out) return out(await oauthToken(clientId, secret, fields))
        const { access_token: _a, refresh_token: _r, id_token: _i, ...safe } = await savePrivately(argv.out, () => oauthToken(clientId, secret, fields))
        out({ ...safe, out: argv.out })
      })
    )
    .command(
      'userinfo',
      'Call the OIDC UserInfo endpoint with an OAuth access token (not your sola session): --token-file, or SOLA_OAUTH_ACCESS_TOKEN.',
      (y) => y.option('token-file', { type: 'string', describe: 'JSON file holding access_token (from `oauth token --out`)' }),
      handleError(async (argv) => {
        const accessToken = argv['token-file'] ? (await readJson(argv['token-file'])).access_token : process.env.SOLA_OAUTH_ACCESS_TOKEN
        if (!accessToken) throw new Error('Provide --token-file or SOLA_OAUTH_ACCESS_TOKEN')
        out(await oauthUserinfo(accessToken))
      })
    )
    .command(
      'revoke',
      'RFC 7009 revoke, as the client that holds the token. Revoking the refresh token ends the whole session chain. Always answers ok (unknown tokens included).',
      (y) => clientOptions(y)
        .option('token-file', { type: 'string', demandOption: true, describe: 'JSON file holding the tokens (from `oauth token --out`)' })
        .option('which', { type: 'string', choices: ['refresh', 'access'], default: 'refresh', describe: 'Which token in the file to revoke' }),
      handleError(async (argv) => {
        const { clientId, secret } = await clientCredentials(argv)
        const token = (await readJson(argv['token-file']))[`${argv.which}_token`]
        if (!token) throw new Error(`No ${argv.which}_token in ${argv['token-file']}`)
        out(await oauthRevoke(clientId, secret, token))
      })
    )
    .demandCommand(1, 'Specify a subcommand')
}
