// Development helper: API with reload + Vite for the page.
// `npm run dev` builds the server once, then this starts both.
import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const children = [
  spawn(process.execPath, ['--watch', 'dist/server/index.js'], { stdio: 'inherit' }),
  spawn(npm, ['vite'], { stdio: 'inherit' }),
];

function shutdown() {
  for (const child of children) child.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
