import type { PluginCallContract } from '@shadestack/plugin-sdk/shared'
import * as z from 'zod'
import { EuroAmount, MAX_PAYMENT_CENTS, Payment } from './payments.ts'

/*
 * The calls this plugin offers the plugins that require it (SHADE decision 0012 point 25, D8): a calling plugin imports
 * this contract from `@shadestack/plugin-payments/shared` and calls `callPlugin(ctx, 'payments', PAYMENTS_CALLS, name,
 * input)`. Each call reaches only the caller's own payments: another plugin's is NOT_FOUND. The caller checks its own
 * permissions first (a refund is the shop's `commerce.orders.refund`); this plugin checks what is its own to check.
 */

const PaymentId = z.object({ id: z.string().min(1).max(64) })

/** What a plugin asks for to start a payment: an amount, what it is for, and where the visitor returns. */
export const StartPaymentInput = z.object({
  /** The plugin's own record (an order id). */
  reference: z.string().min(1).max(200),
  amount: EuroAmount.refine(value => value.amount >= 1 && value.amount <= MAX_PAYMENT_CENTS, 'An amount of at least one cent'),
  description: z.string().trim().min(1).max(255),
  /** Where the provider sends the visitor afterwards: a page of the site. */
  redirectUrl: z.url().max(2000),
  /** The page's language (`nl`, `en`), for the provider's checkout. */
  locale: z.string().max(10).optional(),
  /** A retried start with the same key returns the same payment instead of a second one. */
  idempotencyKey: z.string().min(8).max(200)
})
export type StartPaymentInput = z.input<typeof StartPaymentInput>

export const RefundPaymentInput = PaymentId.extend({
  amount: EuroAmount.refine(value => value.amount >= 1, 'A refund of at least one cent'),
  reason: z.string().trim().max(255).optional()
})
export type RefundPaymentInput = z.input<typeof RefundPaymentInput>

export const PAYMENTS_CALLS = {
  start: {
    description: 'Starts a hosted checkout for the caller: the payment\'s id and where to send the visitor',
    input: StartPaymentInput,
    answer: z.object({ paymentId: z.string(), checkoutUrl: z.string() })
  },
  get: {
    description: 'One of the caller\'s payments',
    input: PaymentId,
    answer: Payment
  },
  getMany: {
    description: 'Several of the caller\'s payments in one query (a list of orders), in no set order; unknown ids are left out',
    input: z.object({ ids: z.array(z.string().max(64)).max(500) }),
    answer: z.array(Payment)
  },
  cancel: {
    description: 'Cancels one of the caller\'s payments that is not paid yet, where the provider allows it: whether it did',
    input: PaymentId,
    answer: z.object({ cancelled: z.boolean() })
  },
  refund: {
    description: 'Refunds (part of) one of the caller\'s paid payments: the payment after the refund',
    input: RefundPaymentInput,
    answer: Payment
  }
} satisfies PluginCallContract
