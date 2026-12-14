import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const dest = 'public/studio/vendor';
const temp = mkdtempSync(join(tmpdir(), 'loveverse-'));
function checkout(repo, sha, local) {
  const cwd = local || join(temp, repo.split('/')[1]);
  const git = (...args) => execFileSync('git', args, { cwd }).toString().trim();
  if (!local) {
    mkdirSync(cwd);
    git('init', '-q');
    git('fetch', '--depth=1', 'https://github.com/' + repo + '.git', sha);
    git('checkout', '-q', '--detach', 'FETCH_HEAD');
  }
  if (git('rev-parse', 'HEAD') !== sha || git('status', '--porcelain', '--untracked-files=no')) {
    throw Error('Expected a clean checkout of ' + repo + ' at ' + sha);
  }
  return cwd;
}
function copy(source, target) {
  const path = join(dest, target);
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(source, path);
}
try {
  const studio = checkout(
    'yoslo59/TRELLIS-Studio',
    '50d091ebeceb7a6e5cf81f0be294078ec324f514',
    process.env.TRELLIS_DIR
  );
  const forge = checkout(
    'pengx17/live2d-forge',
    '14aa5fa2875ae8f3b5abe951f196005f5bb785a5',
    process.env.FORGE_DIR
  );
  copy(join(studio, 'LICENSE'), 'TRELLIS-LICENSE.txt');
  copy(join(forge, 'LICENSE'), 'Forge-LICENSE.txt');
  // Keep the floor and lighting rig. The editor UI depends on the desktop card menu.
  const source = readFileSync(join(studio, 'web/viewer-lighting.js'), 'utf8');
  const rig = source
    .split('export function createViewerLighting(')[0]
    .replace(/^import \{icon\}.*$/m, '');
  writeFileSync(join(dest, 'lighting.js'), rig);
  const modules = execFileSync('git', ['ls-files', 'stage/k2d/*.js'], { cwd: forge })
    .toString()
    .trim()
    .split('\n');
  for (const path of modules) copy(join(forge, path), path.slice(6));
  for (const file of [
    'LICENSE',
    'build/three.module.js',
    'build/three.core.js',
    'examples/jsm/controls/OrbitControls.js',
    'examples/jsm/loaders/GLTFLoader.js',
    'examples/jsm/utils/BufferGeometryUtils.js',
    'examples/jsm/utils/SkeletonUtils.js',
  ]) {
    copy('node_modules/three/' + file, 'three/' + file);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
