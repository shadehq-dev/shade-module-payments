# 0001 — Payments through a hosted checkout

**Status: Accepted** (points accepted from 21 October 2026; moved from SHADE's records on 27 November 2026). Built; the plugin took payments over from core in batch E2, 18 November 2026. Core's part, a hosted checkout only with no card data on the instance, is SHADE's [0013](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0013-capabilities-shade-gives-plugins.md) point 3. Changes: [history](history/0001.md).

## Context
Payments were a core capability (`features/payments`) until batch E2 moved the provider's logic into this plugin on
18 November 2026 ([0002](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0002-what-belongs-in-core.md) point 9.7). The points below were the
plugin's part of SHADE's [0013](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0013-capabilities-shade-gives-plugins.md) point 3 (before 26 November 2026, 0010
point 6) until 27 November 2026, moved word for word and numbered from 1; SHADE's index maps them. Core keeps the rule
they rest on: card data never touches the instance, a checkout redirects to the provider, and core keeps the safety
parts every money-touching plugin needs (idempotency, incoming webhook verification and the money type).

## Decision
1. The provider's logic is the plugin `payments` (`shadehq-dev/shade-plugin-payments`): Mollie over `fetch` (its
   `pluginFetch`, https to `api.mollie.com` only), the payments table, the key as its secret setting (test or live
   comes from the key), the Payments screen.
2. A plugin that takes money `requires` the payments plugin and calls it ([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md)
   point 25): `start`, `get`, `getMany`, `cancel`, `refund`, amounts as `Money` in euros. Each call reaches only the
   caller's own payments, so another plugin's payment is not found. The same idempotency key returns the same payment,
   also for two requests at the same moment.
3. The webhook (`POST /api/v1/user/payments/webhook`, the plugin's public route, 300 a minute per IP) only names a
   payment; the plugin fetches it again from Mollie before anything changes. A paid amount or currency that differs
   counts as failed. The address given to Mollie is built from `SHADE_API_URL`.
4. Every change is an event, `payments.payment.<status>` and `payments.payment.refunded` (a refund made in Mollie's
   dashboard too), heard durably in the starting plugin's `on` ([0014](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0014-one-event-bus-and-realtime.md) point 6): retried when
   its handler fails, kept while it is off. The `onStatus` handler and its `handled_status` are gone.
5. A refund is at most what is left, refunds made at the same moment are all recorded, and a refund is never made twice.

## Rejected alternatives
- **Each plugin its own Mollie client and webhook**: commerce had one; it was removed for one payments integration (the
  payments plugin since 18 November 2026).
- **A payment SDK**: Mollie over `fetch` is enough and adds no dependency.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A forged webhook marking an order paid | The webhook only names a payment; the payments plugin fetches it from Mollie | shade-plugin-payments `test/server/mollie.test.ts`: "verifies a webhook by fetching back: only a payment id of Mollie's shape is asked about (decision 0002 point 9.9)"; `test/server/service.test.ts`: "follows Mollie on webhooks, and states each change once as an event", "refuses a webhook naming no Mollie payment, ignores one it does not know, and records both once a minute" |
| A payment of a lower amount counting as paid | A differing amount or currency counts as failed | shade-plugin-payments `service.test.ts`: "counts a payment of the wrong amount as failed" |
| A double charge on a retried checkout | One payment per idempotency key, also at the same moment | shade-plugin-payments `service.test.ts`: "starts a payment once per idempotency key, with the webhook address, for the plugin that calls", "gives two starts with the same key at the same moment one payment" |
| Refunding more than was paid, or twice | At most what is left; concurrent refunds recorded | shade-plugin-payments `service.test.ts`: "refunds at most what was paid, and records refunds made at the same moment", "keeps a refund Mollie made whose record was lost, and never refunds it twice" |
