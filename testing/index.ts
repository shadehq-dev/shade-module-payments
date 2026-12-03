import { stubPluginNetwork, tables, type OutboundRequest, type TestInstance } from '@shadestack/plugin-sdk/testing'
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import { eq } from 'drizzle-orm'
import type { PaymentStatus } from '../shared/payments.ts'
import { fromMollieAmount, toMollieAmount } from '../server/mollie.ts'
import { handleWebhook } from '../server/service.ts'

/*
 * A stand-in for Mollie's API in a plugin's tests (`@shadestack/plugin-payments/testing`): the payments plugin's calls
 * to api.mollie.com reach this instead (`stubPluginNetwork`), nothing leaves the machine. Tests set what "Mollie"
 * reports and read what was asked of it. For tests only.
 */

/** A test key for the plugin's settings: test mode, no real money. */
export const TEST_MOLLIE_KEY = 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

/** A payment as the fake keeps it. */
export interface FakeMolliePayment {
  status: PaymentStatus
  amountCents: number
  currency: string
  refundedCents: number
  redirectUrl: string
}

/** What a start asked Mollie for. */
export interface FakeMollieCreate {
  amountCents: number
  description: string
  redirectUrl: string
  webhookUrl: string
  locale: string | null
  idempotencyKey: string | null
}

export interface FakeMollie {
  /** The payments at "Mollie", by id (`tr_1aaaa`, `tr_2aaaa`…): set a status or a refund here, then call the webhook. */
  remote: Map<string, FakeMolliePayment>
  created: FakeMollieCreate[]
  refunds: { id: string, amountCents: number }[]
  cancelled: string[]
  /** What a cancel answers (Mollie cancels only some payment methods): `canceled` by default. */
  cancelAnswer: PaymentStatus
  /** Instead of creating a payment: throw (Mollie down, a breaker open) or answer an error. Null: create as usual. */
  failCreate: ((create: FakeMollieCreate) => Response | Promise<Response>) | null
  /** Instead of answering a payment's state: a status to report once (a webhook's late or early answer). */
  onGet: ((id: string, payment: FakeMolliePayment) => FakeMolliePayment | Promise<FakeMolliePayment>) | null
  /** Sets what Mollie reports for a payment. */
  report: (id: string, change: Partial<FakeMolliePayment>) => void
  /** Puts the real network back. */
  restore: () => void
}

const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

/** Starts the stand-in; `restore()` it in `afterEach`. */
export function fakeMollie(): FakeMollie {
  const fake: FakeMollie = {
    remote: new Map(),
    created: [],
    refunds: [],
    cancelled: [],
    cancelAnswer: 'canceled',
    failCreate: null,
    onGet: null,
    report: (id, change) => {
      const payment = fake.remote.get(id)
      if (!payment) throw new Error(`Mollie has no payment ${id}`)
      fake.remote.set(id, { ...payment, ...change })
    },
    restore: () => {}
  }
  const byKey = new Map<string, string>()
  const send = async (url: URL, request: OutboundRequest): Promise<Response> => {
    if (url.hostname !== 'api.mollie.com') return json(404, { detail: 'Not Mollie' })
    const path = url.pathname.replace(/^\/v2/, '')
    const body = request.body ? JSON.parse(new TextDecoder().decode(request.body)) as Record<string, unknown> : {}
    if (request.method === 'POST' && path === '/payments') {
      const amount = body.amount as { value: string }
      const create: FakeMollieCreate = {
        amountCents: fromMollieAmount(amount.value),
        description: String(body.description),
        redirectUrl: String(body.redirectUrl),
        webhookUrl: String(body.webhookUrl),
        locale: typeof body.locale === 'string' ? body.locale : null,
        idempotencyKey: request.headers.get('idempotency-key')
      }
      if (fake.failCreate) return fake.failCreate(create)
      // As Mollie does: the same idempotency key gives the same payment.
      const known = create.idempotencyKey ? byKey.get(create.idempotencyKey) : undefined
      const id = known ?? `tr_${fake.created.length + 1}aaaa`
      if (!known) {
        fake.created.push(create)
        fake.remote.set(id, { status: 'open', amountCents: create.amountCents, currency: 'EUR', refundedCents: 0, redirectUrl: create.redirectUrl })
        if (create.idempotencyKey) byKey.set(create.idempotencyKey, id)
      }
      return json(201, { id, status: fake.remote.get(id)!.status, _links: { checkout: { href: `https://mollie.test/checkout/${id}` } } })
    }
    const refund = /^\/payments\/(tr_\w+)\/refunds$/.exec(path)
    if (request.method === 'POST' && refund) {
      const id = refund[1]!
      // Takes a moment, like a real call, so refunds started together really overlap.
      await new Promise(resolve => setTimeout(resolve, 20))
      const cents = fromMollieAmount((body.amount as { value: string }).value)
      fake.refunds.push({ id, amountCents: cents })
      fake.report(id, { refundedCents: fake.remote.get(id)!.refundedCents + cents })
      return json(201, { id: `re_${fake.refunds.length}` })
    }
    const one = /^\/payments\/(tr_\w+)$/.exec(path)
    const payment = one ? fake.remote.get(one[1]!) : undefined
    if (!one || !payment) return json(404, { detail: 'No such payment' })
    if (request.method === 'DELETE') {
      fake.cancelled.push(one[1]!)
      if (fake.cancelAnswer === 'canceled') fake.report(one[1]!, { status: 'canceled' })
      return json(200, { id: one[1], status: fake.cancelAnswer })
    }
    const answered = fake.onGet ? await fake.onGet(one[1]!, payment) : payment
    return json(200, {
      id: one[1],
      status: answered.status,
      amount: { value: toMollieAmount(answered.amountCents), currency: answered.currency },
      ...(answered.refundedCents ? { amountRefunded: { value: toMollieAmount(answered.refundedCents), currency: answered.currency } } : {})
    })
  }
  fake.restore = stubPluginNetwork({ resolve: async () => ['8.8.8.8'], send })
  return fake
}

/** Stores a Mollie key in the payments plugin's settings (sealed, as the Plugins page stores it); null removes it. */
export async function storeMollieKey(test: TestInstance, key: string | null = TEST_MOLLIE_KEY): Promise<void> {
  const sealed = key ? test.ctx('admin', { plugin: 'payments' }).vault!.seal(key) : null
  await test.owner.update(tables.plugins).set({ secrets: sealed ? { mollieApiKey: sealed } : {} } as never).where(eq(tables.plugins.name, 'payments'))
}

/** Mollie calls the webhook for a payment, as it does after every change (`id=tr_…`, form-encoded). */
export const webhookBody = (id: string) => `id=${id}`

/** Mollie calls the payments plugin's webhook for a payment, as after every change: the change is stated as an event. */
export const callMollieWebhook = (test: TestInstance, id: string) => handleWebhook(test.ctx(null, { plugin: 'payments' }), webhookBody(id))

/** The same with a context SHADE made for the payments plugin (a seed outside a test instance). */
export const mollieWebhook = (ctx: ServiceContext, id: string) => handleWebhook(ctx, webhookBody(id))

/** The payments table, for a test that reads what the plugin stored. */
export { paymentsPayments } from '../server/payments.sql.ts'
