import path from 'node:path';

export function releaseEnvironments(inherited, home) {
  const shared = { ...inherited, HOME: home, USERPROFILE: home, NEXT_TELEMETRY_DISABLED: '1' };
  for (const key of Object.keys(shared)) {
    if (/^(OPENCLAW_|CLAWDBOT_|MOLTBOT_|ACTIONS_ID_TOKEN_)/.test(key) || /(?:TOKEN|SECRET|PASSWORD|API_KEY)$/.test(key)) delete shared[key];
  }
  shared.OPENCLAW_STATE_DIR = path.join(home, '.openclaw');
  shared.OPENCLAW_CONFIG_PATH = path.join(shared.OPENCLAW_STATE_DIR, 'openclaw.json');
  return { test: { ...shared, NODE_ENV: 'test' }, production: { ...shared, NODE_ENV: 'production' } };
}
export function releaseGates(kitchen) {
  return [
    { script: 'check:plugin-version', phase: 'test' },
    { script: 'lint', phase: 'test' },
    { script: kitchen ? 'test:run' : 'test', phase: 'test' },
    { script: kitchen ? 'build' : 'check:bundled-team-recipes', phase: kitchen ? 'production' : 'test' },
    { script: 'verify:runtime-package', phase: 'production' },
  ];
}
