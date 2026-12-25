/* Test yardımcısı: `node -r` ile yüklenir, Apps Script adresine giden istekleri
   yerel bir JSON dosyasına yönlendirir. `<dosya>.down` varsa Drive kapalı sayılır. */
const fs = require('fs');

const FILE = process.env.MOCK_DRIVE_FILE;
const DOWN = `${FILE}.down`;
const realFetch = globalThis.fetch;

globalThis.fetch = async (url, options = {}) => {
  if (!String(url).startsWith('https://script.google.com/')) return realFetch(url, options);
  if (fs.existsSync(DOWN)) throw new Error('mock drive down');
  const reply = (obj) => new Response(JSON.stringify(obj), { status: 200 });
  if (options.method === 'POST') {
    fs.writeFileSync(FILE, options.body);
    return reply({ ok: true });
  }
  if (!fs.existsSync(FILE)) return reply({ ok: false, error: 'Drive üzerinde yedek dosyası bulunamadı.' });
  return reply({ ok: true, backupState: JSON.parse(fs.readFileSync(FILE, 'utf8')).backupState });
};
