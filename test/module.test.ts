import { fileURLToPath } from 'node:url'
import { checkModuleTexts, validateModule } from '@shadestack/module-sdk/testing'
import { describe, expect, it } from 'vitest'
import payments from '../module.ts'
import { PAYMENTS_CALLS } from '../shared/calls.ts'

describe('payments manifest', () => {
  it('passes the loader checks: Mollie over https, its key a secret, its calls, events and alert rule', () => {
    expect(() => validateModule(payments)).not.toThrow()
    expect(payments.capabilities).toEqual({ http: {}, network: { hosts: ['api.mollie.com'] } })
    expect(payments.settings?.secrets).toEqual(['mollieApiKey'])
    // The calls it offers are exactly its published contract.
    expect(Object.keys(payments.provides ?? {})).toEqual(Object.keys(PAYMENTS_CALLS))
    expect(Object.keys(payments.emits ?? {})).toEqual(['payment.pending', 'payment.paid', 'payment.failed', 'payment.canceled', 'payment.expired', 'payment.refunded'])
    expect(payments.alerts?.rules.map(rule => [rule.name, rule.burst.action])).toEqual([['webhook-refused', 'payments.webhook-refused']])
    // Mollie's webhook: public, rate-limited, with its raw body.
    expect(payments.server?.routes?.find(route => route.path === '/webhook')).toMatchObject({ method: 'POST', auth: 'public', rawBody: true, rateLimit: { limit: 300, windowMs: 60_000, key: 'ip' } })
  })

  it('has its texts in English and Dutch', () => {
    expect(checkModuleTexts(payments, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
