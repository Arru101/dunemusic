/**
 * Generates fresh PBKDF2-SHA256 hashes for the lock passcodes and
 * prints the wrangler D1 SQL commands to reset them in production.
 *
 * Usage: node scripts/reset-locks.mjs
 * Requires: GLOBAL_LOCK_PASSCODE and DASHBOARD_LOCK_PASSCODE set in env
 *           or passed as: GLOBAL_LOCK_PASSCODE=x DASHBOARD_LOCK_PASSCODE=y node scripts/reset-locks.mjs
 */

const PBKDF2_ITERATIONS = 100_000;

function toHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const clean = hex.trim();
  const buffer = new ArrayBuffer(clean.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomToken(byteLength = 16) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

async function hashPasscode(passcode) {
  const salt = randomToken(16);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passcode),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromHex(salt), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return { hash: toHex(new Uint8Array(derivedBits)), salt };
}

const globalPasscode = process.env.GLOBAL_LOCK_PASSCODE;
const dashPasscode = process.env.DASHBOARD_LOCK_PASSCODE;

if (!globalPasscode || !dashPasscode) {
  console.error('ERROR: Set GLOBAL_LOCK_PASSCODE and DASHBOARD_LOCK_PASSCODE env vars before running.');
  process.exit(1);
}

const now = Date.now();
const [g, d] = await Promise.all([hashPasscode(globalPasscode), hashPasscode(dashPasscode)]);

console.log('\n--- Run these two commands to reset lock passcodes in production ---\n');
console.log(`npx wrangler d1 execute dune_music_db --remote --command="UPDATE lock_states SET passcode_hash='${g.hash}', salt='${g.salt}', is_default_passcode=0, failed_attempts=0, locked_until=0, updated_at=${now} WHERE scope='global'"`);
console.log('');
console.log(`npx wrangler d1 execute dune_music_db --remote --command="UPDATE lock_states SET passcode_hash='${d.hash}', salt='${d.salt}', is_default_passcode=0, failed_attempts=0, locked_until=0, updated_at=${now} WHERE scope='dashboard'"`);
console.log('');
console.log(`npx wrangler d1 execute dune_music_db --remote --command="DELETE FROM lock_sessions"`);
console.log('\n--- Done ---\n');
