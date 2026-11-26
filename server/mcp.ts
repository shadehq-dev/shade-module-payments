import { and, count, desc, eq, gte, sum, type SQL } from 'drizzle-orm'
import { assertCan, defineMcpTool, type PluginMcpTool, type PluginMcpToolSpec } from '@shadestack/plugin-sdk/server'
import * as z from 'zod'
import { PaymentStatus } from '../shared/payments.ts'
import { paymentsPayments } from './payments.sql.ts'

/*
 * The AI's read-only tools for payments (SHADE decision 0012 point 28): an assistant can answer "how much came in this
 * week?" or "which payments failed today?". Each is `safe-for-ai`, gated by `payments.read` (granted to `ai`), and
 * each handler checks it again. A payment holds no customer: these tools give amounts in cents, statuses, the plugin
 * and its record (an order id), never a checkout address. Nothing refunds or changes anything.
 */

/** A tool, safe for the AI and read-only (core checks its action at load and before each call). */
function tool<I extends z.ZodObject>(spec: Omit<PluginMcpToolSpec<I>, 'action' | 'readOnly'>): PluginMcpTool {
  return defineMcpTool({ ...spec, action: 'payments.read', readOnly: true })
}

const DAY_MS = 24 * 60 * 60 * 1000

export const paymentsTools: PluginMcpTool[] = [
  tool({
    name: 'payments_by_status',
    description: 'The payments started in the last days (7 unless days is given), per status: how many, the amount asked and what has been refunded, in euro cents. Totals only.',
    input: z.object({ days: z.number().int().min(1).max(366).default(7).describe('How many days back, 1 to 366') }),
    handler: async (ctx, input) => {
      assertCan(ctx.actor, 'payments.read')
      const since = new Date(Date.now() - input.days * DAY_MS)
      const rows = await ctx.db.select({ status: paymentsPayments.status, count: count(), amountCents: sum(paymentsPayments.amountCents), refundedCents: sum(paymentsPayments.refundedCents) })
        .from(paymentsPayments).where(gte(paymentsPayments.createdAt, since)).groupBy(paymentsPayments.status)
      return {
        since: since.toISOString(),
        currency: 'EUR',
        statuses: rows.map(row => ({ status: row.status, count: row.count, amountCents: Number(row.amountCents ?? 0), refundedCents: Number(row.refundedCents ?? 0) }))
      }
    }
  }),
  tool({
    name: 'payments_recent',
    description: 'The latest payments, newest first, maybe of one status or one plugin: when, the plugin and its record (an order id), what it was for, the amount and what was refunded in euro cents, the status and whether it was a test payment. No checkout address.',
    input: z.object({
      limit: z.number().int().min(1).max(50).default(20).describe('How many payments, 1 to 50'),
      status: PaymentStatus.optional().describe('Only payments of this status'),
      plugin: z.string().max(64).optional().describe('Only payments of this plugin, such as commerce')
    }),
    handler: async (ctx, input) => {
      assertCan(ctx.actor, 'payments.read')
      const conditions: SQL[] = []
      if (input.status) conditions.push(eq(paymentsPayments.status, input.status))
      if (input.plugin) conditions.push(eq(paymentsPayments.source, input.plugin))
      const rows = await ctx.db.select().from(paymentsPayments).where(and(...conditions)).orderBy(desc(paymentsPayments.createdAt), desc(paymentsPayments.id)).limit(input.limit)
      return {
        payments: rows.map(row => ({
          createdAt: row.createdAt.toISOString(),
          plugin: row.source,
          reference: row.reference,
          description: row.description,
          amountCents: row.amountCents,
          refundedCents: row.refundedCents,
          currency: row.currency,
          status: row.status,
          test: row.mode === 'test',
          paidAt: row.paidAt?.toISOString() ?? null
        }))
      }
    }
  })
]
