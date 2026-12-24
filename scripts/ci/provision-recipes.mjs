import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Exact independently reviewed safe Recipes commit; never use a moving ref.
export const RECIPES_SHA = '1c5d0e6265d1a5d370d57521e60af54f7a967220';
const repository = 'https://github.com/JIGGAI/ClawRecipes.git';

export function requireCommit(actual, expected) {
  if (!/^[a-f0-9]{40}$/.test(expected) || actual.trim() !== expected) {
    throw new Error('Exact approved Recipes commit required');
  }
}
export function requireExternalDirectory(directory, workspace) {
  const canonical = realpathSync(directory);
  const relative = path.relative(realpathSync(workspace), canonical);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
    throw new Error('Recipes must be outside Kitchen discovery');
  }
  return canonical;
}
export function isolatedGitEnvironment(home, templates) {
  // A new environment: never inspect/copy inherited config, headers, credentials,
  // URL rewrites, askpass, command-line Git configuration or proxy settings.
  return {
    PATH: '/usr/bin:/bin', HOME: home, XDG_CONFIG_HOME: home, LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', SSH_ASKPASS: '/bin/false',
    GIT_TEMPLATE_DIR: templates,
  };
}
function runGit(args, env) {
  return execFileSync('/usr/bin/git', args, { env, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
}
export function provisionRecipes({ sha, runnerTemp, workspace, githubEnv }, git = runGit) {
  requireCommit(sha, sha); // Validate before creating fixtures or invoking Git.
  for (const value of [runnerTemp, workspace, githubEnv]) {
    if (!value || /[\r\n]/.test(value)) throw new Error('Valid runner paths required');
  }
  const source = requireExternalDirectory(mkdtempSync(path.join(realpathSync(runnerTemp), 'kitchen-recipes.')), workspace);
  const gitHome = mkdtempSync(path.join(realpathSync(runnerTemp), 'kitchen-git-home.'));
  const templates = path.join(gitHome, 'empty-templates'); mkdirSync(templates);
  const env = isolatedGitEnvironment(gitHome, templates);
  git(['-C', source, 'init', '--quiet'], env);
  git(['-C', source, 'fetch', '--depth=1', repository, sha], env);
  git(['-C', source, 'checkout', '--quiet', '--detach', 'FETCH_HEAD'], env);
  requireCommit(git(['-C', source, 'rev-parse', 'HEAD'], env), sha);
  for (const file of ['src/lib/ticket-service.ts', 'recipes/default/development-team.md']) {
    if (!existsSync(path.join(source, file))) throw new Error('Recipes fixture source missing');
  }
  const home = mkdtempSync(path.join(realpathSync(runnerTemp), 'kitchen-home.'));
  mkdirSync(path.join(home, '.openclaw'));
  writeFileSync(path.join(home, '.openclaw/openclaw.json'), JSON.stringify({ agents: { defaults: { workspace: path.join(home, 'workspace') }, list: [{ id: 'main' }] } }));
  // Location metadata only. Verification steps opt into isolated HOME/config;
  // release-check owns its environment and publishing retains its own auth/home.
  appendFileSync(githubEnv, 'CK_RECIPES_SOURCE=' + source + '\nCK_FIXTURE_HOME=' + home + '\n');
  return { source, home };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  provisionRecipes({ sha: RECIPES_SHA, runnerTemp: process.env.RUNNER_TEMP, workspace: process.env.GITHUB_WORKSPACE, githubEnv: process.env.GITHUB_ENV });
  console.log('Recipes fixture commit: ' + RECIPES_SHA);
}
