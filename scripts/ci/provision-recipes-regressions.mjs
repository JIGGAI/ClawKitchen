import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECIPES_SHA, provisionRecipes, requireCommit, requireExternalDirectory, isolatedGitEnvironment } from './provision-recipes.mjs';
const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const sha = 'a'.repeat(40); // Inert fixture identity, never fetched.
function fixture(fn) {
  const root = mkdtempSync(path.join(tmpdir(), 'kitchen-provision-contract.'));
  const workspace = path.join(root, 'kitchen'), runnerTemp = path.join(root, 'temp'), githubEnv = path.join(root, 'env');
  mkdirSync(workspace); mkdirSync(runnerTemp);
  try { fn({ root, workspace, runnerTemp, githubEnv, sha }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}
function fakeGit(calls, actual = sha, files = true) {
  return (args, env) => {
    calls.push({ args, env });
    if (args[2] === 'checkout' && files) {
      for (const name of ['src/lib/ticket-service.ts', 'recipes/default/development-team.md']) {
        const file = path.join(args[1], name); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, 'fixture only');
      }
    }
    return args[2] === 'rev-parse' ? actual + '\n' : '';
  };
}
test('exact identity contract accepts matching SHA and refuses mismatch/non-SHA', () => {
  assert.doesNotThrow(() => requireCommit(sha + '\n', sha));
  assert.throws(() => requireCommit('b'.repeat(40), sha), /Exact approved/);
  assert.throws(() => requireCommit('main', 'main'), /Exact approved/);
});
test('inactive pin is rejected before fixture creation or Git calls', () => fixture(options => {
  // Final activation substitutes a real pin; keep this negative case independent.
  const calls = [];
  assert.throws(() => provisionRecipes({ ...options, sha: 'PENDING' }, fakeGit(calls)), /Exact approved/);
  assert.equal(calls.length, 0); assert.deepEqual(readdirSync(options.runnerTemp), []);
  assert.equal(existsSync(options.githubEnv), false);
  assert.equal(typeof RECIPES_SHA, 'string');
}));
test('canonical directory contract distinguishes sibling and nested workspace locations', () => fixture(({ workspace, runnerTemp }) => {
  const nested = path.join(workspace, 'child'); mkdirSync(nested);
  assert.equal(requireExternalDirectory(runnerTemp + '/.', workspace + '/child/..'), runnerTemp);
  assert.throws(() => requireExternalDirectory(workspace + '/.', workspace), /outside/);
  assert.throws(() => requireExternalDirectory(nested, workspace), /outside/);
}));
test('a contained source is refused before Git or environment export', () => fixture(options => {
  const calls = [];
  assert.throws(() => provisionRecipes({ ...options, runnerTemp: options.workspace }, fakeGit(calls)), /outside/);
  assert.equal(calls.length, 0); assert.equal(existsSync(options.githubEnv), false);
}));
test('Git environment is a fixed allowlist with ambient config/auth disabled', () => {
  const env = isolatedGitEnvironment('/fixture/empty-home', '/fixture/empty-templates');
  assert.deepEqual(env, {
    PATH: '/usr/bin:/bin', HOME: '/fixture/empty-home', XDG_CONFIG_HOME: '/fixture/empty-home', LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', SSH_ASKPASS: '/bin/false', GIT_TEMPLATE_DIR: '/fixture/empty-templates',
  });
});
test('normal provisioning uses exact public fetch and exports only location metadata', () => fixture(options => {
  const calls = [], priorHome = process.env.HOME, priorMode = process.env.NODE_ENV;
  const result = provisionRecipes(options, fakeGit(calls));
  assert.deepEqual(calls.map(call => call.args.slice(2)), [
    ['init', '--quiet'], ['fetch', '--depth=1', 'https://github.com/JIGGAI/ClawRecipes.git', sha],
    ['checkout', '--quiet', '--detach', 'FETCH_HEAD'], ['rev-parse', 'HEAD'],
  ]);
  for (const call of calls) {
    assert.equal(call.args[1], result.source);
    assert.deepEqual(call.env, isolatedGitEnvironment(call.env.HOME, call.env.GIT_TEMPLATE_DIR));
    assert.deepEqual(readdirSync(call.env.HOME), ['empty-templates']);
    assert.deepEqual(readdirSync(call.env.GIT_TEMPLATE_DIR), []);
  }
  assert.equal(readFileSync(options.githubEnv, 'utf8'), 'CK_RECIPES_SOURCE=' + result.source + '\nCK_FIXTURE_HOME=' + result.home + '\n');
  const config = JSON.parse(readFileSync(path.join(result.home, '.openclaw/openclaw.json'), 'utf8'));
  assert.equal(config.agents.defaults.workspace, path.join(result.home, 'workspace'));
  assert.equal(process.env.HOME, priorHome); assert.equal(process.env.NODE_ENV, priorMode);
}));
test('wrong checkout identity refuses export', () => fixture(options => {
  assert.throws(() => provisionRecipes(options, fakeGit([], 'b'.repeat(40))), /Exact approved/);
  assert.equal(existsSync(options.githubEnv), false);
}));
test('missing runtime source refuses export', () => fixture(options => {
  assert.throws(() => provisionRecipes(options, fakeGit([], sha, false)), /source missing/);
  assert.equal(existsSync(options.githubEnv), false);
}));
test('Git failure propagates without fallback or successful export', () => fixture(options => {
  let attempts = 0;
  assert.throws(() => provisionRecipes(options, () => { attempts++; throw new Error('fixture Git unavailable'); }), /unavailable/);
  assert.equal(attempts, 1); assert.equal(existsSync(options.githubEnv), false);
}));
test('verification environment is step-scoped and release/publish preserve their own environment', () => {
  const read = name => readFileSync(path.join(repositoryRoot, name), 'utf8');
  const ci = read('.github/workflows/ci.yml');
  const isolated = ci.split(/\n {6}- /).filter(step => step.includes('HOME:'));
  assert.equal(isolated.length, 2);
  assert(isolated.some(step => step.includes('npm run coverage') && step.includes('NODE_ENV: test')));
  assert(isolated.some(step => step.includes('npm run build') && step.includes('NODE_ENV: production')));
  assert(ci.includes('contents: read')); assert(ci.includes('persist-credentials: false'));
  assert(ci.includes('git cat-file -e "$GITHUB_BASE_SHA^{commit}"'));
  assert(ci.includes('git cat-file -e "$GITHUB_SHA^{commit}"'));
  for (const file of ['release.yml', 'publish.yml']) {
    const text = read('.github/workflows/' + file);
    assert(!/HOME:|USERPROFILE:|OPENCLAW_STATE_DIR:|OPENCLAW_CONFIG_PATH:|NODE_ENV:/.test(text));
    assert(text.includes('node scripts/release-check.mjs'));
    assert(text.includes('persist-credentials: false'));
    assert(text.includes('python-version: "3.12"'));
  }
  assert(!read('scripts/release-check.mjs').includes("HUSKY: '0'"));
});
