# Team Cron inventory contract

## Reproduced failure (2026-12-16)

On Kitchen 0.6.11 with OpenClaw 2026.10.9, the authenticated owner CLI returned
8 jobs (7 enabled, 1 disabled), including all 5 installed VRM development-team
jobs. The scheduler was enabled. The team provenance file contained all five
exact IDs, not orphaned. There was no missing team association to repair.

The ordinary team endpoint returned HTTP 200, ok=true, jobs=[], with a persisted
cachedAt of 2026-12-16T00:21:59.730Z and those same five installedIds. The global
endpoint returned all eight jobs and correctly enriched the five team jobs.
The team page returned HTTP 200. Its lazy Cron loader requests exactly
/api/cron/jobs?teamId=vrm-development-team.

The team endpoint trusted an on-disk snapshot indefinitely. It never checked its
age or consulted the scheduler on a cache hit. A refresh also used the generic
30-minute stale-while-revalidate subprocess cache and could preserve an existing
empty snapshot when provenance had IDs but the list yielded no matches. The
historical cause of the first empty snapshot is not established; its indefinite
replay is proven. Neither owner.agentId nor an agent-name prefix caused this
incident: team selection uses exact installedCronId provenance.

## Correctness boundary

Both global and team list requests now read the existing owner-facing
openclaw cron list --all --json path. Concurrent requests share the invocation,
but a completed snapshot is not replayed on later reads. This deliberately trades
a fresh CLI read per load for correctness when jobs change outside Kitchen.
No new RPC, tool fallback, access scope, or job mutation is introduced.

Current OpenClaw CLI documentation (docs/cli/cron.md, Common admin commands)
specifies that list collects every bounded matching Gateway page. Kitchen accepts
the combined output and rejects explicit partial-page metadata or invalid rows,
rather than inventing unsupported list --offset flags or silently showing empty.
Legacy complete {jobs: [...]} output remains accepted. --all preserves disabled
job visibility.

Team selection remains the intersection of live inventory IDs and non-orphaned
team-installed provenance IDs. Agent names, roles, owner fields, and payload
kinds do not widen that boundary. Shared-agent and command jobs are included only
when installed for that team. Missing provenance means no installed jobs;
unreadable/malformed provenance is unavailable, not an empty success.

Materialized files remain diagnostic snapshots, not authoritative inventory.
Failed reads preserve those files but return an explicit API failure. The Cron
tab shows an unavailable message with Retry, not No jobs; successful empty reads
still show the normal empty state. Refresh also allows an already-open tab to
observe externally changed jobs. Stale displayed actions are disabled on errors.

## Verification boundaries

Regression fixtures cover the exact five VRM IDs and old empty snapshot, unrelated
teams, prefix collisions, owner-only/shared-agent/command jobs, disabled jobs,
orphaned provenance, malformed/incomplete responses, >200 combined rows,
concurrency, deletion/reappearance, and UI error/empty/retry rendering.

Live diagnosis used supported authenticated HTTP and CLI reads only. Browser
navigation was policy-blocked, so no interactive-browser verification is claimed.
The fix is source/test verified until a separately authorized release/deployment;
no live plugin, job, team, configuration, or ticket was patched for this change.
