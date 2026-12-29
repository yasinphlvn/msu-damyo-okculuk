/* ==========================================================================
   Kulüp seçimi: bu cihaz hangi kulüpte? Diğer dosyalar adresleri, canlı
   bağlantıyı ve telefonda saklananları buradan alır; böylece iki kulübün
   oturumu aynı telefonda karışmaz.
   ========================================================================== */

(function () {
  'use strict';

  const CLUB_KEY = 'okzar_club_v1';
  const RETRY_MS = 3000;
  // Kulüp ayrımından önce bu telefonda açılmış kayıtlar ilk kulübündür
  const OLD_KEYS = ['msu_damyo_archery_session_v1', 'msu_damyo_profile_token_v1', 'msu_damyo_admin_token'];
  // Eski karekod ve davet bağlantılarında kulüp yazmaz
  const OLD_LINK_PARAMS = ['code', 'sifre', 'pin', 'mode', 'disc', 'duel'];

  const Site = window.OKZAR_SITE;
  const params = new URLSearchParams(window.location.search);
  const clean = (raw) => String(raw || '').toUpperCase().replace(/İ/g, 'I').replace(/[^A-Z0-9]/g, '').slice(0, 12);

  const stores = () => {
    const list = [];
    for (const name of ['sessionStorage', 'localStorage']) {
      try {
        if (window[name]) list.push(window[name]);
      } catch {
        // gizli sekmede depolama kapalı olabilir
      }
    }
    return list;
  };
  const read = (key) => stores().map((s) => s.getItem(key)).find(Boolean) || '';

  // Yönetici kulüpleri gezerken telefonunun sporcu ekranı başka kulübe geçmesin
  const isManager = window.location.pathname.startsWith('/yonetici');

  function remember(code) {
    if (isManager) return;
    for (const s of stores()) {
      try {
        if (code) s.setItem(CLUB_KEY, code);
        else s.removeItem(CLUB_KEY);
      } catch {
        // depolama doluysa adres çubuğundaki kod yeter
      }
    }
  }

  function pickCode() {
    const fromLink = clean(params.get('k'));
    if (fromLink) return fromLink;
    const saved = clean(read(CLUB_KEY));
    if (saved) return saved;
    const isOldUser = OLD_KEYS.some(read) || OLD_LINK_PARAMS.some((p) => params.has(p));
    return isOldUser ? Site.firstCode : '';
  }

  const code = pickCode();
  const isFirst = code === Site.firstCode;
  const prefix = isFirst || !code ? '' : `/k/${code}`;

  const api = (path) => (path.startsWith('/api/') ? prefix + path : path);
  /** Telefonda saklanan kaydın adı; ilk kulübünkiler eskisi gibi kalır. */
  const keyOf = (clubCode, name) => (clubCode === Site.firstCode || !clubCode ? name : `${name}@${clubCode}`);
  const key = (name) => keyOf(code, name);
  /** Aynı kulüpte açılacak sayfa adresi */
  const link = (path, extra = {}) => `${path}?${new URLSearchParams({ k: code, ...extra })}`;

  // ---- Kulüp kodu ekranı ----------------------------------------------------
  const lookup = async (wanted) => {
    try {
      return await (await fetch(`/api/clubs/${encodeURIComponent(wanted)}`)).json();
    } catch {
      return { ok: false, notReady: true, error: 'Sunucuya bağlanılamadı, yeniden deneniyor.' };
    }
  };

  /** Uykudan uyanan sunucu kayıtlarını yükleyene kadar bekler. */
  async function lookupWhenReady(wanted, onWait) {
    for (;;) {
      const result = await lookup(wanted);
      if (!result.notReady) return result;
      onWait(result.error);
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }

  function enter(nextCode) {
    remember(nextCode);
    const url = new URL(window.location.href);
    url.searchParams.delete('k');
    window.history.replaceState(null, '', url);
    window.location.reload();
  }

  function openGate({ message = '', isError = false, canCancel = false } = {}) {
    document.getElementById('club-gate')?.remove();
    const gate = document.createElement('div');
    gate.id = 'club-gate';
    gate.className = 'club-gate';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.setAttribute('aria-labelledby', 'club-gate-title');
    gate.innerHTML = `
      <form class="club-gate-card" autocomplete="off">
        <img src="/img/okzar-logo.svg" alt="OKZAR" width="548" height="108">
        <h1 id="club-gate-title">Kulübüne gir</h1>
        <label for="club-code">Kulüp kodu</label>
        <input id="club-code" lang="en" class="input-field" type="text" maxlength="12" placeholder="Örn. KARTAL" autocapitalize="characters" spellcheck="false" required>
        <p class="club-gate-note" role="status"></p>
        <button type="submit" class="btn-primary">Kulübe Gir</button>
        ${canCancel ? '<button type="button" class="btn-secondary">Vazgeç</button>' : ''}
        <a href="/antrenor">Antrenör müsün? Giriş yap ya da kulübünü aç</a>
        <div data-lang-switch></div>
      </form>`;
    document.body.appendChild(gate);
    window.I18n.buildSwitches(gate);
    const input = gate.querySelector('input');
    const note = gate.querySelector('.club-gate-note');
    const submit = gate.querySelector('.btn-primary');
    const say = (text, bad = false) => {
      note.textContent = text;
      note.classList.toggle('bad', bad);
    };
    say(message || 'Kodu antrenöründen al ya da verdiği karekodu telefonunun kamerasıyla okut.', isError);
    gate.querySelector('.btn-secondary')?.addEventListener('click', () => gate.remove());
    gate.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const wanted = clean(input.value);
      if (!wanted) return;
      submit.disabled = true;
      const result = await lookupWhenReady(wanted, (text) => say(text));
      submit.disabled = false;
      if (result.ok) enter(wanted);
      else say(result.error, true);
    });
    input.focus();
    return say;
  }

  // ---- Diğer dosyaların kullandıkları ---------------------------------------
  /** Sayfa açılırken bir kez çağrılır. false dönerse kulüp kodu ekranı açıktır, sayfa başlamaz. */
  async function ready() {
    if (!code) {
      openGate();
      return false;
    }
    if (!isFirst) {
      let say = null;
      const result = await lookupWhenReady(code, (text) => {
        say = say || openGate();
        say(text);
      });
      if (!result.ok) {
        if (result.clubUnknown) remember('');
        openGate({ message: result.error, isError: true });
        return false;
      }
      document.getElementById('club-gate')?.remove();
    }
    remember(code);
    for (const a of document.querySelectorAll('a[data-club-link]')) a.href = link(a.getAttribute('href'));
    return true;
  }

  /** Canlı bağlantı; kulüp kapanırsa kod ekranını açar, sunucu uyanırken yeniden dener. */
  function connect(opts) {
    const socket = window.io(prefix || '/', opts);
    const retry = () => setTimeout(() => socket.connect(), RETRY_MS);
    socket.on('connect_error', (err) => {
      if (err.message === 'club_closed') openGate({ message: 'Bu kulüp şu an kapalı. Antrenörünüze sorun.', isError: true });
      if (!socket.active) retry();
    });
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') retry();
    });
    socket.on('connect', () => document.getElementById('club-gate')?.remove());
    return socket;
  }

  window.Club = {
    code,
    isFirst,
    isManager,
    api,
    key,
    keyOf,
    link,
    ready,
    connect,
    change: () => openGate({ canCancel: true }),
  };
})();
