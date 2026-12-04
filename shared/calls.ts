import type { ModuleCallContract } from '@shadestack/module-sdk/shared'
import * as z from 'zod'
import { EuroAmount, MAX_PAYMENT_CENTS, Payment } from './payments.ts'

/*
 * The calls this module offers the modules that require it (SHADE decision 0012 point 25, D8): a calling module imports
 * this contract from `@shadestack/module-payments/shared` and calls `callModule(ctx, 'payments', PAYMENTS_CALLS, name,
 * input)`. Each call reaches only the caller's own payments: another module's is NOT_FOUND. The caller checks its own
 * permissions first (a refund is the shop's `commerce.orders.refund`); this module checks what is its own to check.
 */

const PaymentId = z.object({ id: z.string().min(1).max(64) })

/** What a module asks for to start a payment: an amount, what it is for, and where the visitor returns. */
export const StartPaymentInput = z.object({
  /** The module's own record (an order id). */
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
} satisfies ModuleCallContract
