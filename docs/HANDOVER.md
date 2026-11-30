# Handover — `sure-store` invariant spec

> From: sure-master hub · To: `sure-store` owner
> Project: `<sure-store checkout>`
> Brain: `sure-store` (`positronic_* --dir <sure-store checkout>`)
> Wave: 1 · Status: specified

## Mission

Write the watertight invariant spec for the engine-agnostic storage contract:
what a dialect fact means, how it is proven, how renderers must agree, and what
must happen when an engine or capability is unknown. The asset is measurement;
the spec must make that enforceable.

## Brain-first rule

Before reading files:

```js
tools.positronic_info({ dir: "<sure-store checkout>" })
tools.positronic_recall({ dir: "<sure-store checkout>", text: "storage contract dialect facts fixtures fail closed" })
tools.positronic_query({ dir: "<sure-store checkout>", objects: true })
```

If the brain is empty, say so and continue. Use only this project brain for the
work; the hub handover supplies cross-project context.

## Research inputs

- `README.md`, `AGENTS.md`, `spec/01-…` through `spec/06-…`,
  `contracts/engines.json`, `contracts/engines.schema.json`,
  `verification/fixtures/`, `verification/live/`, `impl/ts/`,
  `drivers/node-sqlite/`, `test/`, `components/`, `components/COVERAGE.md`.
- Consumers named in the README: sure-mail, sure-factor, memeng, pai-core,
  sun-portal. Record where each consumes the contract and what it assumes.
- Do not import a consumer's schema into this repo.

## Required invariants (minimum set)

Use IDs `SURE-STORE-*`:

1. Every dialect fact in `contracts/engines.json` has a reproducible probe or a
   recorded measurement; no fact is written from memory.
2. The contract JSON is the single source of truth; renderers derive from it and
   hard-code no dialect fact.
3. Unknown engine or undeclared capability fails closed with a stable error; no
   guessed SQL.
4. The language-neutral fixtures are the contract: a renderer is correct only if
   it satisfies them.
5. Renderer output is deterministic for identical inputs.
6. SQL rendering is injection-safe for identifiers/values; the boundary between
   renderer and caller is explicit.
7. The repo holds no consumer schema and no consumer-proprietary code.
8. License inbound/outbound is MIT only; AGPL/GPL consumers may consume but not
   contribute code without relicensing.
9. Contract/schema versioning and deprecation are explicit; a breaking fact
   change requires a version bump and fixture update.
10. The reusable `components/` catalog remains generic and MIT; product domains
    stay in product repos.
11. Live probes are reproducible (engine version, setup, raw output recorded).

## Deliverables

1. `docs/INVARIANTS.md` using the hub template.
2. `spec/invariants.yaml` with machine-readable entries.
3. `docs/HANDOVER.md` — this handover plus a short “what I did” note.
4. Hub report: invariants already enforced vs specified, evidence gaps, consumer
   assumptions that are not in the contract, open questions, exact files changed.

## Constraints

- Do not commit or push.
- Do not add a dialect fact without a probe; if the environment lacks an engine,
  record the gap as `OPEN-SURE-STORE-*`.
- Do not copy consumer schemas or proprietary code.
- Keep `sure-store` public-clean: no private denylist terms, IPs, or paths.
- `.positronic/` is ignored; do not delete it.

## Acceptance

- Every `hardened` invariant links to a real test/fixture/probe.
- The fail-closed rule has a negative test.
- The contract versioning rule is explicit.
- The hub can register the spec in `parts.yaml` without prose edits.

## What I did (owner-agent)

- Queried the project brain first. It is initialized but **empty** (0 episodes,
  no objects), so there was nothing to recall; the work therefore relies on the
  repository evidence and this handover.
- Read the contract, schema, all six numbered spec documents, the reference
  renderer, the fixtures and their format validator, the behavioural and Python
  runners, the driver, the tests, the live probes, the security gate, the CI
  workflows, and the `components/` catalog.
- Ran `npm run ci` locally: green. 99/99 render checks, 32 behavioural passes
  (31 local skips for uninstalled drivers/servers), 5/5 catalog replays, 24/24
  coverage rows, 16 Python passes, resolver self-check OK, and the security gate
  clean.
- Wrote `docs/INVARIANTS.md` with 18 invariants, 15 `OPEN-SURE-STORE-*` items,
  the error taxonomy, versioning/deprecation rules, bounds, failure modes,
  licensing, test plan and change log.
- Wrote `spec/invariants.yaml` with the same IDs and machine-readable
  `statement`/`type`/`enforcement`/`evidence`/`status`/`failure` fields.
- Did **not** add a dialect fact, change the contract, change a fixture, or commit
  anything. The only new files are the two deliverables and this handover.
- Honest status: the part is **specified**, not `hardened`. The largest gaps are
  provenance not being CI-bound, fail-open defaults in the renderer, and
  licensing/public-clean drift. These are recorded rather than papered over.
