<picture><source media="(prefers-color-scheme: dark)" srcset=".github/brand/shade-logo-white.svg"><img src=".github/brand/shade-logo-ink.svg" alt="SHADE" height="40"></picture>

# Payments

A SHADE plugin (`payments`): a hosted checkout through Mollie for the plugins that take money (the shop, later bookings'
deposits, tickets, donations). Visitors pay on Mollie's own page; card data never reaches SHADE. It uses SHADE through
`@shadestack/plugin-sdk` and works with SHADE `^0.1.0`. Until batch E2 (18 November 2026) this was a part of SHADE's
core (`shade/features/payments`); SHADE decision 0002 point 9.7 moved the provider logic into this plugin, and core
kept the safety parts every integration needs: idempotency, incoming webhook verification and the money type.

Its package, `@shadestack/plugin-payments`, has a version line of its own (`versioning: 'own'`, `CHANGELOG.md`) and
gives the plugins that require it the contract of its calls (`./shared`).

## For plugins that take money

A plugin that takes money `requires: { payments: '^0.1.0' }` (it cannot be switched on before this plugin, which needs
its Mollie key first) and imports the contract from `@shadestack/plugin-payments/shared` as a peer dependency, never
this plugin's server code (SHADE decision 0012 point 23):

```ts
import { callPlugin } from '@shadestack/plugin-sdk/server'
import { PAYMENTS_CALLS } from '@shadestack/plugin-payments/shared'

const { paymentId, checkoutUrl } = await callPlugin(ctx, 'payments', PAYMENTS_CALLS, 'start', {
  reference: order.id, amount: { amount: 2550, currency: 'EUR' }, description: 'Order 1001',
  redirectUrl: 'https://example.org/order', locale: 'nl', idempotencyKey: `order:${order.id}`
})
```

The calls (SHADE decision 0012 point 25, D8), each on the caller's own payments only (another plugin's is NOT_FOUND):
- `start`: a hosted checkout; the same `idempotencyKey` gives the same payment back while it can be paid. CONFLICT while
  no key is stored, for another amount under the same key or a finished payment, or when Mollie refuses (the payment
  is then failed); UNAVAILABLE while SHADE's breaker for Mollie is open (nothing reached Mollie, so the same key starts
  it later).
- `get`, `getMany`: payments by id (`Payment`: `amount` and `refunded` as SHADE's `Money` in euros).
- `cancel`: an open payment, where Mollie allows it (bank transfer and a few others); `{ cancelled }`.
- `refund`: part or all of a paid payment, never more than is left; a refund Mollie made that was not recorded is taken
  over first, so it is never made twice.

A call runs with the context it is given: given the caller's transaction, its writes and events commit with it.

Every change of a payment is an event, `payments.payment.<status>` (`pending`, `paid`, `failed`, `canceled`, `expired`)
and `payments.payment.refunded` (also for a refund made in Mollie's dashboard), with the payment as its data. The plugin
that started the payment hears them in `on`, durably (retried when its handler throws, kept while it is off): it reads
`event.data.source` to keep to its own, and is best served reading the payment again (`get`), so the latest state counts
whatever order the events arrive in.

## How it works

- `server/service.ts`: starting, reading, cancelling and refunding, the webhook, the admin's list and overview.
  `PAYMENT_TRANSITIONS`: `paid` is final (a refund is `refunded_cents`); a finished payment never reopens; money that
  arrives for a finished payment still counts. The webhook locks the payment row before it asks Mollie, so webhooks at
  the same moment take turns and the later answer stays. A paid amount or currency other than what was asked counts as
  failed.
- `server/mollie.ts`: Mollie's API v2 over the plugin's `fetch` (`pluginFetch`: https to `api.mollie.com` only, SHADE's
  breaker per host, 10 seconds), no SDK; amounts converted with integer math.
- The webhook is the public route `POST /webhook`, so Mollie calls `<SHADE_API_URL>/api/v1/account/payments/webhook`
  (300 a minute per IP). Its body only names a payment (`id=tr_…`): verified by fetching back (SHADE's
  `verifyByFetchingBack`, decision 0002 point 9.9), nothing else in the request is trusted. A body naming no Mollie
  payment is VALIDATION; one naming a payment this instance never started is answered OK. Both are refusals, audited
  once a minute (`payments.webhook-refused`, `recordPluginRefusal`); five such minutes in a quarter of an hour raise the
  security alert `payments:webhook-refused` (the manifest part `alerts`).
- `server/payments.sql.ts`: the table `payments_payments` (`migrations/`). The key is the secret setting `mollieApiKey`,
  sealed by SHADE and never shown again; a `test_…` key takes no real money.
- Retention: paid payments are kept seven years by default (Dutch bookkeeping law, the default for Dutch setups), payments never paid 90 days by default.
- MCP tools (`server/mcp.ts`, read-only, `payments.read`, granted to the AI): `payments_by_status` and
  `payments_recent`, amounts and statuses, never a checkout address.
- Admin: Payments (`/plugins/payments/list`, `payments.payments.read`, admins by default): the key's mode, the payments
  that still need the stored key (open ones, paid ones not fully refunded: replacing the key with another account's
  breaks their updates and refunds), and the list by status and plugin.

## Tests

- `test/server/service.test.ts` (Postgres, through SHADE's `testInstance`, two plugins that require this one calling
  it): one payment per key and per plugin, the breaker, webhooks and their events, refusals, late and simultaneous
  webhooks, wrong amounts, refunds at the same moment and refunds taken over, cancelling, the key's overview.
- `test/server/mollie.test.ts`: amounts, the requests Mollie gets, statuses, and verifying by fetching back.
- `test/plugin.test.ts`: the manifest and the texts in English and Dutch.
- `testing/index.ts` (`@shadestack/plugin-payments/testing`, for tests only): `fakeMollie()`, Mollie's API answered in
  the test (`stubPluginNetwork`), `storeMollieKey` and `callMollieWebhook`. The shop's tests use it too.
- `e2e/`: the Payments screen against SHADE's test instance (`pnpm test:e2e`).

Mollie first, and euros only for now. Another provider is another implementation of `server/mollie.ts`'s client.
