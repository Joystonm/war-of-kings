// Type-checks the project with the globally available TypeScript compiler.
// (No local typescript devDependency is installed in this environment.)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidates = [];
if (process.env.TSC_JS) candidates.push(process.env.TSC_JS);
try {
  const globalRoot = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  candidates.push(path.join(globalRoot, 'netlify-cli', 'node_modules', 'typescript', 'bin', 'tsc'));
  candidates.push(path.join(globalRoot, 'typescript', 'bin', 'tsc'));
} catch {
  // ignore
}
if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'npm', 'node_modules', 'netlify-cli', 'node_modules', 'typescript', 'bin', 'tsc'));

const tsc = candidates.find((c) => c && fs.existsSync(c));
if (!tsc) {
  console.error('TypeScript compiler not found. Set TSC_JS to the path of tsc.js.');
  process.exit(1);
}
const result = spawnSync(process.execPath, [tsc, '-p', path.join(root, 'tsconfig.json'), '--noEmit'], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
