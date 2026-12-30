/* ==========================================================================
   Atış süresi kumandası: antrenör panelinde, projeksiyonda ve perde sayfasında
   (/sure) aynı düğmeler. Komutları yalnızca antrenör girişi yapmış cihaz verir.
   ========================================================================== */

(function () {
  'use strict';

  const AWAKE_MS = 5000;
  const START_KEY = window.Club.key('okzar_clock_start');

  function read(name) {
    try {
      return localStorage.getItem(name) || sessionStorage.getItem(name) || '';
    } catch {
      return '';
    }
  }

  /** Bu cihazdaki antrenör veya yönetici girişleri */
  const tokens = () => [window.Club.key('msu_damyo_admin_token'), 'okzar_owner_token'].map(read).filter(Boolean);

  function saveStart(payload) {
    try {
      localStorage.setItem(START_KEY, JSON.stringify(payload));
    } catch {
      // gizli sekmede seçim saklanmaz
    }
  }

  /** Sıradaki atış: paneldeki seçim; aynı tür sürüyorsa bir sonraki seri. */
  function nextStart(range) {
    let saved = null;
    try {
      saved = JSON.parse(read(START_KEY) || 'null');
    } catch {
      // bozuk kayıt yok sayılır
    }
    const base = saved || { kind: 'qualification', venue: 'indoor', auto: true, end: 1 };
    return range && range.kind === base.kind ? { ...base, first: undefined, end: Math.min(99, range.end + 1) } : base;
  }

  const button = (action, label, kind = 'btn-secondary') => `<button type="button" class="${kind}" data-clock-admin="${action}">${label}</button>`;

  function buttonsHtml(clock, { phase, index }) {
    const stopAll = button('halt', 'Acil Durdur (5 sinyal)', 'btn-secondary danger');
    if (phase === 'halt') {
      const left = clock.alternate
        ? ''
        : `<select class="input-field" data-clock-left aria-label="Kalan ok sayısı">${Array.from({ length: clock.arrows }, (_, i) => clock.arrows - i).map((n) => `<option value="${n}">${n} ok kaldı</option>`).join('')}</select>`;
      return `${left}${button('resume', 'Devam Et', 'btn-primary')}${button('finish', 'Puanlamaya Geç')}`;
    }
    if (phase === 'prepare') return `${stopAll}${button('finish', 'Atışı Bitir')}`;
    if (phase === 'shoot' || phase === 'warning') {
      const last = clock.segments[index + 1].phase === 'score';
      const label = clock.alternate && !last ? 'Ok Atıldı, Sırayı Geçir' : last ? 'Hat Boşaldı, Puanlama' : 'Hat Boşaldı, Sıradaki Grup';
      return `${button('advance', label, 'btn-primary')}${stopAll}${last ? '' : button('finish', 'Atışı Bitir')}`;
    }
    if (clock?.collecting) {
      const { hold, onBreak, canBreak } = clock.collecting;
      return `${button('next', onBreak ? 'Arayı Atla, Başlat' : 'Hemen Başlat', 'btn-primary')}${canBreak ? button('break', '10 dk Ara Ver') : ''}${button('more', hold ? '1 dk Sonra Başlat' : '+1 dk')}${hold === 'judge' ? '' : button('wait', 'Beklet')}${button('clear', 'Bitir')}`;
    }
    return `${button('start', 'Atışı Başlat', 'btn-primary')}${clock ? button('clear', 'Ekranı Temizle') : ''}`;
  }

  /** Tam ekranda düğmeler gizlidir; dokununca veya fare oynayınca bir süre görünür. */
  function wakeOnTouch(root) {
    let timer = null;
    const wake = () => {
      root.classList.add('remote-awake');
      clearTimeout(timer);
      timer = setTimeout(() => root.classList.remove('remote-awake'), AWAKE_MS);
    };
    // Gizli düğmeye yanlışlıkla basılmasın: ilk dokunuş yalnızca düğmeleri gösterir
    root.addEventListener('click', wake);
    root.addEventListener('mousemove', wake);
    return wake;
  }

  window.ClockRemote = { tokens, saveStart, nextStart, buttonsHtml, wakeOnTouch };
})();
