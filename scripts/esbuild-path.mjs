// Locates an esbuild binary without requiring a local devDependency install.
// The project is built with the globally available esbuild that ships with the
// environment's tooling (override with ESBUILD_BINARY if you have your own).
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

export function findEsbuild() {
  const candidates = [];
  if (process.env.ESBUILD_BINARY) candidates.push(process.env.ESBUILD_BINARY);

  // Local install (esbuild is a devDependency). Prefer the real platform binary over the
  // .cmd shim on Windows: Node refuses to spawn .cmd files without a shell since v20.12.
  const localBin = path.resolve('node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
  const localPlatformBin = path.resolve('node_modules', '@esbuild', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'esbuild.exe' : 'esbuild');
  candidates.push(localPlatformBin);
  candidates.push(localBin);
  if (process.platform === 'win32') {
    candidates.push(path.resolve('node_modules', 'esbuild', 'esbuild.exe'));
  }

  // Global npm root (netlify-cli bundles esbuild in this environment).
  try {
    const globalRoot = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    candidates.push(path.join(globalRoot, 'netlify-cli', 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe'));
    candidates.push(path.join(globalRoot, '@esbuild', 'win32-x64', 'esbuild.exe'));
    candidates.push(path.join(globalRoot, 'esbuild', 'bin', 'esbuild'));
  } catch {
    // npm may not be on PATH; fall through to the APPDATA guess below.
  }
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'npm', 'node_modules', 'netlify-cli', 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe'));
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    'esbuild was not found. Install it with "npm install -D esbuild" or point ESBUILD_BINARY at an esbuild executable.',
  );
}
