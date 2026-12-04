# Engineering principles

These rules apply to every change in this repo. They sit on top of the project's own conventions in its AGENTS.md or CLAUDE.md; when the two disagree, the project conventions win.

One source: SHADE's `engineering-principles.md`. The SHADE workspace copies it into the docs, the site, the official modules and itself (`pnpm copies --write`), and its `pnpm test` fails while a copy differs: change it in SHADE, not in a copy.

## Before changing code

**Chesterton's Fence.** Don't remove or replace code until you know why it's there. Read the code the change touches and the code that calls it, and trace the real flow before choosing a solution.

**Principle of Least Astonishment.** Follow the patterns, naming and structure already used in this repo. New code should look like it was written by the same person as the code around it.

**British English in text people read.** The site, the admin's texts and the docs use British spelling (colour, licence, organisation) and dates such as 16 November 2026. Code identifiers, CSS properties, API and package fields and proper names stay as they are (`color`, `license`, Apache License 2.0).

## Scope

**YAGNI (You Aren't Gonna Need It).** Build what the task needs now. No options, hooks, abstractions or config "for later", and no product feature on speculation. SHADE's core may build a primitive ahead of the modules that will use it, but never without a user: it ships with its first user, written against the public SDK only (decision 0002 point 2).

**KISS (Keep It Simple).** Prefer the simplest solution that fully solves the problem. Readable beats clever.

**Not Invented Here (avoid it).** Before writing something, check in this order: existing code in the repo, the language's standard library, platform features (Web APIs, native HTML), installed dependencies. Write new code only when none of these fit.

**Small batches.** One concern per change. Don't refactor unrelated code in the same change; mention it in the summary instead.

**No live data before 0.1.0.** Until 0.1.0 is released there are no instances to protect, so a schema change is a plain generated migration, an old name is renamed in place (no alias, no kept stored name, no conversion of rows, no test on data), and the migration history is squashed again just before 0.1.0. From 0.1.0 on, the full rules apply.

## Structure

**DRY (Don't Repeat Yourself), with the Rule of Three.** Don't duplicate knowledge that already exists in the repo. But don't extract a shared abstraction until the same thing appears a third time; two similar pieces of code are cheaper than the wrong abstraction.

**Single Responsibility.** A function, module or component does one thing. If describing it needs "and", consider splitting it.

**Separation of Concerns.** Keep data access, business logic and presentation in their own layers, following the boundaries this repo already has.

**Composition over Inheritance.** Prefer small functions and composables over class hierarchies and base classes.

**Tests in a mirrored tree.** Tests live outside the code that runs, in a `test/` folder at each package's root that mirrors the source path: in SHADE `src/x/y.ts` is tested by `test/x/y.test.ts`, in a module `server/cart.ts` by `test/server/cart.test.ts`, and in the site `src/lib/sitemap.ts` by `test/src/lib/sitemap.test.ts`. A test goes where the file it would fail for is; one that fits no single file goes in a named folder of `test/` (`sweep/`, `flows/`, `contract/`, `migrations/`, `checks/`), not a made-up mirror. Helpers and fixtures only tests use go in `test/testing/`, and the name is `fixtures`. What a package exports for others, such as a testing entry, stays in its source. Browser tests stay in `e2e/`.

## Safety

**Validate at the boundaries.** Treat everything from outside (requests, forms, files, env vars, third-party APIs, modules) as untrusted. Validate and type it where it enters; trust it inside.

**Fail Fast.** Detect invalid state early and fail loudly with a clear error. Never swallow errors silently or return fake defaults to hide them.

**Least Privilege.** Code, users and modules get only the permissions they need. Never widen access to make something work.

**Defense in Depth.** Security checks are not skipped because another layer "probably" handles it. Keep authorization, escaping, parameterized queries and rate limits where they apply.

**Type safety.** No `any`, no unchecked casts, no disabling the type checker or linter to make an error go away.

**Accessibility** is a requirement, not a nice-to-have.

## Performance

**Avoid premature optimization.** Make it work, make it right, then make it fast, and only optimize with a measured reason. Do not introduce obviously slow patterns either (N+1 queries, unbounded loops over user data, missing pagination).

## Dependencies

**Dependency hygiene.** No new dependency without asking first. Name the package, why it's needed, its licence and maintenance status, and what the alternative without it would be.

## Working with an AI agent

These hold for anyone making a change here, and for any AI agent doing it for them.

**Ask when it is unclear.** If the task or what "done" means is unclear, ask one to three targeted questions before writing code.

**Plan across modules.** Work that spans several modules starts with a short plan, agreed before the code.

**Three strikes.** After three failed attempts at the same thing, stop and report what was tried instead of trying harder.

**Every loop ends.** An autonomous loop has an exit condition: the checks pass, a maximum number of iterations, or a maximum diff size.

## Done

**Definition of Done.** A change is done when:

- New logic with a branch, loop, parser, money, dates or permissions has at least one focused test (prefer extending an existing test file)
- The project's checks pass (typecheck, lint, tests). If a check can't be run, say which and why
- Docs are updated if behaviour or public API changed

**Boy Scout Rule, scoped.** Leave the code you touched slightly cleaner than you found it, but only within the files and lines the change already touches.

End every change with a short summary: what changed, what was reused instead of written, and anything skipped, deferred or unverified that the reviewer should know about. Deferred work goes in this summary or an issue, not as comments in the code.
