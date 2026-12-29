/* Ekranda görünen Türkçe metinleri bulur. `node scripts/i18n-scan.js` İngilizcesi
   eksik olanları yazar; public/js/lang-en.js dosyasına eklenmeleri gerekir. */
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require(process.env.ACORN || 'acorn');

const ROOT = path.join(__dirname, '..');
const found = new Map(); // metin -> dosya
const HOLE = '{}';
const clean = (s) => s.replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

function add(raw, file) {
  const text = clean(raw);
  if (!/\p{L}{2}/u.test(text.replaceAll(HOLE, ''))) return;
  if (!found.has(text)) found.set(text, file);
}

/** HTML parçası: etiketler arasındaki metin ve görünen öznitelikler */
function addMarkup(html, file) {
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
  for (const m of body.matchAll(/\s(?:placeholder|title|aria-label|alt|content)="([^"]*)"/g)) add(m[1], file);
  for (const part of body.split(/<[^>]*>/)) add(part, file);
}

const looksShown = (s) => /[çğıöşüÇĞİÖŞÜ]/.test(s) || /^\p{Lu}\p{Ll}+/u.test(s) || /\p{L}{2,} \p{L}{2,}/u.test(s);
const isCode = (s) => /^[\w-]+(:|;)|^[.#[]|^\/|^https?:|^[a-z0-9_-]+$|^[MmLlHhVvZz0-9 .,-]+$|var\(--|^(italic|application|image)\b/.test(s);

function walk(node, file) {
  if (!node || typeof node.type !== 'string') return;
  if (node.type === 'CallExpression' && node.callee.object?.name === 'console') return;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    if (node.value.includes('<')) addMarkup(node.value, file);
    else if (looksShown(node.value) && !isCode(node.value)) add(node.value, file);
  }
  if (node.type === 'TemplateLiteral') {
    const text = node.quasis.map((q) => q.value.cooked).join(HOLE);
    if (text.includes('<')) addMarkup(text, file);
    else if (looksShown(text) && !isCode(text)) add(text, file);
  }
  for (const [key, child] of Object.entries(node)) {
    if (key === 'key' && !node.computed) continue;
    if (Array.isArray(child)) child.forEach((c) => c && walk(c, file));
    else if (child && typeof child === 'object') walk(child, file);
  }
}

for (const f of fs.readdirSync(path.join(ROOT, 'public')).filter((x) => x.endsWith('.html'))) addMarkup(fs.readFileSync(path.join(ROOT, 'public', f), 'utf8'), f);
for (const dir of ['public/js', 'lib']) {
  for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith('.js') && !/^(i18n|lang-)/.test(x))) {
    walk(acorn.parse(fs.readFileSync(path.join(ROOT, dir, f), 'utf8'), { ecmaVersion: 'latest', sourceType: f === 'scene3d.js' ? 'module' : 'script' }), `${dir}/${f}`);
  }
}

global.window = {};
let known = {};
try {
  require('../public/js/lang-en.js');
  known = window.OKZAR_EN;
} catch {
  // dosya henüz yok
}
const missing = [...found].filter(([text]) => !(text in known));
if (process.argv.includes('--json')) fs.writeFileSync(1, JSON.stringify(missing.map(([t]) => t)));
else for (const [text, file] of missing) console.log(`${file}\t${text}`);
