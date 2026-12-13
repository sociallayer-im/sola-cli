// What a command gets to work with: the resolved session, an API client, and output that honours --json.
import { ApiError, makeClient, send, type Client } from './api/client.ts'
import type { Env, Session } from './config.ts'

export interface IO {
  out(text: string): void
  err(text: string): void
  // Ask on the terminal (stderr), only when `interactive`.
  prompt(question: string): Promise<string>
  interactive: boolean
  env: Env
}

export interface Context {
  io: IO
  json: boolean
  session: Session
  // Client sending the saved token when there is one (reads work signed in or not).
  client: Client
  // Client for operations that need a session; fails locally, before any request, when signed out.
  authed(): Client
  send: <D>(call: Promise<{ data?: D; error?: unknown; response: Response }>) => Promise<{ data: D; status: number }>
  // `data` goes to stdout as JSON under --json, otherwise `readable()` does.
  print(data: unknown, readable: () => string): void
}

export function makeContext(io: IO, json: boolean, session: Session): Context {
  const client = makeClient(session.api, session.token)
  return {
    io,
    json,
    session,
    client,
    authed() {
      if (!session.token) {
        const profile = session.profile === 'default' ? '' : ` --profile ${session.profile}`
        throw new ApiError(401, {
          code: 'unauthorized',
          message: `Not signed in to ${session.api}. Run: sola auth signin --email <email>${profile}`,
        })
      }
      return client
    },
    send: (call) => send(session.api, call),
    print(data, readable) {
      io.out(json ? JSON.stringify(data, null, 2) : readable())
    },
  }
}
