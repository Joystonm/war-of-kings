// Development loop: esbuild watch + static server on http://127.0.0.1:4321 (or the next free port).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findEsbuild } from './esbuild-path.mjs';
import { copyPublic } from './build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requestedPort = Number(process.argv[2] || 4321);
const dist = path.join(root, 'dist');

function isPortFree(p) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(p, '127.0.0.1');
  });
}

async function pickPort(start) {
  for (let p = start; p < start + 50 && p < 65536; p += 1) {
    if (await isPortFree(p)) return p;
  }
  throw new Error(`No free port found in ${start}-${start + 49}`);
}

const port = await pickPort(requestedPort);
if (port !== requestedPort) {
  console.log(`Port ${requestedPort} is busy - using http://127.0.0.1:${port} instead.`);
}
fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
fs.copyFileSync(path.join(root, 'index.html'), path.join(dist, 'index.html'));
copyPublic();

const esbuild = findEsbuild();
const watch = spawn(
  esbuild,
  [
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
    '--define:process.env.NODE_ENV="development"',
    '--sourcemap',
    // "forever" keeps watching even when stdin is not a TTY (pipes, CI, background shells).
    '--watch=forever',
  ],
  { cwd: root, stdio: 'inherit' },
);

// The bot worker is bundled separately (classic script) and rebuilt on change as well.
const workerWatch = spawn(
  esbuild,
  [
    'src/engine/botWorker.ts',
    '--bundle',
    '--format=iife',
    '--target=es2020',
    '--outfile=dist/assets/engine.worker.js',
    '--define:process.env.NODE_ENV="development"',
    '--sourcemap',
    '--watch=forever',
  ],
  { cwd: root, stdio: 'inherit' },
);

const serve = spawn(process.execPath, [path.join(root, 'scripts', 'serve.mjs'), 'dist', String(port)], {
  cwd: root,
  stdio: 'inherit',
});

console.log(`Dev server: http://127.0.0.1:${port}  (Ctrl+C to stop)`);

let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  watch.kill();
  workerWatch.kill();
  serve.kill();
  process.exit(code);
};
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
// If either child dies unexpectedly, do not leave the other one hanging in the background.
serve.on('exit', (code) => {
  if (!stopping) stop(code ?? 1);
});
watch.on('exit', (code) => {
  if (!stopping) stop(code ?? 1);
});
workerWatch.on('exit', (code) => {
  if (!stopping) stop(code ?? 1);
});
