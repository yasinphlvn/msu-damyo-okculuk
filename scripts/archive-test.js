/* 24-hour Drive archive test: starts its own server with a temporary data folder and a
   fake Google Drive that runs the real Apps Script. Never touches real data or Drive. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 3457;
const DRIVE_PORT = 3458;
const BASE = `http://127.0.0.1:${PORT}`;
const HOUR = 60 * 60 * 1000;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'damyo-archive-'));
const dbFile = path.join(dataDir, 'archery-db.json');

function athlete(id, name, hoursAgo, arrows = [['X', '10', '9'], ['X', '8', 'M']]) {
  const at = new Date(Date.now() - hoursAgo * HOUR).toISOString();
  return {
    id, name, rankTitle: '', mode: 'competition', disciplineId: 'recurve_indoor', trainingTargetEnds: 0,
    ends: arrows.map((a) => ({ arrows: a, recordedAt: at, editedAt: null })),
    createdAt: at, updatedAt: at,
  };
}

let token = '';
async function api(url, options = {}) {
  const resp = await fetch(BASE + url, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
  });
  const text = await resp.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    // CSV
  }
  return { status: resp.status, body };
}
const drive = async (query = '') => (await fetch(`http://127.0.0.1:${DRIVE_PORT}/${query}`)).json();
const archiveNow = () => api('/api/admin/drive/archive', { method: 'POST' });
const localDb = () => JSON.parse(fs.readFileSync(dbFile, 'utf8'));

async function startServer(fault) {
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'fake-drive.js'), path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT, DATA_DIR: dataDir, ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', FAKE_DRIVE_PORT: DRIVE_PORT, FAKE_DRIVE_FAULT: fault,
      GDRIVE_WEBHOOK_URL: 'https://script.google.com/macros/s/test/exec',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 100; i++) {
    const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
    if (health?.driveBootRestoreDone) return child;
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill('SIGKILL');
  throw new Error('Server did not start');
}

async function run() {
  const old = { ...athlete('old-1', 'Eski Sporcu', 30), profileId: 'p1' };
  const inSession = athlete('old-2', 'Oturum Sporcusu', 60);
  fs.writeFileSync(
    dbFile,
    JSON.stringify({
      settings: { driveAutoSync: false },
      profiles: { p1: { id: 'p1', username: 'eski', name: 'Eski Sporcu', rankTitle: '', passwordHash: 'x', passwordSalt: 'x', tokenKey: 'x', createdAt: old.createdAt, updatedAt: old.updatedAt, sessions: {} } },
      athletes: {
        'old-1': old,
        'new-1': athlete('new-1', 'Yeni Sporcu', 23),
        'empty-1': athlete('empty-1', 'Atmayan Sporcu', 40, []),
      },
      archives: [{ id: 'session-1', title: 'Eski Oturum', archivedAt: inSession.updatedAt, athletes: { 'old-2': inSession } }],
    })
  );

  const server = await startServer('old_script');
  try {
    token = (await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ pin: '2026' }) })).body.token;

    let res = await archiveNow();
    assert.strictEqual(res.body.ok, false);
    assert.strictEqual((await drive()).posts, 0, 'An old script must never receive archive data');
    assert.strictEqual((await api('/api/admin/history?days=all')).body.records.length, 4);
    assert.strictEqual((await api('/api/admin/export/history-csv?days=all')).status, 200);
    console.log('✅ 1. Outdated Apps Script: nothing sent, nothing deleted.');

    await drive('?fault=down');
    assert.strictEqual((await archiveNow()).body.ok, false);
    await drive('?fault=lose_writes');
    res = await archiveNow();
    assert.strictEqual(res.body.ok, false);
    assert.strictEqual(res.body.archivedCount, 0);
    assert.strictEqual(Object.keys(localDb().athletes).length, 3, 'Unverified records must stay in the app');
    console.log('✅ 2. Drive down or stored copy differs: nothing deleted.');

    const before = (await api('/api/admin/analytics/athlete/eski%20sporcu')).body.report;
    await drive('?fault=');
    res = await archiveNow();
    assert.deepStrictEqual(res.body, { ok: true, archivedCount: 2 });
    const db = localDb();
    assert.deepStrictEqual(Object.keys(db.athletes), ['new-1']);
    assert.deepStrictEqual(Object.keys(db.history), ['new-1']);
    assert.deepStrictEqual(db.archives, []);
    let state = await drive();
    const stored = Object.entries(state.files).filter(([n]) => n.startsWith('Atis_Arsivi_')).flatMap(([, f]) => Object.values(f.records));
    assert.deepStrictEqual(stored.map((r) => r.id).sort(), ['old-1', 'old-2']);
    assert.strictEqual(state.tabs['Kalıcı Arşiv'].length, 3, 'Header + one row per record, no duplicates from the retry');
    console.log('✅ 3. Records older than 24h verified in Drive, then removed; newer ones kept.');

    // The live sync rewrites its own tabs and backup; the archive must survive it
    assert.strictEqual((await api('/api/admin/drive/sync', { method: 'POST', body: '{}' })).body.ok, true);
    state = await drive();
    assert.strictEqual(state.tabs['Tüm Kayıtlar'].length, 2);
    assert.strictEqual(state.tabs['Kalıcı Arşiv'].length, 3);

    const history = (await api('/api/admin/history?days=all')).body;
    assert.strictEqual(history.archive.ok, true);
    assert.deepStrictEqual(history.records.map((r) => r.id), ['new-1', 'old-1', 'old-2']);
    assert.strictEqual((await api('/api/admin/history?days=1')).body.records.length, 1);
    const after = (await api('/api/admin/analytics/athlete/eski%20sporcu')).body.report;
    before.timeline[0].status = 'archived';
    assert.deepStrictEqual(after, before, 'Analytics must be identical after archiving');
    assert.ok((await api('/api/admin/export/history-csv?days=all')).body.includes('Oturum Sporcusu'));
    console.log('✅ 4. History, analytics and CSV read archived records back.');

    // A renamed athlete's archived shots follow the new name in reports
    assert.strictEqual((await api('/api/admin/profiles/p1', { method: 'PUT', body: JSON.stringify({ name: 'Yeni Soyad', rankTitle: '2. Sınıf' }) })).status, 200);
    const renamed = (await api('/api/admin/history?days=all')).body.records.find((r) => r.id === 'old-1');
    assert.deepStrictEqual([renamed.name, renamed.rankTitle, renamed.totalScore], ['Yeni Soyad', '2. Sınıf', before.timeline[0].totalScore]);
    assert.strictEqual((await api('/api/admin/analytics/athlete/yeni%20soyad')).body.report.name, 'Yeni Soyad');
    console.log('✅ 4b. Archived records follow a renamed athlete.');

    assert.strictEqual((await api('/api/admin/history/old-2', { method: 'DELETE' })).status, 200);
    assert.strictEqual((await drive()).tabs['Kalıcı Arşiv'].length, 2);
    assert.strictEqual((await api('/api/admin/history?days=all')).body.records.length, 2);
    await drive('?fault=down');
    await api('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ driveWebhookUrl: 'https://script.google.com/macros/s/other/exec' }),
    });
    const partial = (await api('/api/admin/history?days=all')).body;
    assert.strictEqual(partial.archive.ok, false);
    assert.strictEqual(partial.records.length, 1);
    assert.strictEqual((await api('/api/admin/export/history-csv?days=all')).status, 502);
    console.log('✅ 5. Permanent delete reaches Drive; an unreadable archive is reported, not hidden.');
  } finally {
    server.kill('SIGKILL');
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  console.log('\n🎉 Drive archive tests passed.');
}

run().catch((err) => {
  console.error('❌', err);
  process.exit(1);
});
