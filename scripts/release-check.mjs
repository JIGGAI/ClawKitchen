import { checkReleaseVersion } from './check-release-version.mjs';
import { releaseEnvironments, releaseGates } from './release-environment.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
checkReleaseVersion();
const temp = mkdtempSync(path.join(tmpdir(), 'release-check-'));
try {
  const environments = releaseEnvironments(process.env, temp);
  mkdirSync(environments.test.OPENCLAW_STATE_DIR);
  writeFileSync(environments.test.OPENCLAW_CONFIG_PATH, JSON.stringify({ agents: { defaults: { workspace: path.join(temp, 'workspace') }, list: [{ id: 'main' }] } }));
  const regression = spawnSync(process.execPath, ['--test', 'scripts/release-version-regressions.mjs', 'scripts/release-environment-regressions.mjs', 'scripts/ci/provision-recipes-regressions.mjs'], { env: environments.test, stdio: 'inherit' });
  if (regression.status !== 0) throw new Error('Release regressions failed');
  const kitchen = JSON.parse(readFileSync('package.json')).name === '@jiggai/kitchen';
  for (const { script, phase } of releaseGates(kitchen)) {
    // npm is the reviewed build tool supplied by setup-node / the local toolchain.
    // eslint-disable-next-line sonarjs/no-os-command-from-path
    const result = spawnSync('npm', ['run', script], { env: environments[phase], stdio: 'inherit' });
    if (result.status !== 0) throw new Error('Release gate failed: ' + script);
  }
  const consumer = spawnSync(process.execPath, ['scripts/verify-clean-consumer.mjs'], { env: environments.production, stdio: 'inherit' });
  if (consumer.status !== 0) throw new Error('Release gate failed: clean consumer smoke');
} finally { rmSync(temp, { recursive: true, force: true }); }
