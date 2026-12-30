import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const index = path.join(root, 'dist', 'web', 'index.html');
if (fs.existsSync(index)) process.exit(0);

console.log('Web UI not built yet — building it once before starting the server…');
const res = spawnSync('npm', ['run', 'build:web'], {
  stdio: 'inherit',
  cwd: root,
  shell: process.platform === 'win32',
});
process.exit(res.status ?? 1);
