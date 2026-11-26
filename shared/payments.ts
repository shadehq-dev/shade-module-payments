import { Id, ListQuery, Timestamp } from '@shadestack/plugin-sdk/shared'
import * as z from 'zod'

/*
 * Payments (SHADE decision 0013; moved out of core in batch E2, decision 0002 point 9.7): plugins that charge money
 * (the shop, bookings, tickets, donations) start a hosted checkout through this plugin's calls; the client enters the
 * provider's API key in the plugin's settings. Card data never reaches SHADE. Browser-safe: the admin screen and the
 * calling plugins read these shapes.
 */

export const PaymentProviderName = z.enum(['mollie'])
export type PaymentProviderName = z.infer<typeof PaymentProviderName>

/** A payment's state, as the provider reports it and the plugin stores it. */
export const PaymentStatus = z.enum(['open', 'pending', 'paid', 'failed', 'canceled', 'expired'])
export type PaymentStatus = z.infer<typeof PaymentStatus>
export const PAYMENT_STATUSES = PaymentStatus.options

/** A Mollie API key: `test_…` while trying out, `live_…` to take real money. */
export const MOLLIE_API_KEY = /^(test|live)_[A-Za-z0-9]{20,}$/

/** The most one payment may be: a million euros. */
export const MAX_PAYMENT_CENTS = 100_000_000

/**
 * A money amount in euros (SHADE's `Money`, decision 0002 point 21.2): whole cents and the currency. Payments take
 * euros only (0002: one business, EUR).
 */
export const EuroAmount = z.strictObject({
  amount: z.number().int().min(0).max(MAX_PAYMENT_CENTS),
  currency: z.literal('EUR')
})
export type EuroAmount = z.infer<typeof EuroAmount>

/** A payment as the calling plugins and the admin see it. `refunded` is what was paid back of `amount`. */
export const Payment = z.object({
  id: Id,
  source: z.string(),
  reference: z.string(),
  amount: EuroAmount,
  refunded: EuroAmount,
  description: z.string(),
  status: PaymentStatus,
  provider: PaymentProviderName,
  /** Test payments take no real money. */
  mode: z.enum(['test', 'live']),
  providerPaymentId: z.string().nullable(),
  checkoutUrl: z.string().nullable(),
  paidAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp
})
export type Payment = z.infer<typeof Payment>

export const PaymentListQuery = ListQuery.pick({ page: true, perPage: true }).extend({
  status: PaymentStatus.optional(),
  source: z.string().max(64).optional()
})
export type PaymentListQuery = z.infer<typeof PaymentListQuery>

/** The Payments screen's header: the mode the stored key runs in, and the payments that still need that key. */
export const PaymentsOverview = z.object({
  /** `test` takes no real money. Null until a key is stored. */
  mode: z.enum(['test', 'live']).nullable(),
  /**
   * Payments that still need the stored key: open or pending ones, and paid ones not fully refunded. Webhooks and
   * refunds for them go to Mollie with the key stored now, so replacing it with another account's or a live key for a
   * test one breaks them.
   */
  needKey: z.number().int()
})
export type PaymentsOverview = z.infer<typeof PaymentsOverview>

/** What a payment event carries (`payments.payment.<status>`): the payment as it is after the change. */
export const PaymentEventData = Payment
