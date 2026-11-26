import { createdAt, id } from '@shadestack/plugin-sdk/server'
import { index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

/**
 * Payments (SHADE decision 0013): one per hosted checkout. The status follows the provider (fetched again on every
 * webhook, never taken from the request). Amounts are whole cents in `currency` (always EUR).
 */
export const paymentsPayments = pgTable('payments_payments', {
  id: id(),
  /** The plugin it is for: `commerce`. */
  source: text('source').notNull(),
  /** The plugin's own record: an order id. */
  reference: text('reference').notNull(),
  amountCents: integer('amount_cents').notNull(),
  refundedCents: integer('refunded_cents').notNull().default(0),
  currency: text('currency').notNull().default('EUR'),
  description: text('description').notNull(),
  status: text('status').notNull().default('open'),
  provider: text('provider').notNull(),
  mode: text('mode').notNull(),
  providerPaymentId: text('provider_payment_id').unique(),
  checkoutUrl: text('checkout_url'),
  idempotencyKey: text('idempotency_key').notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date())
}, t => [
  uniqueIndex('payments_payments_source_idempotency_key_idx').on(t.source, t.idempotencyKey),
  index('payments_payments_source_reference_idx').on(t.source, t.reference),
  index('payments_payments_created_at_idx').on(t.createdAt)
])
