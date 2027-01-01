/* ==========================================================================
   Telefon bildirimi testi: sahte Google sunucusuyla kime, hangi dilde
   gittiği, çıkış yapınca ve uygulama silinince durduğu denenir.
   ========================================================================== */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const PORT = 4013;
const GOOGLE = 4014;
const BASE = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'okculuk-bildirim-'));
const DB = path.join(TMP, 'archery-db.json');
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const ACCOUNT = {
  project_id: 'okzar-test', client_email: 'test@okzar-test.iam', token_uri: `http://localhost:${GOOGLE}/token`,
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tokenOf = (name) => `${name}:`.padEnd(40, 'x');

let sent = [];
let tokenRequests = 0;
const gone = new Set();
const google = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/token') {
      tokenRequests += 1;
      const [head, claims, signature] = new URLSearchParams(body).get('assertion').split('.');
      assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, 'base64url')));
      return res.end(JSON.stringify({ access_token: 'erisim', expires_in: 3600 }));
    }
    assert.strictEqual(req.url, '/v1/projects/okzar-test/messages:send');
    assert.strictEqual(req.headers.authorization, 'Bearer erisim');
    const { message } = JSON.parse(body);
    if (gone.has(message.token)) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }));
    }
    sent.push(message);
    return res.end('{}');
  });
});

async function until(check, label) {
  for (let i = 0; i < 80; i += 1) {
    if (await check()) return;
    await wait(50);
  }
  assert.fail(`beklenen olmadı: ${label}`);
}
const call = async (method, url, body, token) => {
  const resp = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}`, 'x-admin-token': token } : {}) }, body: body && JSON.stringify(body) });
  return { status: resp.status, ...(await resp.json()) };
};
const savedDevices = () => Object.keys(JSON.parse(fs.readFileSync(DB, 'utf8')).pushDevices || {});

async function main() {
  await new Promise((r) => google.listen(GOOGLE, r));
  const server = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: TMP, GDRIVE_WEBHOOK_URL: '', ADMIN_PIN: '2026', ATHLETE_APPROVAL: 'off', JOIN_CODE: '', FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT), FCM_ENDPOINT: `http://localhost:${GOOGLE}` },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const sockets = [];
  try {
    await until(() => fetch(`${BASE}/api/health`).then((r) => r.ok, () => false), 'sunucu');
    const login = await call('POST', '/api/admin/login', { pin: '2026' });
    const admin = login.token;
    assert.ok(admin, JSON.stringify(login));

    const phone = async (name, lang) => {
      const { token } = await call('POST', '/api/profile/register', { username: name, password: 'okcu-123', name });
      const socket = io(BASE, { transports: ['websocket'], forceNew: true });
      sockets.push(socket);
      const join = await socket.emitWithAck('athlete:join', { mode: 'training', disciplineId: 'recurve_indoor', profileToken: token });
      assert.ok(join.ok, join.error);
      const subscribe = (proof) => socket.emit('announcements:subscribe', { ...proof, push: { token: tokenOf(name), lang } });
      subscribe({ profileToken: token });
      return { socket, subscribe, token, athleteId: join.athlete.id };
    };
    const deniz = await phone('deniz', 'tr');
    const ece = await phone('ece', 'en');
    await wait(300);

    const announce = (to, title) => call('POST', '/api/admin/announcements', { title, text: 'Yarın 18.00', days: 1, to }, admin);
    assert.strictEqual((await announce('all', 'Antrenman')).status, 200);
    await until(() => sent.length === 2, 'herkese giden duyuru');
    assert.deepStrictEqual(sent[0].data, { k: 'DAMYO' });
    assert.strictEqual(sent[0].notification.title, 'Antrenman');
    assert.strictEqual(tokenRequests <= 2, true);

    sent = [];
    const { people } = await call('GET', '/api/admin/announcements', undefined, admin);
    await announce([people.find((p) => p.name === 'ece').id], 'Özel');
    await until(() => sent.length, 'kişiye özel duyuru');
    await wait(200);
    assert.deepStrictEqual(sent.map((m) => m.token), [tokenOf('ece')], 'yalnızca alıcıya gider');

    sent = [];
    const invited = await deniz.socket.emitWithAck('duel:invite', { athleteId: deniz.athleteId, opponentId: ece.athleteId, profileToken: deniz.token });
    assert.ok(invited.ok, invited.error);
    await until(() => sent.length, 'düello daveti');
    assert.strictEqual(sent[0].token, tokenOf('ece'));
    assert.strictEqual(sent[0].notification.body, 'deniz is challenging you to a duel.');
    assert.strictEqual(sent[0].android.ttl, '60s');

    ece.subscribe({}); // çıkış yaptı
    await wait(200);
    sent = [];
    gone.add(tokenOf('deniz')); // uygulamayı sildi
    await announce('all', 'Son');
    await wait(500);
    assert.deepStrictEqual(sent, []);
    await until(() => savedDevices().length === 0, 'eski adresler silinir');

    assert.deepStrictEqual(await call('GET', '/api/app'), { status: 200, ok: true, minBuild: 1 });
    console.log('✅ Bildirimler doğru kişiye, kendi dilinde gidiyor; çıkış yapan ve uygulamayı silen telefona gitmiyor');
  } finally {
    sockets.forEach((s) => s.close());
    server.kill();
    google.close();
  }
}

main().then(() => process.exit(0), (err) => {
  console.error('❌', err);
  process.exit(1);
});
