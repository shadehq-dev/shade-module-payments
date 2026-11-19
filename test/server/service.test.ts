import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { callPlugin, OutboundFailure, type ServiceContext, type ShadePlugin } from '@shadestack/plugin-sdk/server'
import { grantCapability, listAudit, tables, testInstance, type TestInstance } from '@shadestack/plugin-sdk/testing'
import payments from '../../plugin.ts'
import { PAYMENTS_CALLS, type StartPaymentInput } from '../../shared/calls.ts'
import { paymentsPayments } from '../../server/payments.sql.ts'
import { handleWebhook, listPayments, paymentsOverview } from '../../server/service.ts'
import { fakeMollie, storeMollieKey, webhookBody, type FakeMollie } from '../../testing/index.ts'

const pluginDirs = { payments: fileURLToPath(new URL('../..', import.meta.url)) }

/** The shop and the rentals take payments (they require this plugin); the third takes none. */
const shop: ShadePlugin = { name: 'shop', version: '1.0.0', description: 'Takes payments', requires: { payments: '^0.1.0' } }
const rentals: ShadePlugin = { name: 'rentals', version: '1.0.0', description: 'Takes payments too', requires: { payments: '^0.1.0' } }
const quiet: ShadePlugin = { name: 'quiet', version: '1.0.0', description: 'Takes none' }

/** Counters in memory, for the refusals recorded once a minute. */
function memoryCounters(): NonNullable<ServiceContext['counters']> {
  const counts = new Map<string, number>()
  return {
    hit: async (key, window) => {
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      return { count, allowed: count <= window.limit, resetAt: Date.now() + window.windowMs }
    },
    peek: async key => counts.get(key) ?? 0,
    reset: async key => void counts.delete(key),
    keys: async prefix => [...counts.keys()].filter(key => key.startsWith(prefix))
  }
}

describe('payments', () => {
  let test: TestInstance
  let mollie: FakeMollie
  let counters: ReturnType<typeof memoryCounters>

  beforeAll(async () => {
    test = await testInstance([payments, shop, rentals, quiet], { pluginDirs, context: () => ({ counters }) })
    await grantCapability(test.db, 'payments', 'network', { hosts: ['api.mollie.com'] })
  }, 60_000)
  afterAll(() => test.close())
  beforeEach(async () => {
    counters = memoryCounters()
    mollie = fakeMollie()
    await test.db.delete(paymentsPayments)
    await test.db.delete(tables.auditLog)
    await test.db.delete(tables.events)
    await storeMollieKey(test)
  })
  afterEach(() => mollie.restore())

  /** The context SHADE gives a plugin's code: the shop's by default, as its own actor. */
  const as = (name = 'shop') => test.ctx(null, { plugin: name })
  const call = <K extends keyof typeof PAYMENTS_CALLS>(name: K, input: Parameters<typeof callPlugin<typeof PAYMENTS_CALLS, K>>[4], plugin = 'shop') => callPlugin(as(plugin), 'payments', PAYMENTS_CALLS, name, input)
  const start = (key = 'checkout-1', cents = 2550, plugin = 'shop') => call('start', {
    reference: 'order-1', amount: { amount: cents, currency: 'EUR' }, description: 'Bestelling 1001', redirectUrl: 'https://example.org/bedankt', locale: 'nl', idempotencyKey: key
  } satisfies StartPaymentInput, plugin)
  const webhook = (id: string) => handleWebhook(as('payments'), webhookBody(id))
  const admin = () => test.ctx('admin', { plugin: 'payments' })
  const rows = () => test.db.select().from(paymentsPayments)
  const emitted = async () => (await test.db.select().from(tables.events)).map(event => event.name)

  it('starts a payment once per idempotency key, with the webhook address, for the plugin that calls', async () => {
    const first = await start()
    expect(first.checkoutUrl).toBe('https://mollie.test/checkout/tr_1aaaa')
    expect(mollie.created[0]).toMatchObject({ amountCents: 2550, webhookUrl: 'https://admin.example.org/api/v1/account/payments/webhook', locale: 'nl_NL', idempotencyKey: 'shop:checkout-1' })
    expect(await start()).toEqual(first)
    expect(mollie.created).toHaveLength(1)

    const listed = await listPayments(admin(), {})
    expect(listed.items).toMatchObject([{ source: 'shop', reference: 'order-1', amount: { amount: 2550, currency: 'EUR' }, refunded: { amount: 0, currency: 'EUR' }, status: 'open', mode: 'test' }])
    await expect(listPayments(test.ctx('editor', { plugin: 'payments' }), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('says payments are not available while Mollie\'s breaker is open, and starts the same payment once it is back (SHADE decision 0019 point 13)', async () => {
    mollie.failCreate = () => {
      throw new OutboundFailure('open', 'api.mollie.com', 'SHADE stopped calling api.mollie.com after repeated failures', Date.now() + 30_000)
    }
    await expect(start()).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'payments.errors.unavailable' })
    // Nothing reached Mollie: the payment is not failed.
    expect((await rows()).map(row => row.status)).not.toContain('failed')
    mollie.failCreate = null
    expect((await start()).checkoutUrl).toMatch(/^https:\/\/mollie\.test\/checkout\//)
  })

  it('follows Mollie on webhooks, and states each change once as an event', async () => {
    await start()
    mollie.report('tr_1aaaa', { status: 'paid' })
    await webhook('tr_1aaaa')
    await webhook('tr_1aaaa')
    expect(await emitted()).toEqual(['payments.payment.paid'])
    expect((await rows())[0]!.paidAt).not.toBeNull()

    // A refund made in Mollie's dashboard: taken over, and stated once.
    mollie.report('tr_1aaaa', { refundedCents: 1000 })
    await webhook('tr_1aaaa')
    await webhook('tr_1aaaa')
    expect(await emitted()).toEqual(['payments.payment.paid', 'payments.payment.refunded'])
    expect((await rows())[0]).toMatchObject({ status: 'paid', refundedCents: 1000 })
  })

  it('refuses a webhook naming no Mollie payment, ignores one it does not know, and records both once a minute', async () => {
    await webhook('tr_unknown1')
    await webhook('tr_unknown2')
    await expect(handleWebhook(as('payments'), 'nothing')).rejects.toMatchObject({ code: 'VALIDATION' })
    const refused = await listAudit(admin(), { action: 'payments.webhook-refused' })
    // One entry for the subject in this minute, whatever the reason.
    expect(refused.total).toBe(1)
    expect(refused.items[0]).toMatchObject({ targetType: 'plugin', targetId: 'payments', meta: { reason: 'unknown' } })
  })

  it('keeps a paid payment paid when a late report says open, and a finished one closed', async () => {
    await start()
    mollie.report('tr_1aaaa', { status: 'paid' })
    await webhook('tr_1aaaa')
    mollie.report('tr_1aaaa', { status: 'open' })
    await webhook('tr_1aaaa')
    expect((await rows())[0]).toMatchObject({ status: 'paid', refundedCents: 0 })
    await start('checkout-2')
    mollie.report('tr_2aaaa', { status: 'expired' })
    await webhook('tr_2aaaa')
    mollie.report('tr_2aaaa', { status: 'pending' })
    await webhook('tr_2aaaa')
    expect((await test.db.select().from(paymentsPayments).where(eq(paymentsPayments.providerPaymentId, 'tr_2aaaa')))[0]).toMatchObject({ status: 'expired' })
  })

  it('ends in the later status when two webhooks are handled at the same moment', async () => {
    await start()
    // The first to ask is told "pending" only once the second webhook waits for the payment's row, the second "paid" at
    // once: taken in turns, the later answer stays.
    const answers: ('pending' | 'paid')[] = ['pending', 'paid']
    const waitingForRow = async () => (await test.db.execute<{ waiting: number }>(sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]!.waiting
    mollie.onGet = async (_id, payment) => {
      const status = answers.shift() ?? 'paid'
      if (status === 'pending') await vi.waitFor(async () => expect(await waitingForRow()).toBeGreaterThan(0), { timeout: 10_000, interval: 20 })
      return { ...payment, status }
    }
    await Promise.all([webhook('tr_1aaaa'), webhook('tr_1aaaa')])
    expect((await rows())[0]).toMatchObject({ status: 'paid' })
  })

  it('counts a payment of the wrong amount as failed', async () => {
    await start()
    mollie.report('tr_1aaaa', { status: 'paid', amountCents: 1 })
    await webhook('tr_1aaaa')
    expect(await emitted()).toEqual(['payments.payment.failed'])
  })

  it('refunds at most what was paid, and records refunds made at the same moment', async () => {
    const { paymentId } = await start()
    await expect(call('refund', { id: paymentId, amount: { amount: 100, currency: 'EUR' } })).rejects.toMatchObject({ code: 'CONFLICT' })
    mollie.report('tr_1aaaa', { status: 'paid' })
    await webhook('tr_1aaaa')
    await Promise.all([
      call('refund', { id: paymentId, amount: { amount: 1000, currency: 'EUR' } }),
      call('refund', { id: paymentId, amount: { amount: 500, currency: 'EUR' } })
    ])
    expect((await call('get', { id: paymentId })).refunded).toEqual({ amount: 1500, currency: 'EUR' })
    const results = await Promise.allSettled([
      call('refund', { id: paymentId, amount: { amount: 1000, currency: 'EUR' } }),
      call('refund', { id: paymentId, amount: { amount: 1000, currency: 'EUR' } })
    ])
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(mollie.refunds).toHaveLength(3)
    expect((await call('get', { id: paymentId })).refunded.amount).toBe(2500)
    expect((await listAudit(admin(), { action: 'payments.refund', targetId: paymentId })).total).toBe(3)
  })

  it('keeps a refund Mollie made whose record was lost, and never refunds it twice', async () => {
    const { paymentId } = await start()
    mollie.report('tr_1aaaa', { status: 'paid' })
    await webhook('tr_1aaaa')
    mollie.report('tr_1aaaa', { refundedCents: 1000 })
    await expect(call('refund', { id: paymentId, amount: { amount: 2000, currency: 'EUR' } })).rejects.toMatchObject({ code: 'CONFLICT', message: 'At most 1550 cents can still be refunded' })
    expect((await call('get', { id: paymentId })).refunded.amount).toBe(1000)
    expect(mollie.refunds).toEqual([])
  })

  it('gives two starts with the same key at the same moment one payment', async () => {
    const [first, second] = await Promise.all([start('checkout-race'), start('checkout-race')])
    expect(first.paymentId).toBe(second.paymentId)
    expect(await rows()).toHaveLength(1)
  })

  it('marks a payment failed when Mollie refuses to start it, and starts it on a retry', async () => {
    mollie.failCreate = () => new Response(JSON.stringify({ detail: 'Mollie said no' }), { status: 422 })
    await expect(start('retry-key-1')).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('Mollie said no') })
    expect((await rows())[0]).toMatchObject({ status: 'failed', checkoutUrl: null })
    mollie.failCreate = null
    const started = await start('retry-key-1')
    expect(await rows()).toMatchObject([{ id: started.paymentId, status: 'open', checkoutUrl: started.checkoutUrl }])
  })

  it('refuses a reused key for another amount or a finished payment', async () => {
    const first = await start('reuse-key-1')
    expect(await start('reuse-key-1')).toEqual(first)
    await expect(start('reuse-key-1', 9999)).rejects.toMatchObject({ code: 'CONFLICT' })
    mollie.report('tr_1aaaa', { status: 'expired' })
    await webhook('tr_1aaaa')
    await expect(start('reuse-key-1')).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('cancels an open payment, and leaves a paid one or one Mollie keeps open alone', async () => {
    const first = await start('cancel-key-1')
    expect(await call('cancel', { id: first.paymentId })).toEqual({ cancelled: true })
    expect((await call('get', { id: first.paymentId })).status).toBe('canceled')
    expect((await listAudit(admin(), { action: 'payments.cancel', targetId: first.paymentId })).total).toBe(1)
    expect(await emitted()).toEqual(['payments.payment.canceled'])

    const second = await start('cancel-key-2')
    mollie.cancelAnswer = 'open'
    expect(await call('cancel', { id: second.paymentId })).toEqual({ cancelled: false })
    expect((await call('get', { id: second.paymentId })).status).toBe('open')
    mollie.report('tr_2aaaa', { status: 'paid' })
    await webhook('tr_2aaaa')
    mollie.cancelAnswer = 'canceled'
    expect(await call('cancel', { id: second.paymentId })).toEqual({ cancelled: false })
    expect((await call('get', { id: second.paymentId })).status).toBe('paid')
  })

  it('counts the payments that still need the stored key, and says the key\'s mode', async () => {
    await start('need-key-1')
    const paid = await start('need-key-2')
    mollie.report('tr_2aaaa', { status: 'paid' })
    await webhook('tr_2aaaa')
    expect(await paymentsOverview(admin())).toEqual({ mode: 'test', needKey: 2 })
    await call('refund', { id: paid.paymentId, amount: { amount: 2550, currency: 'EUR' } })
    mollie.report('tr_1aaaa', { status: 'expired' })
    await webhook('tr_1aaaa')
    expect((await paymentsOverview(admin())).needKey).toBe(0)
  })

  it('keeps a plugin to its own payments: another plugin\'s are not found, and one that does not require payments calls nothing', async () => {
    const { paymentId } = await start()
    mollie.report('tr_1aaaa', { status: 'paid' })
    await webhook('tr_1aaaa')
    await expect(call('get', { id: paymentId }, 'rentals')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await call('getMany', { ids: [paymentId] }, 'rentals')).toEqual([])
    await expect(call('refund', { id: paymentId, amount: { amount: 100, currency: 'EUR' } }, 'rentals')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(call('cancel', { id: paymentId }, 'rentals')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(mollie.refunds).toEqual([])
    // The same idempotency key of another plugin is another payment.
    const theirs = await start('checkout-1', 500, 'rentals')
    expect(theirs.paymentId).not.toBe(paymentId)
    expect((await call('getMany', { ids: [paymentId, theirs.paymentId, 'not-a-uuid'] })).map(payment => payment.id)).toEqual([paymentId])
    await expect(start('checkout-9', 100, 'quiet')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('refuses a start while no key is stored, and an amount that is not euros or not a cent', async () => {
    await expect(call('start', { reference: 'o', amount: { amount: 0, currency: 'EUR' }, description: 'x', redirectUrl: 'https://example.org/', idempotencyKey: 'abcdefgh' })).rejects.toThrow()
    await expect(call('start', { reference: 'o', amount: { amount: 100, currency: 'USD' } as never, description: 'x', redirectUrl: 'https://example.org/', idempotencyKey: 'abcdefgh' })).rejects.toThrow()
    await storeMollieKey(test, null)
    await expect(start()).rejects.toMatchObject({ code: 'CONFLICT', key: 'payments.errors.notSetUp' })
    expect(mollie.created).toEqual([])
  })

})
