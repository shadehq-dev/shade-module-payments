import { and, count, desc, eq, inArray, isNull, lt, or, type SQL } from 'drizzle-orm'
import {
  assertCan,
  conflict,
  emit,
  getPluginSettings,
  inTransaction,
  notFound,
  normalizeUuid,
  OutboundFailure,
  pageOf,
  parseInput,
  pluginFetch,
  providerUrl,
  recordAudit,
  recordPluginRefusal,
  ShadeError,
  toIso,
  toIsoOrNull,
  validation,
  verifyByFetchingBack,
  type Paginated,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import type * as z from 'zod'
import { RefundPaymentInput, StartPaymentInput } from '../shared/calls.ts'
import { MOLLIE_API_KEY, PaymentListQuery, type Payment, type PaymentsOverview, type PaymentStatus } from '../shared/payments.ts'
import type { PaymentsSettingValues } from '../shared/settings.ts'
import { createMollieClient, MOLLIE_API, MOLLIE_WEBHOOK_ID, type MollieClient } from './mollie.ts'
import { paymentsPayments } from './payments.sql.ts'

/*
 * The payments service (SHADE decision 0013; a plugin since batch E2, decision 0002 point 9.7). A plugin that requires
 * this one starts a payment with the call `start` and sends the visitor to Mollie's hosted checkout; Mollie's webhook
 * updates the payment, and every change is an event, `payments.payment.<status>` (decision 0012 point 24), which the
 * calling plugin hears durably in its `on`. The client enters the Mollie API key in this plugin's settings.
 */

type Row = typeof paymentsPayments.$inferSelect

/** The webhook's path under the account API (`/api/v1/account/payments/webhook`): Mollie calls it. */
export const WEBHOOK_PATH = '/webhook'

/** A payment refused at its webhook is audited once a minute: a burst of these is the alert rule `payments:webhook-refused`. */
export const WEBHOOK_REFUSED = 'payments.webhook-refused'

const eur = (amount: number) => ({ amount, currency: 'EUR' as const })

export function toPayment(row: Row): Payment {
  return {
    id: row.id,
    source: row.source,
    reference: row.reference,
    amount: eur(row.amountCents),
    refunded: eur(row.refundedCents),
    description: row.description,
    status: row.status as PaymentStatus,
    provider: 'mollie',
    mode: row.mode as 'test' | 'live',
    providerPaymentId: row.providerPaymentId,
    checkoutUrl: row.checkoutUrl,
    paidAt: toIsoOrNull(row.paidAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  }
}

// ─── Mollie ─────────────────────────────────────────────────────────────────────────────────────

/** The stored key, or null while none is (the plugin needs setup until then, so this is rare). */
async function apiKeyOf(ctx: ServiceContext): Promise<string | null> {
  const { mollieApiKey } = await getPluginSettings<Partial<PaymentsSettingValues>>(ctx, 'payments')
  return typeof mollieApiKey === 'string' && MOLLIE_API_KEY.test(mollieApiKey) ? mollieApiKey : null
}

/** Mollie with the stored key, through the plugin's `fetch`. CONFLICT while no key is stored. */
async function mollieFor(ctx: ServiceContext): Promise<MollieClient> {
  const apiKey = await apiKeyOf(ctx)
  if (!apiKey) throw conflict({ key: 'payments.errors.notSetUp' }, 'Payments are not set up')
  return createMollieClient({ apiKey, fetch: (url, init) => pluginFetch(ctx, url, init), baseUrl: providerUrl(ctx, 'mollie') ?? MOLLIE_API })
}

/** Mollie's breaker is open (SHADE decision 0018 point 13.7): UNAVAILABLE, and the API answers 503 with Retry-After. */
function unavailableIn(error: unknown): ShadeError | null {
  for (let found = error, depth = 0; found && depth < 5; found = (found as { cause?: unknown }).cause, depth++) {
    if (found instanceof OutboundFailure && found.reason === 'open') {
      const unavailable = new ShadeError('UNAVAILABLE', 'Payments are not available just now. Try again in a few minutes.', undefined, { key: 'payments.errors.unavailable' })
      Object.defineProperty(unavailable, 'cause', { value: found, enumerable: false })
      return unavailable
    }
  }
  return null
}

// ─── the calls (decision 0012 point 25) ──────────────────────────────────────────────────────────

/**
 * Starts a hosted checkout for `source`, the calling plugin. No permission check: plugins start payments for visitors
 * after their own checks.
 * - CONFLICT when no key is stored or Mollie refuses (the payment is then marked failed, unless another start with the
 *   same key got a checkout meanwhile: that one is given back). UNAVAILABLE while Mollie's breaker is open: nothing
 *   reached Mollie, so the same key starts it once Mollie is back.
 * - The same `idempotencyKey` (per plugin) returns the payment already started instead of a second one while it can
 *   still be paid (open or pending); CONFLICT for a finished one, or for another amount under the same key.
 * - Mollie's webhook is `<apiUrl>/api/v1/account/payments/webhook`.
 */
export async function startPayment(ctx: ServiceContext, source: string, input: StartPaymentInput): Promise<{ paymentId: string, checkoutUrl: string }> {
  const parsed = parseInput(StartPaymentInput, input)
  const mollie = await mollieFor(ctx)
  if (!ctx.apiUrl) throw conflict({ key: 'payments.errors.needsApiUrl' }, 'Payments need SHADE\'s address (SHADE_API_URL)')
  const byKey = and(eq(paymentsPayments.source, source), eq(paymentsPayments.idempotencyKey, parsed.idempotencyKey))
  const [existing] = await ctx.db.select().from(paymentsPayments).where(byKey)
  if (existing) {
    if (existing.amountCents !== parsed.amount.amount) throw conflict({ key: 'payments.errors.keyOtherAmount' }, 'This idempotency key was used for another amount: use a new key')
    const live = livingCheckout(existing)
    if (live) return live
    if (existing.checkoutUrl) throw conflict({ key: 'payments.errors.keyFinished' }, 'The payment of this idempotency key has finished: start a new one with a new key')
  }

  // Two requests with the same key at once: one insert wins, the other takes its row. Both go on to Mollie with the
  // same idempotency key, so Mollie makes one payment.
  const [inserted] = existing
    ? [existing]
    : await ctx.db.insert(paymentsPayments).values({
        source,
        reference: parsed.reference,
        amountCents: parsed.amount.amount,
        description: parsed.description,
        provider: 'mollie',
        mode: mollie.mode,
        idempotencyKey: parsed.idempotencyKey
      }).onConflictDoNothing().returning()
  const row = inserted ?? (await ctx.db.select().from(paymentsPayments).where(byKey))[0]!
  try {
    const created = await mollie.createPayment({
      paymentId: row.id,
      amountCents: row.amountCents,
      description: row.description,
      redirectUrl: parsed.redirectUrl,
      webhookUrl: `${ctx.apiUrl.replace(/\/+$/, '')}/api/v1/account/payments${WEBHOOK_PATH}`,
      ...(parsed.locale ? { locale: parsed.locale } : {}),
      idempotencyKey: `${source}:${parsed.idempotencyKey}`
    })
    // Open only where a start may still put it (`PAYMENT_TRANSITIONS`): never over a status a webhook set meanwhile.
    await ctx.db.update(paymentsPayments).set({ providerPaymentId: created.providerPaymentId, checkoutUrl: created.checkoutUrl, status: 'open' })
      .where(and(eq(paymentsPayments.id, row.id), or(isNull(paymentsPayments.providerPaymentId), eq(paymentsPayments.status, 'open'))))
    return { paymentId: row.id, checkoutUrl: created.checkoutUrl }
  } catch (error) {
    const unavailable = unavailableIn(error)
    if (unavailable) throw unavailable
    // Another start with the same key got a checkout meanwhile: that one stands, and is given back.
    const [now] = await ctx.db.select().from(paymentsPayments).where(eq(paymentsPayments.id, row.id))
    const live = now ? livingCheckout(now) : null
    if (live) return live
    await ctx.db.update(paymentsPayments).set({ status: 'failed' }).where(and(eq(paymentsPayments.id, row.id), isNull(paymentsPayments.checkoutUrl)))
    const reason = error instanceof Error ? error.message : String(error)
    throw conflict({ key: 'payments.errors.startFailed', params: { reason } }, `The payment could not be started: ${reason}`)
  }
}

/** The checkout of a payment that can still be paid (open or pending), or null. */
function livingCheckout(row: Row): { paymentId: string, checkoutUrl: string } | null {
  return row.checkoutUrl && (row.status === 'open' || row.status === 'pending') ? { paymentId: row.id, checkoutUrl: row.checkoutUrl } : null
}

/** One of `source`'s payments. NOT_FOUND, also for another plugin's. */
export async function getPayment(ctx: ServiceContext, source: string, id: string): Promise<Payment> {
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(paymentsPayments).where(and(eq(paymentsPayments.id, key), eq(paymentsPayments.source, source))) : []
  if (!row) throw notFound({ key: 'payments.errors.notFound' }, 'Payment not found')
  return toPayment(row)
}

/** Several of `source`'s payments in one query, in no set order. Another plugin's, an unknown id and one that is no uuid are left out. */
export async function getPayments(ctx: ServiceContext, source: string, ids: readonly string[]): Promise<Payment[]> {
  const keys = [...new Set(ids.map(id => normalizeUuid(id)).filter((key): key is string => !!key))]
  if (!keys.length) return []
  const rows = await ctx.db.select().from(paymentsPayments).where(and(inArray(paymentsPayments.id, keys), eq(paymentsPayments.source, source)))
  return rows.map(toPayment)
}

/**
 * Cancels one of `source`'s payments that is not paid yet (the shop cancelling an order), so it can no longer be paid.
 * Whether Mollie cancelled it: many payment methods (cards, iDEAL) cannot be cancelled while open, and then the payment
 * simply expires; if it is paid after all, the caller hears so as usual. A paid or already closed payment is left
 * alone (false). Audited (`payments.cancel`) and told (`payments.payment.canceled`) when its status changed.
 */
export async function cancelPayment(ctx: ServiceContext, source: string, id: string): Promise<boolean> {
  const payment = await getPayment(ctx, source, id)
  if (!['open', 'pending'].includes(payment.status) || !payment.providerPaymentId) return false
  const mollie = await mollieFor(ctx)
  let status: PaymentStatus
  try {
    status = (await mollie.cancel(payment.providerPaymentId)).status
  } catch (error) {
    ctx.log.warn(`payment ${payment.id} could not be cancelled at Mollie`, { error: error instanceof Error ? error.message : error })
    return false
  }
  if (status !== 'canceled') return false
  // Only Mollie's refusal is a "no"; a database that fails here is thrown, never taken for one.
  await inTransaction(ctx, async (inTx) => {
    const [cancelled] = await inTx.db.update(paymentsPayments).set({ status: 'canceled' }).where(and(eq(paymentsPayments.id, payment.id), inArray(paymentsPayments.status, ['open', 'pending']))).returning()
    if (!cancelled) return
    await recordAudit(inTx.db, inTx, { action: 'payments.cancel', targetType: 'payment', targetId: payment.id, summary: `Cancelled the payment "${payment.description}"` })
    await emitStatus(inTx, cancelled, 'canceled')
  })
  return true
}

/**
 * Refunds (part of) one of `source`'s paid payments (an order refund): the payment afterwards. CONFLICT unless it is
 * paid, or when the amount is more than what is left; NOT_FOUND for another plugin's payment. Audited, and told
 * (`payments.payment.refunded`).
 * The payment row stays locked from the check until the refund is recorded (in the caller's transaction when it has
 * one), so a second refund of the same payment waits and then sees this one: refunds made at the same moment are all
 * recorded, and never exceed what was paid. What is left is checked against Mollie too: a refund Mollie made whose
 * record was lost is taken over first, so it is never refunded twice.
 */
export async function refundPayment(ctx: ServiceContext, source: string, input: RefundPaymentInput): Promise<Payment> {
  const { id, amount, reason } = parseInput(RefundPaymentInput, input)
  const key = normalizeUuid(id)
  if (!key) throw notFound({ key: 'payments.errors.notFound' }, 'Payment not found')
  // A refusal is thrown after the transaction, so a refund taken over from Mollie is kept even then.
  const refused = await inTransaction(ctx, async (inTx) => {
    const tx = inTx.db
    const [payment] = await tx.select().from(paymentsPayments).where(and(eq(paymentsPayments.id, key), eq(paymentsPayments.source, source))).for('update')
    if (!payment) throw notFound({ key: 'payments.errors.notFound' }, 'Payment not found')
    if (payment.status !== 'paid' || !payment.providerPaymentId) throw conflict({ key: 'payments.errors.refundPaidOnly' }, 'Only paid payments can be refunded')
    const mollie = await mollieFor(inTx)
    const remote = await mollie.getPayment(payment.providerPaymentId)
    const refunded = Math.max(payment.refundedCents, Math.min(remote.refundedCents, payment.amountCents))
    if (refunded !== payment.refundedCents) await tx.update(paymentsPayments).set({ refundedCents: refunded }).where(eq(paymentsPayments.id, key))
    const left = payment.amountCents - refunded
    if (amount.amount > left) return left
    await mollie.refund(payment.providerPaymentId, amount.amount, reason)
    const [after] = await tx.update(paymentsPayments).set({ refundedCents: refunded + amount.amount }).where(eq(paymentsPayments.id, key)).returning()
    await recordAudit(tx, inTx, { action: 'payments.refund', targetType: 'payment', targetId: key, summary: `Refunded ${amount.amount} cents of "${payment.description}"` })
    await emitStatus(inTx, after!, 'refunded')
    return null
  })
  if (refused !== null) throw conflict({ key: 'payments.errors.refundAtMost', params: { cents: refused } }, `At most ${refused} cents can still be refunded`)
  return getPayment(ctx, source, key)
}

// ─── the webhook ────────────────────────────────────────────────────────────────────────────────

/**
 * The moves a payment's status may make, by the status it has now. `paid` is final: a refund is not a status but
 * `refunded_cents` on a paid payment. Once finished (`paid`, `failed`, `canceled`, `expired`) it never goes back to
 * `open` or `pending`; money that arrives for a payment that had finished without it (`paid`) is still recorded.
 */
export const PAYMENT_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  open: ['open', 'pending', 'paid', 'failed', 'canceled', 'expired'],
  pending: ['pending', 'paid', 'failed', 'canceled', 'expired'],
  paid: ['paid'],
  failed: ['failed', 'paid'],
  canceled: ['canceled', 'paid'],
  expired: ['expired', 'paid']
}

const canMovePayment = (from: PaymentStatus, to: PaymentStatus): boolean => PAYMENT_TRANSITIONS[from].includes(to)

/** The event of a change (`payments.payment.<status>`, or `.refunded`), in the change's transaction. */
async function emitStatus(ctx: ServiceContext, row: Row, change: PaymentStatus | 'refunded'): Promise<void> {
  await emit(ctx, `payment.${change}`, { type: 'payment', id: row.id }, toPayment(row))
}

/**
 * Mollie's webhook (the public route `POST /webhook`). The request only names a payment: its state is fetched from
 * Mollie (verified by fetching back, SHADE decision 0002 point 9.9). VALIDATION for a body that names no payment of
 * Mollie's shape; a payment this plugin does not know is answered OK and nothing is revealed. Both are refusals,
 * recorded once a minute (`payments.webhook-refused`, the alert rule `payments:webhook-refused`).
 * - A paid amount or currency that differs from what was asked counts as failed.
 * - Refunds Mollie reports that are not recorded yet (one made in Mollie's dashboard) are taken over.
 * - Each change is an event in the same transaction (`payments.payment.<status>`, `payments.payment.refunded`), which
 *   the plugin that started the payment hears durably: retried when its handler fails, and kept while it is off.
 * Nobody signed in started it: it runs as this plugin's own actor.
 */
export async function handleWebhook(ctx: ServiceContext, rawBody: string): Promise<void> {
  const mollie = await mollieFor(ctx)
  const verdict = await inTransaction(ctx, async (inTx) => {
    const tx = inTx.db
    // The row is locked before Mollie is asked, so webhooks handled at the same moment take turns and the later one asks
    // later: the last word is Mollie's latest.
    const checked = await verifyByFetchingBack(rawBody, {
      ...MOLLIE_WEBHOOK_ID,
      fetch: async (id) => {
        const [row] = await tx.select().from(paymentsPayments).where(eq(paymentsPayments.providerPaymentId, id)).for('update')
        return row ? { row, remote: await mollie.getPayment(id) } : null
      }
    })
    if (!checked.ok) return checked.reason
    const { row, remote } = checked.resource
    const mismatch = remote.status === 'paid' && (remote.amountCents !== row.amountCents || remote.currency !== row.currency)
    const reported: PaymentStatus = mismatch ? 'failed' : remote.status
    // Only an allowed move changes the status (`paid` stays paid; a finished payment never reopens); refunds are taken over either way.
    const status = canMovePayment(row.status as PaymentStatus, reported) ? reported : row.status as PaymentStatus
    const refunded = Math.max(row.refundedCents, Math.min(remote.refundedCents, row.amountCents))
    const [changed] = await tx.update(paymentsPayments)
      .set({ status, refundedCents: refunded, ...(status === 'paid' && !row.paidAt ? { paidAt: new Date() } : {}) })
      .where(eq(paymentsPayments.id, row.id))
      .returning()
    if (mismatch) inTx.log.warn(`${row.id}: paid ${remote.amountCents} ${remote.currency}, expected ${row.amountCents} ${row.currency}; marked failed`)
    if (status !== row.status) await emitStatus(inTx, changed!, status)
    if (refunded > row.refundedCents) await emitStatus(inTx, changed!, 'refunded')
    return null
  })
  if (verdict === null) return
  await recordPluginRefusal(ctx, {
    action: WEBHOOK_REFUSED,
    subject: 'mollie',
    summary: verdict === 'no-id' ? 'Refused a payment webhook that named no Mollie payment' : 'Refused a payment webhook about a payment this instance does not know',
    reason: verdict,
    windowMs: 60_000
  })
  if (verdict === 'no-id') throw validation({ key: 'payments.errors.invalidWebhook' }, 'Invalid webhook', [])
}

// ─── the admin ──────────────────────────────────────────────────────────────────────────────────

/** Payments, newest first, by status or plugin. Permission: `payments.payments.read`. */
export async function listPayments(ctx: ServiceContext, query: z.input<typeof PaymentListQuery>): Promise<Paginated<Payment>> {
  assertCan(ctx.actor, 'payments.payments.read')
  const parsed = parseInput(PaymentListQuery, query)
  const conditions: SQL[] = []
  if (parsed.status) conditions.push(eq(paymentsPayments.status, parsed.status))
  if (parsed.source) conditions.push(eq(paymentsPayments.source, parsed.source))
  const where = and(...conditions)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(paymentsPayments).where(where).orderBy(desc(paymentsPayments.createdAt), desc(paymentsPayments.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(paymentsPayments).where(where)
  ])
  return { items: rows.map(toPayment), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * The Payments screen's header: the stored key's mode and the payments that still need it (open, pending, or paid with
 * something left to refund), so the admin knows before replacing the key. Permission: `payments.payments.read`.
 */
export async function paymentsOverview(ctx: ServiceContext): Promise<PaymentsOverview> {
  assertCan(ctx.actor, 'payments.payments.read')
  const apiKey = await apiKeyOf(ctx)
  const [needKey] = await ctx.db.select({ value: count() }).from(paymentsPayments).where(or(
    inArray(paymentsPayments.status, ['open', 'pending']),
    and(eq(paymentsPayments.status, 'paid'), lt(paymentsPayments.refundedCents, paymentsPayments.amountCents))
  ))
  return { mode: apiKey ? (apiKey.startsWith('live_') ? 'live' : 'test') : null, needKey: needKey?.value ?? 0 }
}
