/* ==========================================================================
   Dil seçeneği. Uygulamanın dili Türkçedir; dil İngilizceyse ekrana gelen
   Türkçe metinler lang-en.js sözlüğünden çevrilir. Yeni metin ekleyince
   `node scripts/i18n-scan.js` eksik çevirileri listeler.
   Kişilerin yazdığı metinler translate="no" ile çevirinin dışında tutulur.
   ========================================================================== */

(function () {
  'use strict';

  const KEY = 'okzar_lang';
  const LANGS = { tr: 'Türkçe', en: 'English' };
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'label'];
  const CACHE_MAX = 6000;

  // Elle seçilen dil kalır; seçmeyende telefonun dili İngilizceyse İngilizce açılır
  let chosen = null;
  try {
    chosen = localStorage.getItem(KEY);
  } catch {
    // gizli sekmede depolama kapalı olabilir
  }
  const lang = LANGS[chosen] ? chosen : /^en\b/i.test(navigator.language || '') ? 'en' : 'tr';

  function setLang(next) {
    if (next === lang || !LANGS[next]) return;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      return;
    }
    window.location.reload();
  }

  function buildSwitches(root = document) {
    for (const box of root.querySelectorAll('[data-lang-switch]')) {
      box.className = 'lang-switch';
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', 'Dil / Language');
      box.innerHTML = Object.entries(LANGS)
        .map(([id, name]) => `<button type="button" lang="${id}" aria-label="${name}" aria-pressed="${id === lang}">${id.toUpperCase()}</button>`)
        .join('');
      box.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (btn) setLang(btn.lang);
      });
    }
  }
  document.addEventListener('DOMContentLoaded', () => buildSwitches());

  window.I18n = { lang, t: (s) => s, setLang, buildSwitches, decimal: lang === 'en' ? '.' : ',' };
  document.documentElement.lang = lang;
  if (lang === 'tr') return;

  /* ---------------------------------------------------------------- çeviri */

  let exact = null;
  let patterns = null;
  const cache = new Map();
  const letters = (s) => (s.match(/\p{L}/gu) || []).length;

  function load() {
    exact = new Map(Object.entries(window.OKZAR_EN));
    patterns = [];
    for (const [tr, en] of [...exact]) {
      if (!tr.includes('{}')) continue;
      const parts = tr.split('{}');
      // "Set {}" gibi kısa kalıplar yalnızca sayıyla eşleşir, yoksa rastgele metne uyar
      const hole = tr === 'Kod: {}' ? '(\\S+)' : letters(parts.join('')) <= 5 ? '([^\\p{L}]*\\d.*?)' : '(.*?)';
      // Simgeyle başlayan yazılarda simge ayrı bir öğedir: "{} Paylaş" ekranda "Paylaş" olur
      if (tr.startsWith('{} ') && en.startsWith('{} ') && parts.length === 2 && !exact.has(tr.slice(3))) exact.set(tr.slice(3), en.slice(3));
      patterns.push({
        en,
        probe: parts.reduce((a, b) => (b.length > a.length ? b : a)),
        size: parts.join('').length,
        re: new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(hole)}$`, 'u'),
      });
    }
    patterns.sort((a, b) => b.size - a.size);
  }

  function fill(en, values) {
    let next = 0;
    return en.replace(/\{(\d*)\}/g, (_, n) => values[n ? n - 1 : next++] ?? '');
  }

  function byPattern(s, depth) {
    for (const p of patterns) {
      if (!s.includes(p.probe)) continue;
      const m = p.re.exec(s);
      if (m) return fill(p.en, m.slice(1).map((v) => piece(v, depth + 1) ?? v));
    }
    return null;
  }

  /** Ardışık cümlelerin sözlükteki en uzun eşini bulur. */
  function bySentences(s, depth) {
    // Geriye bakan düzenli ifade iOS 16.4 öncesinde bütün dosyayı bozar, o yüzden kullanılmaz
    const parts = s.replace(/([.!?…])\s+/g, '$1\0').split('\0');
    if (parts.length < 2) return null;
    const out = [];
    let hit = false;
    for (let i = 0; i < parts.length; ) {
      let end = parts.length - (i === 0 ? 1 : 0);
      let found = null;
      for (; end > i; end--) {
        const run = parts.slice(i, end).join(' ');
        found = end - i > 1 ? exact.get(run) ?? byPattern(run, depth) : piece(run, depth + 1);
        if (found !== null) break;
      }
      if (found === null) out.push(parts[i++]);
      else {
        out.push(found);
        hit = true;
        i = end;
      }
    }
    return hit ? out.join(' ') : null;
  }

  function bySeparator(s, depth) {
    for (const sep of [' • ', ' · ', ' | ', ' — ', ': ', ', ', ' / ']) {
      if (!s.includes(sep)) continue;
      const found = s.split(sep).map((x) => [x, piece(x, depth + 1)]);
      if (found.some(([, en]) => en !== null)) return found.map(([x, en]) => en ?? x).join(sep);
    }
    return null;
  }

  /** @returns {string|null} çeviri; sözlükte karşılığı yoksa null */
  function piece(raw, depth = 0) {
    const s = raw.trim();
    if (!s || depth > 5 || !/\p{L}/u.test(s)) return null;
    const pad = (en) => (en === null ? null : raw.slice(0, raw.indexOf(s)) + en + raw.slice(raw.indexOf(s) + s.length));
    if (exact.has(s)) return pad(exact.get(s));
    const found = byPattern(s, depth);
    if (found !== null) return pad(found);
    const note = /^(.+?) (\(.+\))$/u.exec(s);
    if (note) {
      const parts = note.slice(1).map((x) => piece(x, depth + 1));
      if (parts.some((x) => x !== null)) return pad(parts.map((x, i) => x ?? note[i + 1]).join(' '));
    }
    const m = /^([^\p{L}\d]*)(.*?)([^\p{L}\d]*)$/u.exec(s);
    if (m && m[2] !== s) {
      const inner = piece(m[2], depth + 1);
      if (inner !== null) return pad(m[1] + inner + m[3]);
    }
    return pad(bySentences(s, depth) ?? bySeparator(s, depth));
  }

  function t(text) {
    if (typeof text !== 'string' || !/\p{L}{2}/u.test(text) || !window.OKZAR_EN) return text;
    if (cache.has(text)) return cache.get(text);
    if (!exact) load();
    const body = text.replace(/\s+/g, ' ').trim();
    const en = piece(body);
    const out = en === null ? text : text.match(/^\s*/)[0] + en + text.match(/\s*$/)[0];
    if (cache.size > CACHE_MAX) cache.clear();
    cache.set(text, out);
    return out;
  }
  window.I18n.t = t;

  /* ------------------------------------------------------------ sayfa takibi */

  const SKIP = 'script, style, textarea, [translate="no"], [contenteditable]';

  function translateText(node) {
    const en = t(node.data);
    if (en !== node.data) node.data = en;
  }

  function translateAttrs(el) {
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (!value) continue;
      const en = t(value);
      if (en !== value) el.setAttribute(name, en);
    }
  }

  function translateTree(root) {
    if (root.nodeType === Node.TEXT_NODE) {
      if (!root.parentElement?.closest(SKIP)) translateText(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE || root.parentElement?.closest(SKIP)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) =>
      n.nodeType === Node.ELEMENT_NODE && n.matches(SKIP) && n.tagName !== 'TEXTAREA' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    );
    for (let n = walker.currentNode; n; n = walker.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) {
        if (n.parentElement?.tagName !== 'TEXTAREA') translateText(n);
      } else if (n === root && n.matches(SKIP) && n.tagName !== 'TEXTAREA') return;
      else translateAttrs(n);
    }
  }

  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(translateTree);
      else if (m.type === 'characterData') translateTree(m.target);
      else if (!m.target.closest('[translate="no"]')) translateAttrs(m.target);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  /* ------------------------------------- sayfanın dışında görünen metinler */

  for (const name of ['alert', 'confirm', 'prompt']) {
    const native = window[name].bind(window);
    window[name] = (message, ...rest) => native(String(message).split('\n').map(t).join('\n'), ...rest);
  }

  // Sonuç görselindeki ve açılıştaki yazılar tuvale çizilir
  const canvas = CanvasRenderingContext2D.prototype;
  for (const name of ['fillText', 'strokeText', 'measureText']) {
    const native = canvas[name];
    canvas[name] = function (text, ...rest) {
      return native.call(this, t(text), ...rest);
    };
  }

  for (const proto of [Date.prototype, Number.prototype]) {
    for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
      const native = proto[name];
      if (!Object.prototype.hasOwnProperty.call(proto, name)) continue;
      proto[name] = function (locale, options) {
        return native.call(this, locale === 'tr-TR' ? 'en-GB' : locale, options);
      };
    }
  }

  // Sözlük, sayfa çizilmeden önce hazır olsun diye burada ve sırayla yüklenir
  document.write('<script src="/js/lang-en.js"><\/script>');
})();
