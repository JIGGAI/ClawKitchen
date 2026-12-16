# Reviewed npm release: 0.6.11

## Scope
Prepared only: no publish, tag, merge, dispatch, gateway restart or live config
changes. All changes require a reviewed PR. Registry checked 2026-12-16 01:17 UTC:
latest 0.6.10; explicit 0.6.11 lookup returned E404. Recheck before release;
this reserves nothing and does not establish future publication availability.

## Artifact gate
Use Node 24 and npm >=11.5.1. Run npm ci --include=dev, then
node scripts/release-check.mjs. This runs version checks, lint, tests,
a full production Next build (including postbuild), and real npm pack verification.
Prepack builds the plugin and syncs/checks the manifest.
Next MUST build before pack: prepack alone does not build the web application.
The verifier extracts the actual tgz, checks versions, entrypoints and assets,
and imports packed JS with temporary HOME/state/config paths. It prints SHA-256.
It reuses checkout dependencies: this is NOT a clean consumer install, gateway
registration, lifecycle integration or proof of OIDC authorization. The existing
live scaffold-smoke scripts are deliberately not run.

Release artifact workflow is review-only: no version bumps, tags, git writes,
GitHub releases or announcements. Publish is manual-only on main with an explicit
version confirmation; it builds, verifies, uploads and publishes the SAME archive
with scripts disabled. Canary publication is explicitly paused.

## External settings required (not changed here)
On npmjs.com, @jiggai/kitchen → Settings → Trusted publishing:
- Provider: GitHub Actions
- Organization/user: **JIGGAI**
- Repository: **ClawKitchen** (exact spelling)
- Workflow filename: **publish.yml** (not a path or release.yml)
- Environment: this workflow declares **none**. Verify the existing npm connection
  matches that identity; do not add an environment or replace a connection blindly.
- Allowed actions: enable **npm publish**. Stage-only does not authorize this
  workflow. Dist-tag management permission is not required.

Historical workflow inspection: Kitchen commit 50553d4 used publish.yml with OIDC and no environment; it explicitly removed setup-node registry-url to avoid token-placeholder interference.
The newly proposed mandatory environment npm has been removed; no account-side
settings were changed. Git history proves configuration, not successful run or
current npm trust. Prior publication reportedly worked; the latest reported
version mismatch must be distinguished from authentication failures.

Before dispatch an owner must verify the exact existing npm publisher connection
(repository, workflow, optional environment and publish permission), and an
independent external release-approval guard. Protect main with required PR
review/CI and restrict who can dispatch publication. Manual dispatch and comments
in YAML are NOT independent approval enforcement. If policy requires a protected
GitHub environment, agree its name and reviewer protection first and coordinate
both workflow and npm trust changes in a separately reviewed change. Do not infer
that an environment named npm exists or is required. Prior read-only inspection
reported zero environments; current account settings and sufficient approval
enforcement remain unverified and are release blockers, not settings to invent.

Use GitHub-hosted runners (self-hosted is unsupported). Node 24 meets npm's
Node >=22.14 requirement; npm >=11.5.1 is checked. Publish gets only contents:read
and id-token:write; no PAT/NPM_TOKEN is needed. No token/JWT/config dumps or raw
credential responses are logged.

Current npm docs say newly created connections must publish successfully within
two days or expire. Connections cannot be edited: inspect and obtain owner
approval before replacing a mismatch; do not create days before an approved
release. After successful migration, separately approve restricting traditional
tokens and revoking obsolete credentials.

## Failure evidence
Run 47979828271 packed 0.6.8 then failed ENEEDAUTH. PR #437 adds diagnostics,
not proof of a trust match. Node 20 is replaced with the supported Node 24
baseline and a non-secret OIDC presence check. Exact external mismatch remains
unproven; local validation cannot prove authentication. The historical no-environment identity is preserved; the exact npm account-side
configuration remains unverified.

## Approval sequence
1. Review/merge PR and require green hosted CI; review runtime fixes separately.
2. Review dependency-audit findings; no automatic audit-fix churn is included.
3. Owner verifies existing npm trust and an independent external approval guard above.
4. Explicitly approve publication, then dispatch **Publish** (publish.yml) on **main** with input **version: 0.6.11**.
5. Verify registry version/dist-tag/provenance/integrity and clean consumer install.
   Tagging, announcements and production installation require separate approval.

Reference checked 2026-12-15: https://docs.npmjs.com/trusted-publishers/

## Earlier local preparation evidence (2026-12-15; superseded by final rerun)

npm ci completed. Final isolated gate: 102 test files / 687 tests passed;
lint had 0 errors (116 warnings), production Next build and actual archive/import
verification passed.
Dependency audit reported 29 vulnerabilities (1 low, 9 moderate, 15 high, 4 critical).

Both workflow YAML files and scripts were locally parsed/syntax-checked; all four
workflow YAML documents parse. Actual GitHub-hosted execution and npm OIDC
publication remain untested and unauthorized. This is earlier evidence, not the final dependency/security gate.

## Additional clean consumer smoke

The artifact gate now also runs `node scripts/verify-clean-consumer.mjs`. Both
packages passed this separate clean consumer check locally. It installs
the actual tgz into a fresh temporary production-only dependency tree, with a
separate HOME/config/state and no inherited credentials. Dependency lifecycle
scripts are disabled deliberately. It imports the packed plugin; Kitchen also
prepares and closes Next without opening an HTTP listener. This checks packed
server/static/config availability without checkout devDependencies. It does not
validate native addon execution, real gateway registration, or live lifecycle
recovery. No real teams/configuration are used.

## Version mismatch regression gate

`node --test scripts/release-version-regressions.mjs` checks reviewed-input, package,
lock top-level, lock root and plugin mismatches plus actual tarball package/plugin/
name mismatches. Validation runs before npm ci in Publish and before prepack in
the release/artifact verifier, so manifest synchronization cannot conceal stale
versions. RELEASE_VERSION is retained throughout the publish job; the exact tgz
is verified again immediately before publish with lifecycle scripts disabled.
No historical success or current npm authorization is inferred from these tests.

## Previous 0.6.9 security remediation gate

The full unmodified release-check.mjs passed after remediation: 103 test files / 749 tests, zero lint errors, version regression checks, build, actual archive verification and isolated production-only clean consumer smoke. No live lifecycle recovery or OIDC publication is established. See docs/dependency-security.md for time-specific audit evidence and development-only limitations.

## 0.6.10 scaffolded-instance removal gate (2026-12-16)

Based on main 93bd4a4. The hardcoded development-team refusal and the separate
builtin-recipe-name refusal are removed from the instance-removal route only.
Main remains protected. Bundled recipe deletion remains blocked; confirmation,
cancellation, error recovery and Recipes security checks are not bypassed.
Pair with Recipes 0.5.7, whose independent reserved-ID guard is also fixed.

Node 24.22.3 / npm 11.19.1: npm ci --include=dev and the unmodified isolated
release-check.mjs passed (103 files / 755 tests), including version regressions,
lint (0 errors; 119 existing warnings), production Next build/postbuild, actual
pack/import verification and clean production-only consumer smoke. A subsequent
full isolated coverage run including the additional bundled-team-asset refusal
test passed 103 files / 756 tests; lint and duplication checks passed again.
Tracked plugin bundle was regenerated and is byte-identical; package, both lock
versions and plugin manifest agree on 0.6.10. No live lifecycle tests were run.

The full install audit reports 22 existing advisories (1 low, 8 moderate, 10 high,
3 critical). An explicit production-only audit (`npm audit --omit=dev --include=prod`,
overriding this repository's include=dev setting) reports one moderate transitive
semver advisory, GHSA-rfgr-cjwv-66j6, under node-abi. Recipes' production-only audit
reports zero. No dependency churn is part of this patch; this current evidence
supersedes older zero-finding reports for release review. See
docs/dependency-security.md for the existing audit limitations. Release workflows,
npm account trust and external release approvals are unchanged.

## 0.6.11 inventory-loading release preparation (2026-12-16)

Based on merged main 17415b5, including #440, #441 and #442. PR #442 merged
at 01:10:36 UTC. PR #422 was independently verified: an unrelated workflows PR
merged on 2026-09-21; it is not reverted or modified by this preparation.

Publish run 49689333143 built 0.6.10 from 49cc721 (before #442), then failed
at npm OIDC exchange with HTTP 404 / ENEEDAUTH. A successful GitHub OIDC token
request does not prove matching npm trusted-publisher authorization. This is
not a registry propagation claim. Registry latest remained 0.6.9 at 01:12 UTC;
explicit 0.6.10 and 0.6.11 lookups were absent. No authentication or workflow
policy changes are included here. Owner must verify existing npm trust and
release approval settings above before publication.

After review/merge and green main CI, use Actions → Publish → Run workflow,
branch main, version 0.6.11 (no v prefix). The version input must match the
already committed package/lock/plugin versions; the workflow does not bump them.
The separate Release artifact (review only) workflow has no version input and
does not publish. Confirm the resulting Publish run succeeds, then independently
verify the explicit npm version, latest dist-tag, integrity and provenance.
Do not interpret a failed run as a release or install it into production.

Local 0.6.11 validation: unmodified isolated release-check passed on Node 24.22.3 /
npm 11.19.1: 105 test files / 782 tests, lint 0 errors (120 existing warnings),
version regressions, production Next build/postbuild, actual npm pack/import and
clean production-only consumer smoke. Separate typecheck and coverage passed
(105 files / 782 tests). An initial attempt was interrupted by the tool process
supervisor; the complete rerun above succeeded without code/test modifications.

Package, both lock versions and plugin manifest agree on 0.6.11. Regenerated
tracked plugin bundle is byte-identical (it contains no changed version literal).
The actual 0.6.11 tgz was extracted into a disposable directory and served with
the existing fixture-only loopback HTTP inventory smoke: cold Agents 430ms,
all three pages 5–14ms after 11/22 seconds, one refresh and zero CLI fallbacks.
This proves the shipped Next artifact includes #442, not merely source or the
plugin bundle. That HTTP smoke reused checkout dependencies; the independent
clean-consumer gate verified production-only installation and Next preparation.
Neither test exercised production state, native addon execution or a real Gateway.
Local archive SHA-256: 58a917d62b2bafccbccc45cd4dd3f5f712aaade52e612f17a73230b06bd4bf8b.
Hosted builds may have different bytes; review their own verified artifact hash.

Registry recheck at 01:17 UTC supersedes the 01:12 observation above: 0.6.10 is
now present and latest, while 0.6.11 remains absent. The downloaded 0.6.10 archive
has integrity sha512-g/Es91VbFXuo9nsV3bhTel7IFTdWYkScmqiobsTADVmcrYDXpqCSR7VfGIczc40Nfw7R7p2xex1jKiZgmZpE/A==
and lacks the clawkitchen.inventory-refresh.v1 marker in shipped Next chunks;
the prepared 0.6.11 archive contains that marker and passes the HTTP smoke.
The visible Publish workflow still reports failure; the publication path and
current npm trust are not inferred from this registry change.
