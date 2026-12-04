import { and, isNotNull, isNull, lt } from 'drizzle-orm'
import { defineModule } from '@shadestack/module-sdk/server'
import { PAYMENTS_ACTIONS } from './shared/actions.ts'
import { PaymentEventData } from './shared/payments.ts'
import { SECRET_SETTINGS, SETTINGS_FIELDS } from './shared/settings.ts'
import { provides } from './server/calls.ts'
import { paymentsTools } from './server/mcp.ts'
import { paymentsPayments } from './server/payments.sql.ts'
import { routes } from './server/routes.ts'
import { WEBHOOK_REFUSED } from './server/service.ts'

export * from './shared/actions.ts'
export * from './shared/index.ts'

/**
 * Payments (SHADE decision 0013; out of core since batch E2, decision 0002 point 9.7): a hosted checkout through
 * Mollie for the modules that take money. A module that requires this one starts, reads, cancels and refunds its own
 * payments through calls (`provides`, decision 0012 point 25) and hears every change as an event
 * (`payments.payment.<status>`). Card data never reaches SHADE.
 */
export default defineModule({
  name: 'payments',
  version: '0.1.0',
  shade: '^0.1.0-next.0',
  description: 'Hosted checkout through Mollie for the plugins that take money.',

  // What it may do (SHADE decision 0011): Mollie's API over https, and its webhook as a public route.
  capabilities: {
    http: {},
    network: { hosts: ['api.mollie.com'] }
  },

  // Its key: the module needs setup until one is stored, and the modules that require it wait for it.
  settings: { fields: SETTINGS_FIELDS, secrets: [...SECRET_SETTINGS] },

  db: {
    tables: { paymentsPayments },
    migrationsFolder: 'migrations'
  },

  server: { routes },

  provides,

  // Every change of a payment (SHADE decision 0012 point 24): the module that started it hears it durably in its `on`.
  emits: {
    'payment.pending': { description: 'A payment is waiting for the bank or the card company', data: PaymentEventData },
    'payment.paid': { description: 'A payment was paid', data: PaymentEventData },
    'payment.failed': { description: 'A payment failed, or was paid with another amount than asked', data: PaymentEventData },
    'payment.canceled': { description: 'A payment was cancelled before it was paid', data: PaymentEventData },
    'payment.expired': { description: 'A payment was not paid in time', data: PaymentEventData },
    'payment.refunded': { description: 'A paid payment was refunded, in part or in full (here or in Mollie\'s dashboard)', data: PaymentEventData }
  },

  // Forged status calls (a body naming no Mollie payment, or one nobody started) in a burst: an alert (plan F2).
  alerts: {
    rules: [{
      name: 'webhook-refused',
      title: { en: 'Payment webhooks are being refused', nl: 'Betaalwebhooks worden geweigerd' },
      help: {
        en: 'Calls to the payment webhook named no Mollie payment, or a payment this site never started, in 5 or more minutes of the last 15. Mollie itself never does that: someone may be trying to fake a payment. Nothing was changed.',
        nl: 'Aanroepen van de betaalwebhook noemden geen Mollie-betaling, of een betaling die deze site nooit startte, in 5 of meer minuten van de laatste 15. Mollie doet dat zelf nooit: iemand probeert misschien een betaling na te maken. Er is niets veranderd.'
      },
      burst: { action: WEBHOOK_REFUSED, count: 5, windowMinutes: 15 }
    }]
  },

  // Payments are bookkeeping records once paid: Dutch law keeps them seven years. One never paid is a record of
  // nothing and goes much sooner.
  retention: [
    {
      key: 'paid',
      label: 'payments.retention.paid',
      help: 'payments.retention.paidHelp',
      defaultDays: 2557,
      minDays: 2557,
      purge: async (db, before) => (await db.delete(paymentsPayments).where(and(isNotNull(paymentsPayments.paidAt), lt(paymentsPayments.createdAt, before))).returning({ id: paymentsPayments.id })).length
    },
    {
      key: 'unpaid',
      label: 'payments.retention.unpaid',
      help: 'payments.retention.unpaidHelp',
      defaultDays: 90,
      minDays: 30,
      purge: async (db, before) => (await db.delete(paymentsPayments).where(and(isNull(paymentsPayments.paidAt), lt(paymentsPayments.createdAt, before))).returning({ id: paymentsPayments.id })).length
    }
  ],

  // Read-only tools for an AI assistant (SHADE decision 0012 point 28): payments by status, and the latest ones.
  mcp: { tools: paymentsTools },

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/modules/payments/list', name: 'payments', file: 'admin/PaymentsPage.vue' }
    ],
    sidebar: [
      { label: 'payments.sidebar.payments', icon: 'i-lucide-credit-card', to: '/modules/payments/list', requires: 'payments.payments.read', section: 'sales' }
    ]
  },

  permissions: {
    actions: PAYMENTS_ACTIONS,
    // The Payments screen is the admins' (they hold every action); the AI's read-only tools read numbers only.
    grants: {
      ai: ['payments.read']
    }
  }
})
