# @shadestack/plugin-payments

The payments plugin's package has a version line of its own (SHADE decision 0009 point 7), as the website plugin's does:
a release says which SHADE versions it supports (its peer range on `@shadestack/plugin-sdk`, and the plugin's `shade`
range) and what changed for the plugins that call it (`./shared`).

## 0.1.0

Not released yet.

- The first release (batch E2, 18 November 2026): SHADE's payments moved out of core into this plugin (SHADE decision
  0049 point 9.7), for SHADE `^0.1.0`. The calls `start`, `get`, `getMany`, `cancel` and `refund` for the plugins
  that require it (`PAYMENTS_CALLS` in `./shared`, amounts as SHADE's `Money` in euros), the events
  `payments.payment.<status>` and `payments.payment.refunded`, the Payments screen, its Mollie key as a secret
  setting, read-only MCP tools and the security alert `payments:webhook-refused`.
