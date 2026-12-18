# Dashboard manifest handling

## Diagnosed in 0.6.11

An authenticated dashboard returned Teams 0, Agents 0 and “Kitchen manifest is missing” despite successful supported regeneration. The file contained 12 agents, 3 manifest team entries (including the personal workspace `main`), and 17 recipes. APIs still returned 12 agents and 2 actual teams.

The installed server source maps confirmed that dashboard overview used the strict `readManifest()`, then the page derived its roster only from the nullable manifest. Resolving team IDs for workflow reads did not populate the displayed roster. The warning claimed a fallback that did not exist.

The reader uses `path.join(os.homedir(), ".openclaw", "kitchen-manifest.json")`; its config guard reads `openclaw.json` in the same directory. It does not consult an alternate state-directory environment variable. In this incident the expected file existed and parsed as version 1, its timestamp was valid and in the past, and the configuration mtime preceded generation. The manifest generated at 2026-12-18T20:00:15.461Z was therefore rejected for age, not for a missing file or config mutation. The 10-second boundary explains why regeneration alone did not fix subsequent page loads.

Strict reader rejection conditions:
- Missing/unreadable/unparseable file, unsupported version, absent/invalid/future timestamp.
- Age greater than 10,000 ms unless explicitly allowing time-stale metadata.
- Config stat failure or config mtime later than generation.

The reader returns null for all of these; null does not establish that a file is missing or that inventory is empty.

## Dashboard contract

Reuse `readInventoryManifest()`, as Agents and Chat already do. This accepts time-stale inventory only after source checks, coalesces supported regeneration, and preserves config/recipe/mutation invalidation. Do not relax the strict reader globally or use the old subprocess roster cache after invalidation.

If shared inventory is unavailable or unusable, discover agents with uncached `openclaw agents list --json` and teams with the existing local workspace scan. Dashboard opts into strict scan errors so filesystem failure is not an empty success. Activity reads use the resulting team IDs.

- Exclude personal `main` from team cards/counts; retain it in agent inventory.
- Match team workspace roots both with and without a trailing slash.
- Keep fallback ticket counts unknown rather than inventing zeros; expected-role metadata is unavailable.
- Keep unavailable inventory distinct from successfully discovered empty inventory. Provide a native GET retry preserving the selected team; do not suggest installing teams after discovery failure.
- Manifest warnings say unavailable, not missing. Time-stale operational metadata retains its existing age warning.

## Verification

`NODE_ENV=test npm run test:run` (the host may otherwise inherit NODE_ENV=production, which disables React.act), `npx tsc --noEmit`, targeted ESLint, and `npm run build` including postbuild.

Dashboard SSR regressions cover fresh, 10,000 ms, 10,001 ms and 65,000 ms snapshots; missing/corrupt/version/time/shape rejection; config invalidation after deletion; command/parse/filesystem failures; unknown ticket counts; and successful empty discovery. The boundary test fails with the original dashboard loader/page and passes with the fix.

No agent/team recreation, installation, restart, merge, or deployment is part of this repair. Activation requires separate authorization.
