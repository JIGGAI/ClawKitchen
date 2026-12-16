# Changelog

## 0.6.11 — 2026-12-16

- Keep Chat agent discovery available after manifest expiry; show an explicit
  unavailable/retry state instead of a misleading empty roster (#441).
- Remove repeated inventory loading delays across Agents, Recipes and Chat with
  source-validated stale inventory and coalesced refresh (#442). Config, roster,
  custom recipe changes and mutation invalidation still prevent stale deletions.
- Include scaffolded-instance removal fixes from #440 (pair with Recipes 0.5.7);
  preserve main-agent, bundled-recipe, timeout and process-ownership safeguards.
- The attempted 0.6.10 publication failed npm OIDC authentication. Its build at
  49cc721 contained #440/#441 but NOT #442. Registry checks on 2026-12-16 found
  neither 0.6.10 nor 0.6.11 published (latest: 0.6.9); this is not propagation.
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
