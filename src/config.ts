// ~/.sola/config.json: `{ "profiles": { "<name>": { "api": "...", "token": "..." } } }`.
// Keys this CLI does not know (e.g. the legacy CLI's top-level `auth_token`) are preserved on write.
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { UsageError } from './args.ts'

export const DEFAULT_API = 'https://solax.sola.center/api/v2'
export const DEFAULT_PROFILE = 'default'

export interface Profile {
  api?: string
  token?: string
}

interface ConfigFile {
  profiles?: Record<string, Profile>
  [key: string]: unknown
}

export interface Env {
  readonly [key: string]: string | undefined
}

export interface Session {
  path: string
  profile: string
  api: string
  // Present only when the saved token was issued by this same API.
  token: string | undefined
  // Persist a new session (sign in) or drop the token (sign out) for this profile.
  save(token: string | undefined): Promise<void>
}

export function configPath(env: Env): string {
  return env.SOLA_CONFIG ?? join(homedir(), '.sola', 'config.json')
}

export function normalizeApi(url: string): string {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new UsageError(`Invalid API URL "${url}".`)
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UsageError(`API URL must be http(s): "${url}".`)
  // `https://host` and `https://host/api/v2` are the same API: one spelling, so a saved session matches either.
  u.search = ''
  u.hash = ''
  const path = u.pathname.replace(/\/+$/, '')
  u.pathname = path === '' ? '/api/v2' : path
  return u.toString().replace(/\/+$/, '')
}

async function readConfig(path: string): Promise<ConfigFile> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw err
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ConfigFile) : {}
  } catch {
    throw new UsageError(`${path} is not valid JSON; fix or delete it.`)
  }
}

// Precedence for the API: --api, then $SOLA_API, then the profile's saved api, then DEFAULT_API.
// The saved token is only used against the API it was issued by, so pointing --api elsewhere never leaks it.
export async function loadSession(opts: { api?: string | undefined; profile?: string | undefined }, env: Env): Promise<Session> {
  const path = configPath(env)
  const profile = opts.profile ?? env.SOLA_PROFILE ?? DEFAULT_PROFILE
  const cfg = await readConfig(path)
  const saved = cfg.profiles?.[profile] ?? {}
  const savedApi = normalizeApi(saved.api ?? DEFAULT_API)
  const api = normalizeApi(opts.api ?? env.SOLA_API ?? savedApi)
  const token = saved.token && savedApi === api ? saved.token : undefined
  return {
    path,
    profile,
    api,
    token,
    async save(newToken) {
      // An empty token, or one with control characters (which cannot go in a header), would only ever fail.
      if (newToken !== undefined && (newToken === '' || hasControlChars(newToken))) {
        throw new Error('The API returned an empty session token or one with control characters; it was not saved.')
      }
      const fresh = await readConfig(path)
      const profiles = { ...fresh.profiles }
      const entry: Profile = { api }
      if (newToken !== undefined) entry.token = newToken
      profiles[profile] = entry
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeFile(path, JSON.stringify({ ...fresh, profiles }, null, 2) + '\n', { mode: 0o600 })
      await chmod(path, 0o600)
    },
  }
}

export function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 32 || c === 127) return true
  }
  return false
}
