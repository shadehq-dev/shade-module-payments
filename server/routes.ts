import { parseInput, type ModuleRoute } from '@shadestack/module-sdk/server'
import { Payment, PaymentListQuery, PaymentsOverview } from '../shared/payments.ts'
import { handleWebhook, listPayments, paymentsOverview, WEBHOOK_PATH } from './service.ts'

/**
 * The module's routes. Mollie's webhook is a public route, so it is served at `/api/v1/account/payments/webhook`; the
 * Payments screen's are the team's, at `/api/packages/payments/*`.
 */
export const routes: ModuleRoute[] = [
  {
    method: 'POST',
    path: WEBHOOK_PATH,
    auth: 'public',
    // 300 a minute per IP, far above what a shop needs, so nobody can make the API call Mollie without end.
    rateLimit: { limit: 300, windowMs: 60_000, key: 'ip' },
    rawBody: true,
    doc: { summary: 'Mollie\'s webhook: it only names a payment, which is fetched from Mollie again' },
    handler: async (ctx, request) => {
      await handleWebhook(ctx, request.rawBody ?? '')
      return { ok: true }
    }
  },
  {
    method: 'GET',
    path: '/payments',
    doc: { summary: 'The payments, newest first, by status or plugin', query: PaymentListQuery },
    handler: (ctx, request) => listPayments(ctx, parseInput(PaymentListQuery, request.query))
  },
  {
    method: 'GET',
    path: '/overview',
    doc: { summary: 'The stored key\'s mode and the payments that still need it' },
    handler: (ctx): Promise<PaymentsOverview> => paymentsOverview(ctx)
  }
]

export type { Payment }
