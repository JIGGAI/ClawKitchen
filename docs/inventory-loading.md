# Shared inventory loading

## Why Agents, Recipes and Chat appeared broken together

The manifest has a 10-second operational-metadata age. Previously the reader
rejected every older snapshot outright. Both Agents and Recipes server pages
then started uncached agent and recipe CLI discovery on every request. Their
"if stale, regenerate" branches were unreachable: stale snapshots were already
null. Chat previously rendered null as an empty roster; #441 added its error and
authoritative-fallback handling, but did not remove the shared loading cost.

A sequential read-only reproduction returned Agents/Recipes in roughly 20 seconds
on both cold and repeated requests. One supported manifest regeneration reduced
all three pages to 11–36ms, but after 12 seconds Agents/Recipes again took
20–23 seconds and the installed pre-#441 Chat warning returned. HTTP responses
were no-store. Browser navigation was policy-blocked, so these are HTTP/server-
render observations, not a claimed interactive-browser test.

A single isolated CLI CPU profile localized much of the ~20-second recipe list
startup to plugin generation source verification/hashing/copying and guarded
filesystem traversal (including lstat/realpath). This is not an excuse to bypass
plugin provenance, filesystem guards, process ownership, or command deadlines.

## Repair

All three pages, their inventory APIs and the shell manifest endpoint share
`readInventoryManifest()`. It distinguishes time-stale metadata from invalid
inventory, using the existing manifest and supported Recipes generator:

- The original reader remains strict by default. Its opt-in time-stale path still
  rejects invalid/future timestamps and manifests older than the config mtime.
- The inventory wrapper checks current config, custom recipe directory/file
  mtimes, and Kitchen mutation invalidation on every read. Unreadable/changed
  sources are not served stale. A final config check covers mutation during scan.
- Existing agent/recipe cache invalidations also invalidate the shared manifest.
  Generated snapshots predating invalidation are rejected, including completion
  of an older in-flight regeneration.
- An unchanged inventory returns immediately after ten seconds. One request-driven
  background regeneration refreshes operational metadata; retry/refresh is bounded
  to once per minute after completion, with no new timer/service.
- Missing/changed snapshots await one coalesced supported regeneration and are
  revalidated before use. Failures remain unavailable rather than becoming cached
  empty data; existing authoritative fallbacks and Chat error handling remain.
- A global symbol shares refresh ownership across independently bundled SSR/API
  modules. The older subprocess cache is deliberately not used for inventory:
  its long-lived disk stale-while-revalidate entries lack these source guards.

This does not alter the plugin runtime lease or repair Gateway session-authority
failures. A time-stale manifest can carry older operational counts/display metadata
until refresh. Bundled recipes are treated as installed package assets; Kitchen
recipe edits invalidate the manifest, and package/runtime replacement must retain
the normal restart/reload lifecycle. Custom recipe edits/deletions are checked on
disk as well as through explicit invalidation.

## Tests

- Existing strict manifest, mutation safety, chat failure, and lifecycle tests stay.
- New tests exercise all three server pages and APIs at 10,001ms, 35s and 65s,
  pending single-flight refresh, cold concurrency, config/recipe/directory changes,
  mutation during generation, post-deletion snapshots, failures and backoff.
- After `npm run build`, run `NODE_ENV=production node scripts/smoke-inventory-pages.mjs`.
  It starts only an ephemeral loopback Next server with disposable HOME/config/
  recipe fixtures and a fake runtime command boundary. It performs real sequential
  HTTP requests cold/warm and after 11/22 seconds, checks preserved inventory and
  no repeated CLI fallbacks, then removes its own fixtures. It never runs a Gateway,
  invokes the real CLI, or reads production credentials. This is not a browser test.

## Deployment boundary

A merged PR does not replace an installed package. Verify npm publication and
installed versions separately. Do not claim the running application is repaired
until an authorized release/install and post-install checks beyond the freshness
window succeed. A one-shot `openclaw recipes kitchen-manifest` refresh is only
a temporary workaround for the old installed reader.
