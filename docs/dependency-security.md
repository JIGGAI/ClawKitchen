# Dependency security — 2026-12-15

Live npm registry metadata and audit advisories checked on Linux arm64, Node 24.22.3 / npm 11.19.1. Results are time-specific, not a guarantee against unknown vulnerabilities.

Audit commands: `npm audit --include=dev` and `npm audit --include=prod --omit=dev`. Explicit include=prod matters: configured include=dev otherwise takes precedence over omit=dev.

## Remediation

- Next and matching eslint-config-next 16.1.6 → 16.5.2. Clears reported runtime advisories, including GHSA-2xp9-vwfh-vxw4 (AVIF RCE), GHSA-2464-fhr4-w9xw (SVG RCE), GHSA-673q-mjm6-r5xr (typed-array cache RCE).
- Next resolves sharp 0.35.6 through its upstream ^0.35.6 range; no override needed. Exceeds 0.35.5 fix for GHSA-wq5f-xc86-pv6w.
- yaml 2.8.2 → 2.9.1, exceeding 2.8.3 fix for GHSA-48c2-rrv3-qjmp.
- Targeted transitive refresh: baseline-browser-mapping 2.11.44 and source-map-js 1.3.0 clear remaining production findings.
- drizzle-kit moved to devDependencies (0.31.11). Source/plugin imports do not reference this migration CLI; runtime drizzle-orm remains in dependencies. Its development-server tooling is removed from production installations, not declared patched.

## Audit result

Production: **0 findings**, including zero critical/high. Full: **21 findings** (3 critical, 10 high, 7 moderate, 1 low), all development-only by the lockfile graph and separate production audit.

- Critical: @vitest/coverage-v8, vitest, cross-spawn.
- High: brace-expansion, browserslist, eslint-plugin-sonarjs, flatted, js-yaml, minimatch, picomatch, rollup, undici, vite.
- Moderate: @esbuild-kit/core-utils, @esbuild-kit/esm-loader, @humanfs/node, @vitest/mocker, ajv, drizzle-kit, esbuild.
- Low: @babel/core.

Critical Vitest/coverage findings concern exposed test UI servers (GHSA-5xrq-8626-4rwp); cross-spawn concerns Windows command/argument injection (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). These are **not fixed or blanket-waived**. Keep development/test servers private; do not run untrusted projects or pass attacker-controlled Windows shell arguments. Install production artifacts without dev dependencies. A separate development-tooling update remains necessary. No critical runtime risk is accepted.

## Isolated compatibility

Temporary tracked-source copy, fresh npm ci --include=dev --ignore-scripts, native better-sqlite3 rebuild, NODE_ENV=test. No live OpenClaw configuration changed.

- Vitest: 103 files / 713 tests passed.
- Plugin esbuild bundle: passed.
- The test-fixture TypeScript blocker was fixed in test-only commit `d4e3c70`; `tsc --noEmit` now passes, without a type-check bypass.
- Local combined-tree validation: 103 Vitest files / 749 tests passed (`NODE_ENV=test`); `tsc --noEmit` passed; release-version regressions passed 13/13. Focused SettingsClient/AppShell checks passed 3/3 using a temporary Vitest config to include the normally excluded component tests.
- Upgraded ESLint checks now pass with zero errors (118 non-blocking warnings). Derived validation/selection is computed during render, route-scoped editor/tree state resets through keys, and settings options keep stable component identity. Narrow, documented effect-rule exceptions retain existing network request/loading semantics and URL hydration ordering; no global rule downgrade was added.
- The complete production release gate is **pending** rerun on the final combined commits. Unit tests, lint, and TypeScript checks alone do not establish a successful release build.
- Packed-artifact/consumer checks remain separate release gates.
