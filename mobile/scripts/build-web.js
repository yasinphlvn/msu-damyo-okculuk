/* ==========================================================================
   Sporcu arayüzünü (public/) uygulamanın içine konacak hale getirir:
   www/ = public/ - antrenör ve yönetici sayfaları + src/native.js + yazı tipleri.
   Ayarlar: OKZAR_ORIGIN (sunucu adresi), OKZAR_BUILD (sürüm numarası).
   Bildirim yalnızca android/app/google-services.json varsa açılır; o dosya
   olmadan bildirim kaydı uygulamayı kapatır.
   ========================================================================== */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC = path.join(ROOT, '../public');
const WWW = path.join(ROOT, 'www');
const ORIGIN = (process.env.OKZAR_ORIGIN || 'https://okzar.onrender.com').replace(/\/$/, '');
const BUILD = Number(process.env.OKZAR_BUILD || 1);
const SITE = { firstCode: 'DAMYO', soloCode: 'BIREYSEL', origin: ORIGIN }; // kodlar lib/clubs.js ile aynı
const push = fs.existsSync(path.join(ROOT, 'android/app/google-services.json'));

// Tarayıcıda açılan sayfalar ve yalnızca onların dosyaları
const WEB_ONLY = [/^(admin|kulupler|sure|hesap-sil)\.html$/, /^manifest\.json$/, /^yasal(\/|$)/, /^js\/(admin.*|owner|erase|legal|coach-gate|coach|clock-remote|sure|final-night|app-update)\.js$/];

fs.rmSync(WWW, { recursive: true, force: true });
fs.cpSync(PUBLIC, WWW, {
  recursive: true,
  filter: (src) => !WEB_ONLY.some((p) => p.test(path.relative(PUBLIC, src))),
});

const FONTS = { 'barlow-condensed': ['500', '600', '700', '800', '600-italic', '700-italic', '800-italic'], barlow: ['400', '500', '600', '700'] };
const entry = Object.entries(FONTS).flatMap(([family, styles]) => styles.map((s) => `@import '@fontsource/${family}/${s}.css';`)).join('\n');
await build({
  stdin: { contents: entry, loader: 'css', resolveDir: ROOT },
  outfile: path.join(WWW, 'css/fonts.css'),
  bundle: true,
  minify: true,
  loader: { '.woff2': 'file', '.woff': 'empty' },
  assetNames: 'fonts/[name]',
});
await build({
  entryPoints: [path.join(ROOT, 'src/native.js')],
  outfile: path.join(WWW, 'js/native.js'),
  bundle: true,
  minify: true,
  target: 'chrome100',
  define: { ORIGIN: JSON.stringify(ORIGIN), BUILD: String(BUILD), PUSH: String(push) },
});
fs.copyFileSync(path.join(ROOT, '../node_modules/socket.io/client-dist/socket.io.min.js'), path.join(WWW, 'js/socket.io.js'));
fs.writeFileSync(path.join(WWW, 'js/site.js'), `window.OKZAR_SITE = ${JSON.stringify(SITE)};`);

/** Beklenen satır yoksa durur: sayfa değişmiş demektir ve eksik uygulama çıkmamalı. */
let html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
function replace(pattern, value) {
  if (!pattern.test(html)) throw new Error(`index.html içinde bulunamadı: ${pattern}`);
  html = html.replace(pattern, value);
}
replace(/<link rel="manifest"[^>]*>\n/, '');
replace(/(\s*<link rel="preconnect"[^>]*>)+\s*<link href="https:\/\/fonts\.googleapis[^>]*>/, '\n  <link rel="stylesheet" href="/css/fonts.css" />');
replace(/<script src="\/socket\.io\/socket\.io\.js"><\/script>/, '<script src="/js/socket.io.js"></script>');
replace(/<script src="\/js\/app-update\.js"><\/script>/, '<script src="/js/native.js"></script>');
// club.js, native.js'in hazırladığı bağlantıları kullanır
const native = '  <script src="/js/native.js"></script>\n';
html = html.replace(native, '').replace('  <script src="/js/club.js">', `${native}  <script src="/js/club.js">`);
if (!(html.indexOf('/js/native.js') > 0 && html.indexOf('/js/native.js') < html.indexOf('/js/club.js'))) throw new Error('native.js club.js dosyasından önce olmalı');
fs.writeFileSync(path.join(WWW, 'index.html'), html);

console.log(`www hazır: ${ORIGIN}, sürüm ${BUILD}, bildirim ${push ? 'açık' : 'kapalı'}`);
