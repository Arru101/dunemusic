import { spawn } from 'node:child_process';
import path from 'node:path';

const port = 5178;
const baseUrl = `http://localhost:${port}`;
const xdgDir = path.resolve('.wrangler');

const viteProc = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'],
  {
    env: { ...process.env, XDG_CONFIG_HOME: xdgDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);

let logs = '';
viteProc.stdout.on('data', (d) => {
  logs += d.toString();
});
viteProc.stderr.on('data', (d) => {
  logs += d.toString();
});

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Vite + Cloudflare Worker did not start on ${baseUrl}.\nLogs:\n${logs}`);
}

try {
  await waitForServer();
  const { runVerification } = await import('./verify-api.mjs');
  await runVerification(baseUrl);
} catch (err) {
  console.error('E2E ERROR:', err);
  console.error('SERVER LOGS:\n', logs);
  process.exitCode = 1;
} finally {
  viteProc.kill('SIGTERM');
  setTimeout(() => {
    try {
      viteProc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }, 800).unref();
}
