// Production build for WAR OF KINGS.
// Bundles src/main.tsx with esbuild, then copies index.html and public/ into dist/.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findEsbuild } from './esbuild-path.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

export function esbuildArgs({ minify = true, sourcemap = false } = {}) {
  const args = [
    'src/main.tsx',
    '--bundle',
    '--format=esm',
    '--target=es2020',
    '--jsx=automatic',
    '--outdir=dist/assets',
    '--entry-names=app',
    '--asset-names=[name]-[hash]',
    '--loader:.woff2=file',
    '--loader:.woff=file',
    '--loader:.ttf=file',
    '--loader:.png=file',
    '--loader:.jpg=file',
    '--define:process.env.NODE_ENV="production"',
    '--log-level=warning',
    '--log-limit=30',
  ];
  if (minify) args.push('--minify');
  if (sourcemap) args.push('--sourcemap');
  return args;
}

// The Solo-mode bot runs in a Web Worker: a separate classic (IIFE) bundle loaded by URL.
export function workerArgs({ minify = true, sourcemap = false } = {}) {
  const args = [
    'src/engine/botWorker.ts',
    '--bundle',
    '--format=iife',
    '--target=es2020',
    '--outfile=dist/assets/engine.worker.js',
    '--define:process.env.NODE_ENV="production"',
    '--log-level=warning',
    '--log-limit=30',
  ];
  if (minify) args.push('--minify');
  if (sourcemap) args.push('--sourcemap');
  return args;
}

export function copyPublic() {
  const publicDir = path.join(root, 'public');
  const skip = new Set([
    '__harness.html',
    '__harness.js',
    '__harness.js.map',
    '__anim-harness.html',
    '__anim-harness.js',
    '__anim-harness.js.map',
  ]);
  if (!fs.existsSync(publicDir)) return;
  fs.cpSync(publicDir, dist, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return !skip.has(base);
    },
  });
}

export function runBuild(options = {}) {
  const esbuild = findEsbuild();
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  const started = Date.now();
  const result = spawnSync(esbuild, esbuildArgs(options), { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`esbuild failed with exit code ${result.status}`);
  }
  const workerResult = spawnSync(esbuild, workerArgs(options), { cwd: root, stdio: 'inherit' });
  if (workerResult.status !== 0) {
    throw new Error(`esbuild (engine worker) failed with exit code ${workerResult.status}`);
  }
  copyPublic();
  fs.copyFileSync(path.join(root, 'index.html'), path.join(dist, 'index.html'));
  // A tiny 204 response-free favicon avoids a 404 in the console.
  const favicon = path.join(dist, 'favicon.ico');
  if (!fs.existsSync(favicon)) fs.writeFileSync(favicon, Buffer.alloc(0));

  const outputs = fs.readdirSync(path.join(dist, 'assets')).map((name) => {
    const size = fs.statSync(path.join(dist, 'assets', name)).size;
    return { name, kb: Math.round(size / 1024) };
  });
  console.log(`Built dist/ in ${Date.now() - started} ms`);
  for (const o of outputs) console.log(`  assets/${o.name}  ${o.kb} KB`);
  return outputs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runBuild({ minify: !process.argv.includes('--no-minify'), sourcemap: process.argv.includes('--sourcemap') });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
