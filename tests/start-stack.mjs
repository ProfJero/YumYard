// tests/start-stack.mjs — boots everything needed for API + browser tests:
//   mock external services (9100) + wrangler Pages dev server (8788) wired to the Firebase emulators.
// Prerequisite: `npx firebase emulators:start --only firestore,auth` running from the repo root.
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockServices, API_KEY } from './mock-services.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const out = path.join(here, 'output');
fs.mkdirSync(out, { recursive: true });

export async function startStack({ port = 8788 } = {}) {
  execFileSync(path.join(here, 'node_modules/.bin/tailwindcss'), ['-c', path.join(here, 'tailwind.config.cjs'), '-o', path.join(out, 'tw.css'), '--minify'], { stdio: 'ignore' });
  const mock = await startMockServices({ tailwindCss: fs.readFileSync(path.join(out, 'tw.css'), 'utf8') });

  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = { type: 'service_account', project_id: 'smart-stock-6bb5c', client_email: 'tests@smart-stock-6bb5c.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const vars = {
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify(sa),
    GOOGLE_OAUTH_TOKEN_URL: `${mock.url}/token`,
    FIRESTORE_API_BASE: 'http://127.0.0.1:8080/v1',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    PROFJERO_API_KEY: API_KEY,
    SMS_API_BASE: `${mock.url}/sms`,
  };
  const devVars = path.join(root, '.dev.vars');
  fs.writeFileSync(devVars, Object.entries(vars).map(([k, v]) => `${k}='${v}'`).join('\n'));

  const wrangler = spawn(path.join(here, 'node_modules/.bin/wrangler'), ['pages', 'dev', root, '--port', String(port), '--ip', '127.0.0.1', '--compatibility-date', '2024-09-23'],
    { cwd: root, env: { ...process.env, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = fs.createWriteStream(path.join(out, 'wrangler.log'));
  wrangler.stdout.pipe(log); wrangler.stderr.pipe(log);

  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch { /* not up yet */ }
    if (i === 119) throw new Error('wrangler did not start; see tests/output/wrangler.log');
  }
  const stop = () => { try { wrangler.kill('SIGTERM'); } catch {} mock.server.close(); try { fs.unlinkSync(devVars); } catch {} };
  process.on('exit', stop);
  return { base, mock, stop };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startStack().then(({ base, mock }) => console.log('stack ready', base, mock.url));
}
