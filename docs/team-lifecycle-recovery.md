# Team lifecycle failures and recovery

## Release pairing

Kitchen 0.6.9 uses the request-scoped --cron-installation option introduced in
Recipes 0.5.6. Upgrade Recipes first or install both reviewed artifacts together.
An older CLI rejects the flag; Kitchen must report the error, not claim success
or write provenance. Omitted choices continue to use the Recipes configuration.
No existing teams are automatically re-scaffolded or converted to another recipe.
Lifecycle execution on Windows currently fails closed: a shell-free launcher is
required before accepting request arguments there. Linux/macOS use execFile
without a shell; this release does not add a Windows shell interpolation path.

## Scaffolded instance removal (Kitchen 0.6.10 / Recipes 0.5.7)

Only the special `main` team is protected by ID (including case and surrounding
whitespace variants). An ordinary scaffolded `development-team` can be removed.
Team IDs are independent of recipe IDs: a team named `development-team` may have
`customer-support-team` in team.json. A team ID matching a bundled recipe does
not make its workspace a bundled asset. Removal does not delete bundled recipes;
the separate recipe deletion API continues to reject bundled assets.

Upgrade Recipes to 0.5.7 as well: an older CLI still refuses development-team.
Keep the UI confirmation, inspect a fresh removal plan and cron ownership, and
follow recovery below. Slug/containment/symlink checks, fail-closed provenance,
request cancellation and ambiguous-job opt-in are unchanged.

## Why the changes are needed

Create Team previously set and restored the global Recipes cronInstallation
configuration around provisioning. This introduced plugin reloads and raced
concurrent requests. It also ignored the command wrapper's resolved ok:false,
then wrote success provenance. The UI could declare readiness from a recipe and
metadata alone, despite missing agents, and ignored readiness timeout.

Lifecycle commands now use the existing local CLI execution path instead of
holding a plugin runtime command invocation across config writes and gateway
cron calls. This removes that runtime-lease dependency; it does not override host
reload policy or guarantee unrelated retained work can drain. The existing
120-second process deadline is unchanged. A timeout is failure, not permission
to replay a destructive or partially completed operation.

API responses preserve command diagnostics, fail on command or structured
failure, and invalidate discovery caches even after partial failure. Manifests
older than the config or the freshness window are not authoritative. Bracketed
plugin diagnostic lines no longer mask the JSON agent inventory. Readiness
requires every exact agent ID returned by provisioning as well as recipe/metadata,
with an abort deadline shared by both create screens. The create UI no
longer restarts the entire gateway based on a generic CLI stderr hint.

The incident journal showed four agents written before forced plugin retirement,
followed by a global cronInstallation change and a 60-second plugin drain failure.
That supports reload contention but is not an end-to-end proof that every hang
has this cause. Tests use mocks/temp fixtures, never the operator's live team.

## Recovery after a failure (operator coordinated)

1. Stop repeated Create/Remove clicks. Preserve config, workspace, recipe,
   provenance, and cron mapping before any further mutation. An API failure does
   not imply rollback; a success provenance timestamp from an older Kitchen is
   not proof all cron jobs were reconciled.
2. Inspect the actual agent inventory, workspace roles, team.json source recipe,
   generated recipe and mapped cron jobs. A team ID is independent of recipe ID;
   do not infer the chosen recipe from the team name.
3. Coordinate retained-work drain/reload using supported OpenClaw controls after
   the owning work has ended. Do not wait for a reload from the same retained
   turn. Installing this release does not itself end unrelated retained work.
4. Refresh Kitchen and verify discovery again before attempting provisioning.
   Existing workspaces reject blind Create retries. Do not enable overwrite just
   to bypass that protection. Any explicit resume must retain the same source
   recipe and preserve user-authored role/work files.
5. For removal, inspect a fresh Recipes removal plan and exact cron ownership
   before approving another removal. The paired Recipes fix retains workspace
   recovery metadata when cron deletion or config persistence fails and reports
   failure rather than silently leaving active schedules behind. Some jobs may
   already have been removed; this is not a transactional rollback.
6. Converting a support-derived team into a development team is a separate,
   explicitly reviewed migration/recreation decision, not an upgrade side effect.

No deployment, publication, gateway restart or live-team recovery is performed
by the source changes or their regression tests.
