/* ==========================================================================
   Kulüp seçimi: bu cihaz hangi kulüpte? Diğer dosyalar adresleri, canlı
   bağlantıyı ve telefonda saklananları buradan alır; böylece iki kulübün
   oturumu aynı telefonda karışmaz.
   ========================================================================== */

(function () {
  'use strict';

  const CLUB_KEY = 'okzar_club_v1';
  const PROFILE_KEY = 'msu_damyo_profile_token_v1';
  const RETRY_MS = 3000;
  const SLOW_MS = 4000; // uykudaki sunucunun uyanması bir dakikayı bulabilir; bu süreden sonra bekleme nedeni yazılır
  const WAKING = 'Sunucu uyanıyor, bekle...';
  // Kulüp ayrımından önce bu telefonda açılmış kayıtlar ilk kulübündür
  const OLD_KEYS = ['msu_damyo_archery_session_v1', PROFILE_KEY, 'msu_damyo_admin_token'];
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
  const canSignIn = window.location.pathname === '/';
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
  const isSolo = code === Site.soloCode; // kulübü olmayan Bireysel Okçu
  document.documentElement.classList.toggle('solo', isSolo);
  const prefix = isFirst || !code ? '' : `/k/${code}`;

  // Mağaza uygulamasında sayfa telefonun içinden açılır; sunucunun adresi ayrıca verilir
  const origin = Site.origin || '';
  const api = (path) => (path.startsWith('/api/') ? origin + prefix + path : path);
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

  /** Yanıt gecikirse sporcu boş ekrana bakmasın. */
  async function sayIfSlow(promise, onWait) {
    const timer = setTimeout(() => onWait(WAKING), SLOW_MS);
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Uykudan uyanan sunucu kayıtlarını yükleyene kadar bekler. */
  async function lookupWhenReady(wanted, onWait) {
    for (;;) {
      const result = await sayIfSlow(lookup(wanted), onWait);
      if (!result.notReady) return result;
      onWait(result.error);
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }

  /** Kayıtlı sporcunun kulübünü kullanıcı adı ve şifresiyle bulur. */
  async function signInAnywhere(username, password, onWait) {
    for (;;) {
      let result;
      try {
        const resp = await sayIfSlow(
          fetch('/api/athlete/find-club', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password }),
          }),
          onWait
        );
        result = await resp.json();
      } catch {
        return { ok: false, error: 'Sunucuya bağlanılamadı. Lütfen tekrar deneyin.' };
      }
      if (!result.notReady) return result;
      onWait(result.error);
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }

  /** Başka kulübe (veya bireysel alana) bu oturumla geçer. */
  function enterWithToken(nextCode, token) {
    const name = keyOf(nextCode, PROFILE_KEY);
    for (const s of stores()) s.removeItem(name);
    window.localStorage.setItem(name, token);
    enter(nextCode);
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
      <div class="club-gate-card">
        <img src="/img/okzar-logo.svg" alt="OKZAR" width="548" height="108">
        ${canSignIn && !isSolo ? `<section class="solo-start">
          <h1 id="club-gate-title">Bireysel Okçu</h1>
          <p>Kulüp kodu ve onay gerekmez. Puanını gir, atışlarını analiz et, arkadaşınla düello yap.</p>
          <button type="button" class="btn-primary" data-solo>Hemen Başla</button>
        </section>
        <h2>Kulübün var mı?</h2>` : '<h1 id="club-gate-title">Kulübüne gir</h1>'}
        ${canSignIn ? `<div class="mode-switch-bar">
          <button type="button" class="mode-switch-btn active" data-way="code">Kulüp koduyla</button>
          <button type="button" class="mode-switch-btn" data-way="login">Kayıtlı sporcuyum</button>
        </div>` : ''}
      <form data-way="code" autocomplete="off">
        <label for="club-code">Kulüp kodu</label>
        <input id="club-code" lang="en" class="input-field" type="text" maxlength="12" placeholder="Örn. KARTAL" autocapitalize="characters" spellcheck="false" required>
        <button type="submit" class="btn-primary">Kulübe Gir</button>
        <button type="button" class="btn-secondary app-only" data-scan-qr>Karekod Okut</button>
      </form>
      <form data-way="login" class="hidden">
        <label for="club-username">Kullanıcı adı</label>
        <input id="club-username" class="input-field" type="text" maxlength="24" autocapitalize="none" autocomplete="username" spellcheck="false" required>
        <label for="club-password">Şifre</label>
        <input id="club-password" class="input-field" type="password" autocomplete="current-password" required>
        <button type="button" class="forgot-btn">Şifremi unuttum</button>
        <button type="submit" class="btn-primary">Giriş Yap</button>
      </form>
        <p class="club-gate-note" role="status"></p>
        <div class="club-gate-found"></div>
        ${canCancel ? '<button type="button" class="btn-secondary" data-cancel>Vazgeç</button>' : ''}
        <a href="/antrenor">Antrenör müsün? Giriş yap ya da kulübünü aç</a>
        <div data-lang-switch></div>
      </div>`;
    document.body.appendChild(gate);
    window.I18n.buildSwitches(gate);
    const input = gate.querySelector('input');
    const forms = gate.querySelectorAll('form');
    const found = gate.querySelector('.club-gate-found');
    const note = gate.querySelector('.club-gate-note');
    const submit = gate.querySelector('form .btn-primary');
    gate.querySelector('[data-solo]')?.addEventListener('click', () => enter(Site.soloCode));
    const say = (text, bad = false) => {
      note.textContent = text;
      note.classList.toggle('bad', bad);
    };
    const showWay = (way) => {
      found.replaceChildren();
      for (const el of gate.querySelectorAll('[data-way]')) {
        if (el.tagName === 'FORM') el.classList.toggle('hidden', el.dataset.way !== way);
        else el.classList.toggle('active', el.dataset.way === way);
      }
      say(way === 'code' ? 'Kodu antrenöründen al ya da verdiği karekodu telefonunun kamerasıyla okut.' : 'Kulübün kendiliğinden bulunur, kod yazman gerekmez.');
      if (isOpen) gate.querySelector(`form[data-way="${way}"] input`).focus();
    };
    let isOpen = false; // açılışta klavye "Hemen Başla" düğmesini örtmesin
    for (const btn of gate.querySelectorAll('.mode-switch-btn')) btn.addEventListener('click', () => showWay(btn.dataset.way));
    showWay('code');
    isOpen = true;
    if (message) say(message, isError);
    gate.querySelector('[data-cancel]')?.addEventListener('click', () => gate.remove());
    forms[0].addEventListener('submit', async (e) => {
      e.preventDefault();
      const wanted = clean(input.value);
      if (!wanted) return;
      submit.disabled = true;
      const result = await lookupWhenReady(wanted, (text) => say(text));
      submit.disabled = false;
      if (result.ok) enter(wanted);
      else say(result.error, true);
    });

    forms[1].querySelector('.forgot-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const username = gate.querySelector('#club-username');
      if (!username.value.trim()) {
        say('Önce kullanıcı adını yaz, sonra "Şifremi unuttum" düğmesine bas.', true);
        return username.focus();
      }
      if (!window.confirm('Şifreni sıfırlaması için antrenörüne haber verilsin mi?')) return null;
      btn.disabled = true;
      try {
        const resp = await fetch('/api/athlete/forgot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: username.value }),
        });
        const result = await resp.json();
        say(result.ok ? 'Antrenörüne haber verildi. Sana vereceği geçici şifreyle gir, sonra Profilim bölümünden değiştir.' : result.error, !result.ok);
      } catch {
        say('Sunucuya bağlanılamadı. Lütfen tekrar deneyin.', true);
      } finally {
        btn.disabled = false;
      }
      return null;
    });

    const enterSignedIn = (club) => enterWithToken(club.code, club.token);
    forms[1].addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = forms[1].querySelector('.btn-primary');
      btn.disabled = true;
      found.replaceChildren();
      const result = await signInAnywhere(gate.querySelector('#club-username').value, gate.querySelector('#club-password').value, say);
      btn.disabled = false;
      if (!result.ok) return say(result.error, true);
      if (result.clubs.length === 1) return enterSignedIn(result.clubs[0]);
      say('Birden çok kaydın var. Hangisine gireceksin?');
      for (const club of result.clubs) {
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'btn-secondary';
        pick.translate = false;
        pick.textContent = club.name;
        pick.addEventListener('click', () => enterSignedIn(club));
        found.append(pick);
      }
    });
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
    for (const a of document.querySelectorAll('a[data-club-link]')) if (!isSolo) a.href = link(a.getAttribute('href'));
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
    origin: origin || window.location.origin,
    isFirst,
    isSolo,
    soloCode: Site.soloCode,
    isManager,
    api,
    key,
    keyOf,
    link,
    ready,
    connect,
    enter,
    enterWithToken,
    change: () => openGate({ canCancel: true }),
  };
})();
