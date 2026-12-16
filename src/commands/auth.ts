import { readFile } from 'node:fs/promises'
import type { Command } from '../args.ts'
import { UsageError } from '../args.ts'
import { ApiError, makeClient } from '../api/client.ts'
import { dataOption, requireKeys, withData } from '../op.ts'
import type { Context } from '../context.ts'
import { kv, userLabel } from '../format.ts'

const signin: Command<Context> = {
  group: 'auth',
  name: 'signin',
  describe:
    'Sign in with a one-time code sent by email; saves the session token to the config profile.\n' +
    'With neither --send-only nor --code: sends a code and prompts for it (or, without a terminal, prints how to finish).\n' +
    'With --code (or "code" in --data): completes sign-in with a code already received (no new code is sent). New emails sign up on first sign-in.',
  options: {
    email: { type: 'string', required: true, orData: true, describe: 'Email address to sign in with', placeholder: 'EMAIL' },
    'send-only': { type: 'boolean', describe: 'Send the code and exit (step 1 of a non-interactive sign-in)' },
    code: { type: 'string', describe: 'The emailed code (step 2: completes sign-in without sending a new one)', placeholder: 'CODE' },
    ...dataOption,
  },
  examples: [
    'sola auth signin --email me@example.com',
    'sola auth signin --email me@example.com --send-only',
    'sola auth signin --email me@example.com --code 123456',
  ],
  api: ['POST /api/v2/auth/email-codes', 'POST /api/v2/auth/sessions'],
  async run(ctx, args) {
    // The body is --data with the flags over it; a `code` in either completes sign-in.
    const body = await withData<{ email: string; code?: string }>(args, { email: args.string('email'), code: args.string('code') })
    requireKeys(body, { email: 'email' })
    const email = String(body.email)
    if (body.code !== undefined && args.flag('send-only')) throw new UsageError('--send-only and --code cannot be combined.')
    // Signing in never sends an existing token (it may belong to someone else or be stale).
    const anon = makeClient(ctx.session.api, undefined)

    if (body.code === undefined) {
      await ctx.send(anon.POST('/api/v2/auth/email-codes', { body }))
      if (args.flag('send-only') || !ctx.io.interactive) {
        const next = [
          'sola auth signin --email',
          shellQuote(email),
          '--code <code>',
          // Step 2 must reach the same API and profile as step 1, whatever SOLA_API/SOLA_PROFILE say then.
          '--api',
          shellQuote(ctx.session.api),
          '--profile',
          shellQuote(ctx.session.profile),
        ].join(' ')
        ctx.print({ sent: true, email, next }, () => `Code sent to ${email}. Finish with:\n  ${next}`)
        return
      }
      ctx.io.err(`Code sent to ${email}.`)
      const entered = (await ctx.io.prompt('Enter the code: ')).trim()
      if (!entered) throw new UsageError('No code entered.')
      return complete(ctx, anon, { ...body, code: entered })
    }
    return complete(ctx, anon, { ...body, code: body.code })
  },
}

async function complete(ctx: Context, anon: ReturnType<typeof makeClient>, body: { email: string; code: string }): Promise<void> {
  const { data } = await ctx.send(anon.POST('/api/v2/auth/sessions', { body }))
  await saved(ctx, data)
}

const whoami: Command<Context> = {
  group: 'auth',
  name: 'whoami',
  describe: 'Show the signed-in user.',
  api: ['GET /api/v2/me'],
  async run(ctx) {
    const { data } = await ctx.send(ctx.authed().GET('/api/v2/me'))
    ctx.print(data, () =>
      kv([
        ['user', userLabel(data)],
        ['id', data.id],
        ['profile', ctx.session.profile],
        ['api', ctx.session.api],
      ]),
    )
  },
}

const signout: Command<Context> = {
  group: 'auth',
  name: 'signout',
  describe: 'Revoke the session token on the server and forget it locally.',
  api: ['DELETE /api/v2/auth/session'],
  async run(ctx) {
    if (ctx.session.token) {
      try {
        await ctx.send(ctx.authed().DELETE('/api/v2/auth/session'))
      } catch (err) {
        // Already invalid on the server: forgetting it locally is all that is left to do.
        if (!(err instanceof ApiError && err.status === 401)) throw err
      }
    }
    const wasSignedIn = ctx.session.token !== undefined
    // Without a token for this API there is nothing to forget (and a token saved for another API stays).
    if (wasSignedIn) await ctx.session.save(undefined)
    ctx.print({ signed_out: wasSignedIn, profile: ctx.session.profile }, () =>
      wasSignedIn ? `Signed out (profile "${ctx.session.profile}").` : `Not signed in (profile "${ctx.session.profile}").`,
    )
  },
}

const signinGoogle: Command<Context> = {
  group: 'auth',
  name: 'signin-google',
  describe: 'Sign in with a Google OAuth access token; saves the session token to the config profile.',
  options: {
    token: { type: 'string', required: true, orData: true, describe: 'Google access token (from an OAuth flow you ran)', placeholder: 'TOKEN' },
    ...dataOption,
  },
  api: ['POST /api/v2/auth/google-sessions'],
  async run(ctx, args) {
    const anon = makeClient(ctx.session.api, undefined)
    const body = await withData<{ access_token: string }>(args, { access_token: args.string('token') })
    requireKeys(body, { access_token: 'token' })
    const { data } = await ctx.send(anon.POST('/api/v2/auth/google-sessions', { body }))
    await saved(ctx, data)
  },
}

const nonce: Command<Context> = {
  group: 'auth',
  name: 'nonce',
  describe: 'Mint a Sign-In with Ethereum nonce (put it in the EIP-4361 message you sign for `auth signin-wallet`).',
  api: ['GET /api/v2/auth/siwe-nonce'],
  async run(ctx) {
    const { data } = await ctx.send(ctx.client.GET('/api/v2/auth/siwe-nonce'))
    ctx.print(data, () => data.nonce)
  },
}

const signinWallet: Command<Context> = {
  group: 'auth',
  name: 'signin-wallet',
  describe:
    'Sign in with an Ethereum wallet (SIWE); saves the session token to the config profile.\n' +
    'The message must be an EIP-4361 message for an allowed host, with a nonce from `sola auth nonce`.',
  options: {
    message: { type: 'string', required: true, orData: true, describe: 'The EIP-4361 message as signed (or @FILE)', placeholder: 'TEXT' },
    signature: { type: 'string', required: true, orData: true, describe: 'personal_sign signature, 0x-prefixed hex', placeholder: 'HEX' },
    ...dataOption,
  },
  api: ['POST /api/v2/auth/wallet-sessions'],
  async run(ctx, args) {
    const raw = args.string('message')
    const message = raw?.startsWith('@') ? await readFile(raw.slice(1), 'utf8') : raw
    const body = await withData<{ message: string; signature: string }>(args, { message, signature: args.string('signature') })
    requireKeys(body, { message: 'message', signature: 'signature' })
    const anon = makeClient(ctx.session.api, undefined)
    const { data } = await ctx.send(anon.POST('/api/v2/auth/wallet-sessions', { body }))
    await saved(ctx, data)
  },
}

async function saved(ctx: Context, data: { token: string; user: Parameters<typeof userLabel>[0] }): Promise<void> {
  await ctx.session.save(data.token)
  ctx.print(
    { user: data.user, profile: ctx.session.profile, api: ctx.session.api },
    () => `Signed in as ${userLabel(data.user)}. Session saved to ${ctx.session.path} (profile "${ctx.session.profile}").`,
  )
}

export const authCommands = [signin, signinGoogle, nonce, signinWallet, whoami, signout]

// POSIX single-quoting, only when needed (emails and URLs are usually safe as is).
export function shellQuote(value: string): string {
  return /^[A-Za-z0-9@%+=:,./_-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`
}
