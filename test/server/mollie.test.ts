import { describe, expect, it } from 'vitest'
import { verifyByFetchingBack } from '@shadestack/plugin-sdk/server'
import { createMollieClient, fromMollieAmount, MOLLIE_WEBHOOK_ID, toMollieAmount } from '../../server/mollie.ts'

/** A fake Mollie: records requests and answers from a table. */
function fakeMollie(answers: Record<string, { status?: number, body: unknown }>) {
  const requests: { method: string, url: string, headers: Record<string, string>, body: unknown }[] = []
  const fetch = async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET'
    requests.push({ method, url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const answer = answers[`${method} ${url.replace('https://api.mollie.com/v2', '')}`]
    if (!answer) return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 })
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }
  return { fetch, requests }
}

describe('Mollie', () => {
  it('converts amounts with integer math', () => {
    expect(toMollieAmount(1234)).toBe('12.34')
    expect(toMollieAmount(5)).toBe('0.05')
    expect(toMollieAmount(100_000)).toBe('1000.00')
    expect(fromMollieAmount('12.34')).toBe(1234)
    expect(fromMollieAmount('0.10')).toBe(10)
    expect(() => fromMollieAmount('12.3')).toThrow()
  })

  it('creates a payment with an idempotency key and returns its checkout', async () => {
    const mollie = fakeMollie({ 'POST /payments': { status: 201, body: { id: 'tr_abc123', _links: { checkout: { href: 'https://www.mollie.com/checkout/abc' } } } } })
    const provider = createMollieClient({ apiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', fetch: mollie.fetch })
    expect(provider.mode).toBe('test')
    const created = await provider.createPayment({ paymentId: 'p1', amountCents: 2550, description: 'Bestelling 1001', redirectUrl: 'https://example.org/bedankt', webhookUrl: 'https://admin.example.org/api/v1/account/payments/webhook', locale: 'nl', idempotencyKey: 'shop:k1' })
    expect(created).toEqual({ providerPaymentId: 'tr_abc123', checkoutUrl: 'https://www.mollie.com/checkout/abc' })
    expect(mollie.requests[0]).toMatchObject({
      headers: { 'authorization': 'Bearer test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'idempotency-key': 'shop:k1' },
      body: { amount: { currency: 'EUR', value: '25.50' }, locale: 'nl_NL', metadata: { paymentId: 'p1' } }
    })
  })

  it('cancels a payment that is not paid yet', async () => {
    const mollie = fakeMollie({ 'DELETE /payments/tr_abc123': { body: { status: 'canceled', amount: { currency: 'EUR', value: '25.50' } } } })
    expect(await createMollieClient({ apiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', fetch: mollie.fetch }).cancel('tr_abc123')).toEqual({ status: 'canceled' })
  })

  it('never takes a status it does not know as canceled (codebase review F6)', async () => {
    const mollie = fakeMollie({ 'DELETE /payments/tr_abc123': { body: { status: 'something-new', amount: { currency: 'EUR', value: '25.50' } } } })
    await expect(createMollieClient({ apiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', fetch: mollie.fetch }).cancel('tr_abc123')).rejects.toThrow(/something-new/)
  })

  it('reads how much Mollie has refunded', async () => {
    const mollie = fakeMollie({ 'GET /payments/tr_abc123': { body: { status: 'paid', amount: { currency: 'EUR', value: '25.50' }, amountRefunded: { currency: 'EUR', value: '10.00' } } } })
    expect(await createMollieClient({ apiKey: 'test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', fetch: mollie.fetch }).getPayment('tr_abc123')).toMatchObject({ status: 'paid', refundedCents: 1000 })
  })

  it('reads a payment\'s status and amount, and refunds', async () => {
    const mollie = fakeMollie({
      'GET /payments/tr_abc123': { body: { status: 'authorized', amount: { currency: 'EUR', value: '25.50' } } },
      'POST /payments/tr_abc123/refunds': { status: 201, body: { id: 're_1' } }
    })
    const provider = createMollieClient({ apiKey: 'live_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', fetch: mollie.fetch })
    expect(provider.mode).toBe('live')
    expect(await provider.getPayment('tr_abc123')).toEqual({ status: 'pending', amountCents: 2550, currency: 'EUR', refundedCents: 0 })
    expect(await provider.refund('tr_abc123', 500, 'Kapot')).toEqual({ providerRefundId: 're_1' })
    expect(mollie.requests[1]!.body).toEqual({ amount: { currency: 'EUR', value: '5.00' }, description: 'Kapot' })
    await expect(provider.getPayment('tr_missing')).rejects.toThrow(/Mollie answered 404: Not found/)
  })

  it('verifies a webhook by fetching back: only a payment id of Mollie\'s shape is asked about (decision 0002 point 9.9)', async () => {
    const asked: string[] = []
    const fetch = async (id: string) => {
      asked.push(id)
      return id
    }
    expect(await verifyByFetchingBack('id=tr_abc123', { ...MOLLIE_WEBHOOK_ID, fetch })).toEqual({ ok: true, id: 'tr_abc123', resource: 'tr_abc123' })
    for (const body of ['id=../../x', 'id=tr_abc123/refunds', 'id=ord_abc123', '']) {
      expect(await verifyByFetchingBack(body, { ...MOLLIE_WEBHOOK_ID, fetch })).toEqual({ ok: false, reason: 'no-id' })
    }
    expect(asked).toEqual(['tr_abc123'])
  })
})
