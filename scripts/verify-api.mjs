// End-to-end verification script against local Vite + Cloudflare Workers (D1 + R2)
async function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

export async function runVerification(base = process.env.BASE_URL || 'http://localhost:5178') {
  const BASE = base;
  const GLOBAL_PASSCODE = process.env.GLOBAL_LOCK_PASSCODE;
  const DASH_PASSCODE = process.env.DASHBOARD_LOCK_PASSCODE;
  if (!GLOBAL_PASSCODE || !DASH_PASSCODE) {
    throw new Error('GLOBAL_LOCK_PASSCODE and DASHBOARD_LOCK_PASSCODE must be set as environment variables before running verification.');
  }

  // 1. Health & bootstrap locked state
  const healthRes = await fetch(`${BASE}/api/health`);
  assert(healthRes.ok, `GET /api/health failed (${healthRes.status})`);
  const health = await healthRes.json();
  assert(health.ok === true, 'health.ok !== true');

  const bootLockedRes = await fetch(`${BASE}/api/bootstrap`);
  assert(bootLockedRes.ok, `GET /api/bootstrap failed (${bootLockedRes.status})`);
  const setCookie = bootLockedRes.headers.get('set-cookie') || '';
  const cookieHeader = setCookie.split(';')[0];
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
    const r = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
      body: method === 'POST' ? '{}' : undefined,
    });
    assert(r.status === 423, `Expected 423 on ${method} ${path} while globally locked, got ${r.status}`);
  }

  // 2. Wrong global passcode returns 401
  const badGlobal = await fetch(`${BASE}/api/locks/global/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
    body: JSON.stringify({ passcode: 'wrongpasscode' }),
  });
  assert(badGlobal.status === 401, `Expected 401 for wrong global passcode, got ${badGlobal.status}`);

  // 3. Unlock Global Lock with env secret
  const unlockGlobalInit = await fetch(`${BASE}/api/locks/global/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
    body: JSON.stringify({ passcode: GLOBAL_PASSCODE }),
  });
  assert(unlockGlobalInit.ok, `Global unlock failed (${unlockGlobalInit.status})`);
  const globalToken = (await unlockGlobalInit.json()).token;
  const authHeaders = {
    'X-Global-Lock-Token': globalToken,
    ...(cookieHeader ? { Cookie: cookieHeader } : {}),
  };

  // 4. Unlocked bootstrap
  const bootRes = await fetch(`${BASE}/api/bootstrap`, { headers: authHeaders });
  assert(bootRes.ok, 'Unlocked bootstrap failed');
  const boot = await bootRes.json();
  assert(boot.tracks.length >= 6, `Expected >=6 starter tracks, got ${boot.tracks.length}`);
  assert(boot.trending.length >= 6, 'Expected trending list');
  assert(boot.appSettings && typeof boot.appSettings.uploadsEnabled === 'boolean', 'Expected appSettings');

  const firstTrack = boot.tracks.find((t) => t.audioMime === 'audio/wav') || boot.tracks[0];

  // 5. HTTP Byte-Range 206 Partial Content streaming (explicit + open-ended 1MB chunk)
  const rangeRes = await fetch(`${BASE}${firstTrack.audioUrl}`, {
    headers: { Range: 'bytes=0-1023' },
  });
  assert(rangeRes.status === 206, `Expected 206 Partial Content, got ${rangeRes.status}`);
  const contentRange = rangeRes.headers.get('content-range') || '';
  assert(contentRange.startsWith('bytes 0-1023/'), `Unexpected Content-Range: ${contentRange}`);
  const chunk = new Uint8Array(await rangeRes.arrayBuffer());
  assert(chunk.byteLength === 1024, `Expected 1024 bytes, got ${chunk.byteLength}`);
  assert(chunk[0] === 0x52 && chunk[1] === 0x49 && chunk[2] === 0x46 && chunk[3] === 0x46, 'Invalid RIFF header');

  // 6. Real-time version sync & SSE stream
  const verRes = await fetch(`${BASE}/api/sync/version`);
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

  // 7. Search & filter
  const searchRes = await fetch(`${BASE}/api/tracks?q=Mirage&genre=Ambient`, { headers: authHeaders });
  assert(searchRes.ok, 'Search failed');
  const searchData = await searchRes.json();
  assert(searchData.tracks.some((t) => t.title === 'Horizon Mirage'), 'Search did not find Horizon Mirage');

  // 8. Favorite toggle + restore
  const favRes = await fetch(`${BASE}/api/favorites/${firstTrack.id}`, {
    method: 'POST',
    headers: authHeaders,
  });
  assert(favRes.ok, 'Favorite toggle failed');
  const favData = await favRes.json();
  assert(favData.isFavorited === true, 'Expected track to be favorited');

  // 9. Playlists CRUD
  const createPl = await fetch(`${BASE}/api/playlists`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ name: 'QA Mix' }),
  });
  assert(createPl.status === 201, `Create playlist failed (${createPl.status})`);
  const plId = (await createPl.json()).playlist.id;

  const addPl = await fetch(`${BASE}/api/playlists/${plId}/tracks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ trackId: firstTrack.id }),
  });
  assert(addPl.ok, 'Add track to playlist failed');

  const remPl = await fetch(`${BASE}/api/playlists/${plId}/tracks/${firstTrack.id}`, {
    method: 'DELETE',
    headers: authHeaders,
  });
  assert(remPl.ok, 'Remove track from playlist failed');

  const delPl = await fetch(`${BASE}/api/playlists/${plId}`, {
    method: 'DELETE',
    headers: authHeaders,
  });
  assert(delPl.ok, 'Delete playlist failed');

  // 10. Play events & Smart Queue
  const playEvt = await fetch(`${BASE}/api/events/play`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ trackId: firstTrack.id, eventType: 'play', listenedSec: 0, durationSec: 26 }),
  });
  assert(playEvt.ok, 'Play event failed');

  const sqRes = await fetch(`${BASE}/api/queue/smart?currentTrackId=${firstTrack.id}&limit=4`, {
    headers: authHeaders,
  });
  assert(sqRes.ok, 'Smart queue failed');
  const sqData = await sqRes.json();
  assert(sqData.items.length > 0 && sqData.items[0].reason, 'Smart queue missing items or reason');

  // 11. Casual listener CANNOT alter Global Lock config while Dashboard is locked
  const unauthGlobalCfg = await fetch(`${BASE}/api/locks/global/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ enabled: false }),
  });
  assert(unauthGlobalCfg.status === 423, `Expected 423 when listener tries to disable Global Lock, got ${unauthGlobalCfg.status}`);

  // 12. Dashboard Lock Enforcement + Wrong Passcode + Unlock with 'arru' + Analytics + Settings
  const blockedDash = await fetch(`${BASE}/api/admin/analytics`, { headers: authHeaders });
  assert(blockedDash.status === 423, `Expected 423 Locked for dashboard, got ${blockedDash.status}`);

  const badDash = await fetch(`${BASE}/api/locks/dashboard/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ passcode: 'wrongpasscode' }),
  });
  assert(badDash.status === 401, `Expected 401 for wrong dashboard passcode, got ${badDash.status}`);

  const unlockDash = await fetch(`${BASE}/api/locks/dashboard/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ passcode: DASH_PASSCODE }),
  });
  assert(unlockDash.ok, `Dashboard unlock failed (${unlockDash.status})`);
  const dashToken = (await unlockDash.json()).token;
  const dashHeaders = {
    'X-Dashboard-Lock-Token': dashToken,
    ...authHeaders,
  };

  const analyticsRes = await fetch(`${BASE}/api/admin/analytics`, { headers: dashHeaders });
  assert(analyticsRes.ok, `Dashboard analytics failed (${analyticsRes.status})`);
  const analyticsData = await analyticsRes.json();
  assert(analyticsData.analytics.totals.tracks >= 6, 'Analytics track count mismatch');
  assert(typeof analyticsData.analytics.totals.activeGlobalSessions === 'number', 'Missing activeGlobalSessions');

  const settingsRes = await fetch(`${BASE}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...dashHeaders },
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

  const uploadRes = await fetch(`${BASE}/api/tracks/upload`, {
    method: 'POST',
    headers: authHeaders,
    body: fd,
  });
  assert(uploadRes.status === 201, `Upload failed (${uploadRes.status})`);
  const uploaded = (await uploadRes.json()).track;
  assert(uploaded.title === 'Dune Breeze', 'Uploaded track title mismatch');

  const patchRes = await fetch(`${BASE}/api/admin/tracks/${uploaded.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...dashHeaders },
    body: JSON.stringify({ title: 'Dune Breeze (Remastered)', album: 'QA EP', bpm: 96, tags: ['qa', 'ambient'] }),
  });
  assert(patchRes.ok, `Admin track PATCH failed (${patchRes.status})`);
  const patchedTrack = (await patchRes.json()).track;
  assert(patchedTrack.title === 'Dune Breeze (Remastered)' && patchedTrack.bpm === 96, 'Admin track PATCH did not persist');

  const delRes = await fetch(`${BASE}/api/admin/tracks/${uploaded.id}`, {
    method: 'DELETE',
    headers: dashHeaders,
  });
  assert(delRes.ok, 'Cleanup delete failed');

  // Restore favorite toggle before locking all users
  await fetch(`${BASE}/api/favorites/${firstTrack.id}`, {
    method: 'POST',
    headers: authHeaders,
  });

  // 13b. Feedback submission, Dashboard visibility, status update, and delete cleanup
  const fbCreateRes = await fetch(`${BASE}/api/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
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

  const dashWithFb = await fetch(`${BASE}/api/admin/analytics`, { headers: dashHeaders });
  assert(dashWithFb.ok, 'Dashboard analytics after feedback failed');
  const dashFbData = await dashWithFb.json();
  assert(
    Array.isArray(dashFbData.analytics.feedback) &&
      dashFbData.analytics.feedback.some((f) => f.id === createdFb.id),
    'Submitted feedback did not appear in Dashboard analytics'
  );

  const fbPatchRes = await fetch(`${BASE}/api/admin/feedback/${createdFb.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...dashHeaders },
    body: JSON.stringify({ status: 'resolved' }),
  });
  assert(fbPatchRes.ok, `Feedback PATCH failed (${fbPatchRes.status})`);

  const fbDelRes = await fetch(`${BASE}/api/admin/feedback/${createdFb.id}`, {
    method: 'DELETE',
    headers: dashHeaders,
  });
  assert(fbDelRes.ok, `Feedback DELETE failed (${fbDelRes.status})`);

  const cleanupRes = await fetch(`${BASE}/api/admin/maintenance/cleanup`, {
    method: 'POST',
    headers: dashHeaders,
  });
  assert(cleanupRes.ok, `DB cleanup maintenance failed (${cleanupRes.status})`);
  const cleanupData = await cleanupRes.json();
  assert(cleanupData.ok === true && cleanupData.stats, 'Invalid cleanup stats response');

  // 14. Lock-All Users from Dashboard & verify global token is revoked
  const lockAllRes = await fetch(`${BASE}/api/admin/locks/global/lock-all`, {
    method: 'POST',
    headers: dashHeaders,
  });
  assert(lockAllRes.ok, 'Lock-all users failed');

  const afterLockAll = await fetch(`${BASE}/api/tracks`, { headers: authHeaders });
  assert(afterLockAll.status === 423, `Expected 423 after lock-all, got ${afterLockAll.status}`);

  // Re-lock dashboard cleanly
  await fetch(`${BASE}/api/locks/dashboard/lock`, {
    method: 'POST',
    headers: dashHeaders,
  });

  console.log('ALL_E2E_API_CHECKS_PASSED');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runVerification().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
