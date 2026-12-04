# Contributing to the payments module

Thanks for helping. This repository is the Payments module for SHADE: a hosted checkout through Mollie for the modules that take money. What it does is in the [README](README.md).

## Issues

Please open an issue for a bug in the module, a question, or an idea. For a bug, the steps to reproduce it and the
versions of the module and of SHADE you used help most. Search the existing issues first.

A bug in SHADE itself or its module SDK belongs in [`shadehq-dev/shade`](https://github.com/shadehq-dev/shade).
The documentation, this module's pages included, is in [`shadehq-dev/shade-docs`](https://github.com/shadehq-dev/shade-docs).

## Pull requests

Pull requests are welcome. For a larger change, open an issue first, so we can agree on the approach before you put
time into it.

### Sign off your commits

Every commit in a pull request carries a sign-off under the [Developer Certificate of Origin](https://developercertificate.org/)
(DCO). With it you state that you wrote the change, or otherwise have the right to submit it under this repository's
licence (Apache-2.0). There is no contributor agreement to sign.

Sign off with `-s`:

```sh
git commit -s -m "Ignore a Mollie webhook for a payment that is already paid"
```

Git adds a line with the name and email of your Git configuration:

```
Signed-off-by: Your Name <you@example.com>
```

Use your real name. Forgot it on earlier commits? `git rebase --signoff main` adds it to every commit of your branch.

### Run the checks

CI does not run on pull requests yet, so run the checks yourself before you open one (Node 26 or later, pnpm and
Docker). The module builds against SHADE's module SDK, which is not on npm yet: it installs in the SHADE workspace,
with this repository at `plugins/payments` (see the [README](README.md)). From `plugins/payments`:

```sh
pnpm typecheck
pnpm test         # the service tests need SHADE_TEST_DATABASE_URL
pnpm test:e2e     # its admin in a browser (build SHADE first: pnpm --dir ../../shade build)
```

A change to `server/payments.sql.ts` runs `pnpm db:generate`; commit what it writes.

### How a change is put together

- One pull request does one thing, with its tests.
- The working rules are in [engineering-principles.md](engineering-principles.md).
- The module uses SHADE only through `@shadestack/module-sdk`.
- A change to what accounts can do comes with a pull request in
  [`shade-docs`](https://github.com/shadehq-dev/shade-docs) that updates its page. The two link each other.
- No new dependency without asking in the issue first.

## Security issues

Never report a vulnerability in a public issue. Follow [SECURITY.md](SECURITY.md) to report it privately.

## The name

The code is Apache-2.0. RG Digital made the name SHADE and its logo. See
[BRAND.md](https://github.com/shadehq-dev/shade/blob/main/BRAND.md).
