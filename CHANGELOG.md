# Changelog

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
