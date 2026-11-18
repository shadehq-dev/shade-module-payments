# Security policy

## Reporting a vulnerability

Please report security vulnerabilities **privately**, never in a public issue, discussion or pull request.

Email RG Digital at **security@rg-digital.dev**, in Dutch or English. This repository (`shadehq-dev/shade-plugin-payments`) is
private; for SHADE itself, use GitHub's private vulnerability reporting on
[`shadehq-dev/shade`](https://github.com/shadehq-dev/shade/security/advisories/new) once it is public, or the same
address. A running SHADE instance names its own contact at `/.well-known/security.txt`.

Please include:
- what is affected (the part, the route or screen, the version or commit);
- how to reproduce it, step by step, or a proof of concept;
- what an attacker could do with it, as you see it.

We will acknowledge the report, keep you informed while we look into it, and agree with you when the details are
published. Please give us a reasonable time to fix the issue before you disclose it.

## Scope

In scope: the analytics plugin (this repository).

Out of scope: vulnerabilities in third-party dependencies that SHADE does not make worse (report those upstream), the
configuration of a particular server or deployment, denial of service by sheer volume, social engineering and
physical attacks. Only test against an instance you run yourself, or one whose owner has given you written
permission.

## Status

SHADE is **pre-release**: it is not meant for production use yet, there are no supported releases, and fixes land on
the `main` branch.

## Credit

If you wish, we credit you by name (or handle) in the advisory and the release notes for the fix. Tell us in your
report how you want to be credited, or that you prefer not to be.
