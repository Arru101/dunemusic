// End-to-end verification script against local Vite + Cloudflare Workers (D1 + R2)
// Auth uses httpOnly cookies captured from responses (no tokens in response bodies).

async function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

const jar = new Map();

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function captureCookies(res) {
  const rawList =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  for (const raw of rawList) {
    for (const part of String(raw).split(/(?<!Expires=[^,]{28}),/)) {
      const pair = part.split(';')[0];
      const idx = pair.indexOf('=');
      if (idx > 0) {
        const name = pair.slice(0, idx).trim();
        const value = pair.slice(idx + 1).trim();
        if (value === '') jar.delete(name);
        else jar.set(name, value);
      }
    }
  }
}

async function call(base, path, init = {}) {
  const headers = new Headers(init.headers);
  const cookie = cookieHeader();
  if (cookie) headers.set('Cookie', cookie);
  const res = await fetch(`${base}${path}`, { ...init, headers, credentials: 'include' });
  captureCookies(res);
  return res;
}

export async function runVerification(base = process.env.BASE_URL || 'http://localhost:5178') {
  const BASE = base;
  const GLOBAL_PASSCODE = process.env.GLOBAL_LOCK_PASSCODE;
  const DASH_PASSCODE = process.env.DASHBOARD_LOCK_PASSCODE;
  if (!GLOBAL_PASSCODE || !DASH_PASSCODE) {
    throw new Error('GLOBAL_LOCK_PASSCODE and DASHBOARD_LOCK_PASSCODE must be set as environment variables before running verification.');
  }

  // 1. Health & bootstrap locked state
  const healthRes = await call(BASE, '/api/health');
  assert(healthRes.ok, `GET /api/health failed (${healthRes.status})`);
  const health = await healthRes.json();
  assert(health.ok === true, 'health.ok !== true');

  const bootLockedRes = await call(BASE, '/api/bootstrap');
  assert(bootLockedRes.ok, `GET /api/bootstrap failed (${bootLockedRes.status})`);
  const bootLocked = await bootLockedRes.json();
  assert(bootLocked.locks.global.enabled === true && bootLocked.locks.global.unlocked === false, 'Global lock must start locked');
  assert(bootLocked.locks.dashboard.enabled === true && bootLocked.locks.dashboard.unlocked === false, 'Dashboard lock must start locked');
  assert(bootLocked.tracks.length === 0, 'Locked bootstrap must not leak tracks');

  // Verify protected endpoints return 423 while globally locked
  for (const [method, path] of [
    ['GET', '/api/tracks'],
    ['GET', '/api/queue/smart'],
    ['POST', '/api/playlists'],
    ['POST', '/api/events/play'],
    ['POST', '/api/feedback'],
  ]) {
    const r = await call(BASE, path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'POST' ? '{}' : undefined,
    });
    assert(r.status === 423, `Expected 423 on ${method} ${path} while globally locked, got ${r.status}`);
  }

  // 2. Wrong global passcode returns 401
  const badGlobal = await call(BASE, '/api/locks/global/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'wrongpasscode' }),
  });
  assert(badGlobal.status === 401, `Expected 401 for wrong global passcode, got ${badGlobal.status}`);

  // 3. Unlock Global Lock (cookie-issued token)
  const unlockGlobalInit = await call(BASE, '/api/locks/global/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: GLOBAL_PASSCODE }),
  });
  assert(unlockGlobalInit.ok, `Global unlock failed (${unlockGlobalInit.status})`);
  const unlockBody = await unlockGlobalInit.json();
  assert(!('token' in unlockBody), 'Unlock response must not contain a raw token');

  // 4. Unlocked bootstrap (cookie authenticates)
  const bootRes = await call(BASE, '/api/bootstrap');
  assert(bootRes.ok, 'Unlocked bootstrap failed');
  const boot = await bootRes.json();
  assert(boot.tracks.length >= 6, `Expected >=6 starter tracks, got ${boot.tracks.length}`);
  assert(boot.trending.length >= 6, 'Expected trending list');
  assert(boot.appSettings && typeof boot.appSettings.uploadsEnabled === 'boolean', 'Expected appSettings');

  const wavTrack = boot.tracks.find((t) => t.audioMime === 'audio/wav') ?? null;
  const firstTrack = wavTrack ?? boot.tracks[0];

  // 5. HTTP Byte-Range 206 Partial Content streaming
  const rangeRes = await call(BASE, firstTrack.audioUrl, {
    headers: { Range: 'bytes=0-1023' },
  });
  assert(rangeRes.status === 206, `Expected 206 Partial Content, got ${rangeRes.status}`);
  const contentRange = rangeRes.headers.get('content-range') || '';
  assert(contentRange.startsWith('bytes 0-1023/'), `Unexpected Content-Range: ${contentRange}`);
  const chunk = new Uint8Array(await rangeRes.arrayBuffer());
  assert(chunk.byteLength === 1024, `Expected 1024 bytes, got ${chunk.byteLength}`);
  // RIFF check only applies when the sampled track is a synthesized WAV seed
  if (wavTrack) {
    assert(chunk[0] === 0x52 && chunk[1] === 0x49 && chunk[2] === 0x46 && chunk[3] === 0x46, 'Invalid RIFF header');
  }

  // 6. Real-time version sync & SSE stream
  const verRes = await call(BASE, '/api/sync/version');
  assert(verRes.ok, `GET /api/sync/version failed (${verRes.status})`);
  const verData = await verRes.json();
  assert(typeof verData.version === 'number' && verData.trackCount >= 6, 'Invalid sync version payload');

  const sseController = new AbortController();
  const sseRes = await fetch(`${BASE}/api/events/stream`, { signal: sseController.signal });
  assert(sseRes.ok && (sseRes.headers.get('content-type') || '').includes('text/event-stream'), 'SSE endpoint failed');
  const reader = sseRes.body.getReader();
  const firstChunk = await reader.read();
  const sseText = new TextDecoder().decode(firstChunk.value || new Uint8Array());
  assert(sseText.includes('event: sync') && sseText.includes('"type":"connected"'), 'Missing SSE connected frame');
  sseController.abort();

  // 7. Search — probe against a track that actually exists in this catalog
  const probe = boot.tracks[0];
  const needle = (probe.title.split(/\s+/)[0] || probe.title).trim();
  const searchRes = await call(BASE, `/api/tracks?q=${encodeURIComponent(needle)}`);
  assert(searchRes.ok, 'Search failed');
  const searchData = await searchRes.json();
  assert(
    searchData.tracks.some((t) => t.id === probe.id),
    'Search did not find a known catalog track'
  );

  // 8. Favorite toggle
  const favRes = await call(BASE, `/api/favorites/${firstTrack.id}`, { method: 'POST' });
  assert(favRes.ok, 'Favorite toggle failed');
  const favData = await favRes.json();
  assert(favData.isFavorited === true, 'Expected track to be favorited');

  // 9. Playlists CRUD
  const createPl = await call(BASE, '/api/playlists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'QA Mix' }),
  });
  assert(createPl.status === 201, `Create playlist failed (${createPl.status})`);
  const plId = (await createPl.json()).playlist.id;

  const addPl = await call(BASE, `/api/playlists/${plId}/tracks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackId: firstTrack.id }),
  });
  assert(addPl.ok, 'Add track to playlist failed');

  const remPl = await call(BASE, `/api/playlists/${plId}/tracks/${firstTrack.id}`, { method: 'DELETE' });
  assert(remPl.ok, 'Remove track from playlist failed');

  const delPl = await call(BASE, `/api/playlists/${plId}`, { method: 'DELETE' });
  assert(delPl.ok, 'Delete playlist failed');

  // 10. Play events & Smart Queue
  const playEvt = await call(BASE, '/api/events/play', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackId: firstTrack.id, eventType: 'play', listenedSec: 0, durationSec: 26 }),
  });
  assert(playEvt.ok, 'Play event failed');

  const sqRes = await call(BASE, `/api/queue/smart?currentTrackId=${firstTrack.id}&limit=4`);
  assert(sqRes.ok, 'Smart queue failed');
  const sqData = await sqRes.json();
  assert(sqData.items.length > 0 && sqData.items[0].reason, 'Smart queue missing items or reason');

  // 11. Listener cannot alter lock config while dashboard is locked
  const unauthGlobalCfg = await call(BASE, '/api/locks/global/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false }),
  });
  assert(unauthGlobalCfg.status === 423, `Expected 423 when listener tries to disable Global Lock, got ${unauthGlobalCfg.status}`);

  // 12. Dashboard Lock enforcement + wrong passcode + unlock + analytics + settings
  const blockedDash = await call(BASE, '/api/admin/analytics');
  assert(blockedDash.status === 423, `Expected 423 Locked for dashboard, got ${blockedDash.status}`);

  const badDash = await call(BASE, '/api/locks/dashboard/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'wrongpasscode' }),
  });
  assert(badDash.status === 401, `Expected 401 for wrong dashboard passcode, got ${badDash.status}`);

  const unlockDash = await call(BASE, '/api/locks/dashboard/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: DASH_PASSCODE }),
  });
  assert(unlockDash.ok, `Dashboard unlock failed (${unlockDash.status})`);
  const dashBody = await unlockDash.json();
  assert(!('token' in dashBody), 'Dashboard unlock response must not contain a raw token');

  const analyticsRes = await call(BASE, '/api/admin/analytics');
  assert(analyticsRes.ok, `Dashboard analytics failed (${analyticsRes.status})`);
  const analyticsData = await analyticsRes.json();
  assert(analyticsData.analytics.totals.tracks >= 6, 'Analytics track count mismatch');
  assert(typeof analyticsData.analytics.totals.activeGlobalSessions === 'number', 'Missing activeGlobalSessions');

  const settingsRes = await call(BASE, '/api/admin/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uploadsEnabled: true, appName: 'Dune' }),
  });
  assert(settingsRes.ok, 'Admin settings update failed');

  // 13. Upload test + Admin PATCH edit + Delete cleanup
  const fd = new FormData();
  const wavBlob = new Blob([chunk], { type: 'audio/wav' });
  fd.append('audio', wavBlob, 'Nomad Test - Dune Breeze.wav');
  fd.append('title', 'Dune Breeze');
  fd.append('artist', 'Nomad Test');
  fd.append('genre', 'Ambient');
  fd.append('mood', 'Warm');
  fd.append('durationSec', '12');
  fd.append('legalConfirmed', 'true');

  const uploadRes = await call(BASE, '/api/tracks/upload', { method: 'POST', body: fd });
  assert(uploadRes.status === 201, `Upload failed (${uploadRes.status})`);
  const uploaded = (await uploadRes.json()).track;
  assert(uploaded.title === 'Dune Breeze', 'Uploaded track title mismatch');
  assert(uploaded.durationSec > 0, 'Uploaded track must carry a measured duration');

  const patchRes = await call(BASE, `/api/admin/tracks/${uploaded.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Dune Breeze (Remastered)', album: 'QA EP', bpm: 96, tags: ['qa', 'ambient'] }),
  });
  assert(patchRes.ok, `Admin track PATCH failed (${patchRes.status})`);
  const patchedTrack = (await patchRes.json()).track;
  assert(patchedTrack.title === 'Dune Breeze (Remastered)' && patchedTrack.bpm === 96, 'Admin track PATCH did not persist');

  const delRes = await call(BASE, `/api/admin/tracks/${uploaded.id}`, { method: 'DELETE' });
  assert(delRes.ok, 'Cleanup delete failed');

  // Restore favorite toggle before locking all users
  await call(BASE, `/api/favorites/${firstTrack.id}`, { method: 'POST' });

  // 13b. Feedback submission, dashboard visibility, status update, delete cleanup
  const fbCreateRes = await call(BASE, '/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'feature',
      rating: 5,
      userName: 'QA Listener',
      message: 'Bhojpuri and Sad sliders feel instant!',
      context: 'discover:Bhojpuri',
    }),
  });
  assert(fbCreateRes.status === 201, `Feedback submit failed (${fbCreateRes.status})`);
  const createdFb = (await fbCreateRes.json()).feedback;
  assert(createdFb && createdFb.status === 'new', 'Created feedback missing or invalid status');

  const dashWithFb = await call(BASE, '/api/admin/analytics');
  assert(dashWithFb.ok, 'Dashboard analytics after feedback failed');
  const dashFbData = await dashWithFb.json();
  assert(
    Array.isArray(dashFbData.analytics.feedback) &&
      dashFbData.analytics.feedback.some((f) => f.id === createdFb.id),
    'Submitted feedback did not appear in Dashboard analytics'
  );

  const fbPatchRes = await call(BASE, `/api/admin/feedback/${createdFb.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'resolved' }),
  });
  assert(fbPatchRes.ok, `Feedback PATCH failed (${fbPatchRes.status})`);

  const fbDelRes = await call(BASE, `/api/admin/feedback/${createdFb.id}`, { method: 'DELETE' });
  assert(fbDelRes.ok, `Feedback DELETE failed (${fbDelRes.status})`);

  const cleanupRes = await call(BASE, '/api/admin/maintenance/cleanup', { method: 'POST' });
  assert(cleanupRes.ok, `DB cleanup maintenance failed (${cleanupRes.status})`);
  const cleanupData = await cleanupRes.json();
  assert(cleanupData.ok === true && cleanupData.stats, 'Invalid cleanup stats response');

  // 14. Lock-All Users from Dashboard & verify cookie sessions revoked
  const lockAllRes = await call(BASE, '/api/admin/locks/global/lock-all', { method: 'POST' });
  assert(lockAllRes.ok, 'Lock-all users failed');

  const afterLockAll = await call(BASE, '/api/tracks');
  assert(afterLockAll.status === 423, `Expected 423 after lock-all, got ${afterLockAll.status}`);

  // Re-lock dashboard cleanly
  await call(BASE, '/api/locks/dashboard/lock', { method: 'POST' });

  console.log('ALL_E2E_API_CHECKS_PASSED');
}

import { pathToFileURL } from 'node:url';

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  runVerification().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
