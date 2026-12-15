// The hosted WeChat cashier (solax ticketing-wechat-cashier): a signed link to pay a WeChat order from outside
// WeChat, and the cashier page's prepay call.
import type { Command } from '../args.ts'
import type { Context } from '../context.ts'
import { callApi, dataOf, dataOption, op, s } from '../op.ts'

type Payment = { client: { cashier_url: string; expires_in: number } }

// `order pay ID --mode cashier`, under the name the legacy CLI used.
const cashierLink: Command<Context> = {
  group: 'ticket',
  name: 'wechat-cashier',
  describe: 'A link (and QR code page) to pay your WeChat order in WeChat, valid 10 minutes.',
  positionals: [{ name: 'id', describe: 'Order id' }],
  options: dataOption,
  api: ['POST /api/v2/orders/{id}/payment'],
  async run(ctx, args) {
    const id = args.positional.id ?? ''
    const { data } = await ctx.send(
      callApi(ctx.authed(), 'post', '/api/v2/orders/{id}/payment', {
        params: { path: { id } },
        body: { ...(await dataOf(args)), mode: 'cashier' },
      }),
    )
    const client = (data as Payment).client as { cashier_url?: unknown; expires_in?: unknown } | undefined
    const url = client?.cashier_url
    const seconds = client?.expires_in
    // The API answers with the rail's own checkout for an order that is not a WeChat one: say so instead of printing
    // `undefined`.
    if (typeof url !== 'string' || url === '' || typeof seconds !== 'number' || !(seconds > 0))
      throw new Error(`Order ${id} did not get a WeChat cashier link (is it a WeChat Pay order?).`)
    ctx.print(data, () => `${url}\nOpen it in WeChat (or scan the page's QR code) within ${Math.round(seconds / 60)} minutes.`)
  },
}

const cashierPrepay = op({
  group: 'ticket',
  name: 'wechat-cashier-prepay',
  describe: "The cashier page's call: place the JSAPI prepay of a link for the WeChat user of an authorize code.",
  method: 'post',
  path: '/api/v2/wechat-cashier/prepay',
  body: [s('t', 'The cashier link token', { required: true, flag: 'token' }), s('code', 'The WeChat snsapi_base code', { required: true })],
})

export const cashierCommands: Command<Context>[] = [cashierLink, cashierPrepay]
