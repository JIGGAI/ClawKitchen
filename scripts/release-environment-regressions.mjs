import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { releaseEnvironments, releaseGates } from './release-environment.mjs';

test('test and production phases share one isolated home/config and keep the exact backend', () => {
  const input = { PATH: '/usr/bin:/bin', HOME: '/fixture/original', NODE_ENV: 'development', CK_RECIPES_SOURCE: '/fixture/reviewed-backend', RELEASE_VERSION: '0.6.12' };
  const before = { ...input };
  const env = releaseEnvironments(input, '/fixture/isolated');
  for (const phase of ['test', 'production']) {
    assert.equal(env[phase].NODE_ENV, phase);
    assert.equal(env[phase].HOME, '/fixture/isolated');
    assert.equal(env[phase].USERPROFILE, '/fixture/isolated');
    assert.equal(env[phase].OPENCLAW_STATE_DIR, '/fixture/isolated/.openclaw');
    assert.equal(env[phase].OPENCLAW_CONFIG_PATH, '/fixture/isolated/.openclaw/openclaw.json');
    assert.equal(env[phase].CK_RECIPES_SOURCE, input.CK_RECIPES_SOURCE);
    assert.equal(env[phase].RELEASE_VERSION, input.RELEASE_VERSION);
    assert.equal(env[phase].NEXT_TELEMETRY_DISABLED, '1');
    assert.equal(Object.hasOwn(env[phase], 'HUSKY'), false);
  }
  assert.deepEqual(input, before);
});
test('both phases drop inherited provider overrides and secret-bearing variables', () => {
  const names = ['OPENCLAW_OTHER', 'CLAWDBOT_STATE', 'MOLTBOT_STATE', 'ACTIONS_ID_TOKEN_REQUEST_URL', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN', 'DEMO_TOKEN', 'DEMO_SECRET', 'DEMO_PASSWORD', 'DEMO_API_KEY'];
  const input = Object.fromEntries(names.map(name => [name, 'inert-fixture-marker']));
  input.OPENCLAW_CONFIG_PATH = '/fixture/not-selected';
  const env = releaseEnvironments(input, '/fixture/isolated');
  for (const phase of ['test', 'production']) for (const name of names) assert.equal(Object.hasOwn(env[phase], name), false);
  assert.equal(env.test.OPENCLAW_CONFIG_PATH, env.production.OPENCLAW_CONFIG_PATH);
  assert.equal(input.OPENCLAW_CONFIG_PATH, '/fixture/not-selected');
});
test('phase maps are independent values, not shared mutable test mode', () => {
  const env = releaseEnvironments({}, '/fixture/isolated');
  env.test.NODE_ENV = 'changed-in-fixture';
  assert.equal(env.production.NODE_ENV, 'production');
});
test('all Kitchen gates retain ordering with production build and package verification', () => {
  assert.deepEqual(releaseGates(true), [
    { script: 'check:plugin-version', phase: 'test' },
    { script: 'lint', phase: 'test' },
    { script: 'test:run', phase: 'test' },
    { script: 'build', phase: 'production' },
    { script: 'verify:runtime-package', phase: 'production' },
  ]);
  assert.deepEqual(releaseGates(false).slice(2, 4), [
    { script: 'test', phase: 'test' },
    { script: 'check:bundled-team-recipes', phase: 'test' },
  ]);
});
test('runner wires regression/test and consumer phases without repository hook suppression', () => {
  const source = readFileSync(new URL('./release-check.mjs', import.meta.url), 'utf8');
  assert(source.includes('env: environments.test'));
  assert(source.includes('env: environments[phase]'));
  assert(source.includes("['scripts/verify-clean-consumer.mjs'], { env: environments.production"));
  assert(!source.includes("HUSKY: '0'"));
  const consumer = readFileSync(new URL('./verify-clean-consumer.mjs', import.meta.url), 'utf8');
  assert(consumer.includes("NODE_ENV: 'production'"));
});
