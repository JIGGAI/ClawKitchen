# Changelog

## 0.6.14 — 2026-12-28

- Restore existing ticket read, assignment, comment and move behavior by reverting the shared-helper lifecycle integration and associated editor ownership changes (#452).
- Remove the added dependency on the new Recipes ticket-helper service while retaining earlier dashboard, inventory, workflow-editor and Cron-view fixes.
- Synchronize package, lockfile and plugin versions for a new public release; previously published 0.6.13 is not overwritten.
- No team-data migration or OpenClaw core changes are included.

## 0.6.13 — 2026-12-24

- Include the merged guarded ticket lifecycle integration: separate assignment
  from activation, preserve revision-aware editing and authoritative board reads,
  and validate shared-service receipts.
- Include reviewed isolated CI provisioning and phase-scoped release verification;
  retain the exact compatible Recipes fixture pin.
- Synchronize package, lockfile and plugin versions to 0.6.13. Release preparation
  only; publication and live installation require separate approval.

## 0.6.12 — 2026-12-18

- Fix dashboard false-empty teams and agents after manifest expiry; reuse shared
  inventory discovery, add authoritative fallback and retryable unavailable states
  without inventing ticket counts (#447).
- Expose workflow node removal beside the selected node, preserving unrelated
  graph data and save/run guards (#444).
- Reconcile team Cron tabs with fresh scheduler inventory and explicit
  refresh/retry states (#445).
- Recognize Google Business accounts in the account picker (#446).
- Synchronize package, lock and plugin versions to 0.6.12. Recipes is unchanged.

## 0.6.11 — 2026-12-16

- Keep Chat agent discovery available after manifest expiry; show an explicit
  unavailable/retry state instead of a misleading empty roster (#441).
- Remove repeated inventory loading delays across Agents, Recipes and Chat with
  source-validated stale inventory and coalesced refresh (#442). Config, roster,
  custom recipe changes and mutation invalidation still prevent stale deletions.
- Include scaffolded-instance removal fixes from #440 (pair with Recipes 0.5.7);
  preserve main-agent, bundled-recipe, timeout and process-ownership safeguards.
- The attempted 0.6.10 publication failed npm OIDC authentication. Its build at
  49cc721 contained #440/#441 but NOT #442. At 01:17 UTC on 2026-12-16,
  registry latest was 0.6.10; its downloaded archive lacks the #442 shared-refresh
  marker present in the prepared 0.6.11 archive. Version 0.6.11 remained absent.
  The failed workflow alone does not explain the later registry publication.
- Synchronize package, lock and plugin versions to 0.6.11. Preparation only:
  publication, npm trust changes and live installation remain separate.

## 0.6.10 — 2026-12-16

- Allow removal of ordinary scaffolded `development-team` instances; keep `main`
  protected, including case and whitespace variants. Requires Recipes 0.5.7.
- Stop confusing scaffolded team IDs with bundled recipe IDs during removal.
  Bundled recipe deletion remains forbidden by the separate recipe API.
- Preserve strict slug validation, request cancellation, cache invalidation and
  partial-failure recovery; extend regression coverage for these boundaries.
- Prepare synchronized package, lock and plugin metadata; release workflows are
  unchanged. This is release preparation, not publication or live installation.

Earlier release evidence is recorded in RELEASE-PREPARATION.md.
