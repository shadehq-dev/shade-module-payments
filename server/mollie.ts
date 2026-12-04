import type { PaymentStatus } from '../shared/payments.ts'

/*
 * Mollie's API v2 over the module's own `fetch` (`moduleFetch`: https to api.mollie.com only, with SHADE's breaker for
 * the host and a 10-second limit; decisions 0011 point 13 and 0018 point 13), no SDK (https://docs.mollie.com/reference).
 * Errors carry Mollie's `detail`, never the API key. Amounts are whole cents here and Mollie's `"12.34"` strings there,
 * converted with integer math.
 */

/** Mollie's API. */
export const MOLLIE_API = 'https://api.mollie.com/v2'

/** How the client reaches Mollie: the module's `fetch`, so SHADE's rules for outgoing calls hold. */
export type MollieFetch = (url: string, init: RequestInit) => Promise<Response>

export interface MollieOptions {
  /** `live_…` or `test_…`, the module's secret setting. */
  apiKey: string
  fetch: MollieFetch
  /** Default `MOLLIE_API`. */
  baseUrl?: string
}

/** A payment as Mollie reports it, in cents. */
export interface MolliePayment {
  status: PaymentStatus
  amountCents: number
  currency: string
  refundedCents: number
}

export interface MollieClient {
  /** `test` takes no real money. */
  readonly mode: 'test' | 'live'
  createPayment(input: { paymentId: string, amountCents: number, description: string, redirectUrl: string, webhookUrl: string, locale?: string, idempotencyKey: string }): Promise<{ providerPaymentId: string, checkoutUrl: string }>
  getPayment(providerPaymentId: string): Promise<MolliePayment>
  /** Mollie cancels only payments that are `isCancelable` (bank transfer and some others); another answers 422. */
  cancel(providerPaymentId: string): Promise<{ status: PaymentStatus }>
  refund(providerPaymentId: string, amountCents: number, reason?: string): Promise<{ providerRefundId: string }>
}

/**
 * Where Mollie's webhook names the payment, verified by fetching back (SHADE decision 0002 point 9.9): an unsigned form
 * body `id=tr_…`, the id of Mollie's shape whole. Nothing else in the request is trusted.
 */
export const MOLLIE_WEBHOOK_ID = { field: 'id', pattern: /tr_[A-Za-z0-9]{4,40}/ }

const LOCALES: Record<string, string> = { nl: 'nl_NL', en: 'en_US', de: 'de_DE', fr: 'fr_FR', es: 'es_ES', it: 'it_IT' }

/** `1234` → `"12.34"`, with integer math. */
export const toMollieAmount = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`

/** `"12.34"` → `1234`, with integer math (never floats). */
export function fromMollieAmount(value: string): number {
  const match = /^(\d+)\.(\d{2})$/.exec(value)
  if (!match) throw new Error(`Unexpected amount from Mollie: ${value}`)
  return Number(match[1]) * 100 + Number(match[2])
}

const STATUSES: Record<string, PaymentStatus> = {
  open: 'open',
  pending: 'pending',
  authorized: 'pending',
  paid: 'paid',
  failed: 'failed',
  canceled: 'canceled',
  expired: 'expired'
}

function statusOf(value: string): PaymentStatus {
  const status = STATUSES[value]
  if (!status) throw new Error(`Unknown Mollie payment status: ${value}`)
  return status
}

export function createMollieClient(options: MollieOptions): MollieClient {
  const base = (options.baseUrl ?? MOLLIE_API).replace(/\/+$/, '')

  async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const response = await options.fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${options.apiKey}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {})
    })
    const text = await response.text()
    const data = text ? JSON.parse(text) as Record<string, unknown> : {}
    if (!response.ok) throw new Error(`Mollie answered ${response.status}: ${typeof data.detail === 'string' ? data.detail : response.statusText}`)
    return data as T
  }

  return {
    mode: options.apiKey.startsWith('live_') ? 'live' : 'test',

    async createPayment(input) {
      const payment = await call<{ id: string, _links: { checkout?: { href: string } } }>('POST', '/payments', {
        amount: { currency: 'EUR', value: toMollieAmount(input.amountCents) },
        description: input.description,
        redirectUrl: input.redirectUrl,
        webhookUrl: input.webhookUrl,
        ...(input.locale && LOCALES[input.locale] ? { locale: LOCALES[input.locale] } : {}),
        metadata: { paymentId: input.paymentId }
      }, { 'idempotency-key': input.idempotencyKey })
      const checkoutUrl = payment._links.checkout?.href
      if (!checkoutUrl) throw new Error('Mollie returned no checkout link')
      return { providerPaymentId: payment.id, checkoutUrl }
    },

    async getPayment(providerPaymentId) {
      const payment = await call<{ status: string, amount: { currency: string, value: string }, amountRefunded?: { value: string } }>('GET', `/payments/${encodeURIComponent(providerPaymentId)}`)
      return { status: statusOf(payment.status), amountCents: fromMollieAmount(payment.amount.value), currency: payment.amount.currency, refundedCents: payment.amountRefunded ? fromMollieAmount(payment.amountRefunded.value) : 0 }
    },

    async cancel(providerPaymentId) {
      const payment = await call<{ status: string }>('DELETE', `/payments/${encodeURIComponent(providerPaymentId)}`)
      // A status it does not know is no cancel: the payment may still be payable.
      return { status: statusOf(payment.status) }
    },

    async refund(providerPaymentId, amountCents, reason) {
      const refund = await call<{ id: string }>('POST', `/payments/${encodeURIComponent(providerPaymentId)}/refunds`, {
        amount: { currency: 'EUR', value: toMollieAmount(amountCents) },
        ...(reason ? { description: reason } : {})
      })
      return { providerRefundId: refund.id }
    }
  }
}
