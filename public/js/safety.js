/* ==========================================================================
   Güvenlik: sporcuyu şikâyet etme, engelleme ve iletişim adresi.
   Engellenen sporcunun adı ve fotoğrafı bu telefonda gizlenir; sırası ve puanı
   değişmez. Kişiler sunucunun verdiği "ref" ile tanınır (lib/safety.js).
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, avatarHtml, icon } = window.UI;
  const $ = (id) => document.getElementById(id);
  const HIDDEN = 'Engellenen sporcu';
  const KINDS = [
    ['photo', 'Uygunsuz fotoğraf'],
    ['name', 'Uygunsuz ad veya metin'],
    ['behavior', 'Rahatsız edici davranış'],
    ['impersonation', 'Başkasının yerine geçiyor'],
  ];
  const S = { opts: null, socket: null, me: '', blocked: [], people: new Map(), feeds: {}, ref: null, returnFocus: null };

  const isBlocked = (ref) => S.blocked.some((b) => b.ref === ref);
  const isOpen = () => !$('safety').classList.contains('hidden');

  // ---- Engellenenleri gizleme ----------------------------------------------
  /** Gelen veride ref taşıyan kişileri tanır, engellenenlerin adını ve fotoğrafını çıkarır. */
  function mask(value) {
    if (Array.isArray(value)) return value.map(mask);
    if (!value || typeof value !== 'object') return value;
    const copy = {};
    for (const key of Object.keys(value)) copy[key] = mask(value[key]);
    if (!copy.ref || !copy.name) return copy;
    S.people.set(copy.ref, { name: copy.name, photo: copy.photo || S.people.get(copy.ref)?.photo });
    return isBlocked(copy.ref) ? { ...copy, name: HIDDEN, rankTitle: '', photo: undefined, blocked: true } : copy;
  }

  /** Veriyi gizleyerek verir; engel listesi değişince aynı veriyi yeniden verir. */
  function feed(kind, data, apply) {
    S.feeds[kind] = { data, apply };
    apply(mask(data));
  }

  function receive({ me = '', blocked }) {
    const before = S.blocked.map((b) => b.ref).join();
    S.me = me;
    S.blocked = blocked;
    if (before !== blocked.map((b) => b.ref).join()) for (const { data, apply } of Object.values(S.feeds)) apply(mask(data));
    if (isOpen() && !S.ref) render();
  }

  // ---- Düğmeler -------------------------------------------------------------
  const canOpen = (r) => Boolean(r.ref) && r.ref !== S.me && !r.blocked;

  /** Sporcunun yanındaki küçük düğme; kendisi ve engellenenler için çıkmaz. */
  const buttonHtml = (r) =>
    canOpen(r) ? `<button type="button" class="person-more" data-safety="person" data-ref="${escapeHtml(r.ref)}" aria-label="Şikâyet et veya engelle">${icon('more')}</button>` : '';

  // ---- Ekran ----------------------------------------------------------------
  function homeHtml() {
    const email = window.OKZAR_SITE?.contact;
    return `
      <section class="panel-card">
        <h3>Kurallar</h3>
        <p>Küfür, hakaret, nefret sözü, cinsel içerik ve başkasının fotoğrafını kullanmak yasaktır. Şikâyet edilen içerik incelenir ve uygunsuzsa kaldırılır.</p>
        <p>${window.Club.isSolo ? 'Bir sporcuyu şikâyet etmek veya engellemek için düello listesinde adının yanındaki' : 'Bir sporcuyu şikâyet etmek veya engellemek için sıralamada ya da düello listesinde adının yanındaki'} ${icon('more')} düğmesine bas.</p>
      </section>
      <section class="panel-card">
        <h3>Engellediklerin</h3>
        ${
          S.blocked.length
            ? `<ul class="safety-blocked">${S.blocked
                .map((b) => `<li><strong translate="no">${escapeHtml(b.name)}</strong><button type="button" class="btn-secondary" data-safety="unblock" data-ref="${escapeHtml(b.ref)}">Engeli Kaldır</button></li>`)
                .join('')}</ul>`
            : '<p>Kimseyi engellemedin.</p>'
        }
      </section>
      <section class="panel-card">
        <h3>Bilgilerin</h3>
        <p>Hesabını Profilim bölümünün altındaki "Hesabımı sil" ile silebilirsin.</p>
        <nav class="legal-links" aria-label="Yasal metinler"><a href="/gizlilik" target="_blank">Gizlilik</a> <a href="/kvkk" target="_blank">KVKK</a> <a href="/acik-riza" target="_blank">Açık rıza metinleri</a></nav>
      </section>
      ${
        email
          ? `<section class="panel-card"><h3>İletişim</h3><p>Soru, şikâyet ve önerilerin için bize yaz.</p><a class="btn-secondary safety-mail" href="mailto:${escapeHtml(email)}" translate="no">${escapeHtml(email)}</a></section>`
          : ''
      }`;
  }

  function personHtml(ref) {
    const { name, photo } = S.people.get(ref);
    return `
      <div class="safety-person">
        <span class="photo-thumb" aria-hidden="true">${avatarHtml(name, photo)}</span>
        <h3 translate="no">${escapeHtml(name)}</h3>
      </div>
      <form id="safety-form" class="panel-card">
        <fieldset>
          <legend>Neyi şikâyet ediyorsun?</legend>
          ${KINDS.filter(([kind]) => kind !== 'photo' || photo)
            .map(([kind, label]) => `<label class="safety-choice"><input type="radio" name="kind" value="${kind}" required><span>${label}</span></label>`)
            .join('')}
        </fieldset>
        <label class="form-section-label" for="safety-note">Açıklama (isteğe bağlı)</label>
        <textarea id="safety-note" name="note" class="input-field" rows="3" maxlength="300"></textarea>
        <label class="safety-choice"><input type="checkbox" name="block" checked><span>Bu sporcuyu engelle</span></label>
        <p class="safety-hint">${window.Club.isSolo ? 'Şikâyetini yönetici görür. Şikâyet ettiğin kişiye adın söylenmez.' : 'Şikâyetini antrenör ve yönetici görür. Şikâyet ettiğin kişiye adın söylenmez.'}</p>
        <button type="submit" class="btn-primary">Şikâyeti Gönder</button>
      </form>
      <section class="panel-card">
        <h3>Yalnızca engelle</h3>
        <p>Birbirinize düello daveti gönderemezsiniz. Adını ve fotoğrafını görmezsin. Engellediğin ona söylenmez.</p>
        <button type="button" class="btn-secondary" data-safety="block" data-ref="${escapeHtml(ref)}">Engelle</button>
      </section>`;
  }

  function render() {
    $('safety-title').textContent = S.ref ? 'Şikâyet et veya engelle' : 'Güvenlik ve İletişim';
    $('safety-body').innerHTML = S.ref ? personHtml(S.ref) : homeHtml();
  }

  function open(ref = null) {
    if (ref && !S.people.has(ref)) return;
    if (!isOpen()) S.returnFocus = document.activeElement;
    S.ref = ref;
    render();
    $('safety').classList.remove('hidden');
    $('safety').scrollTop = 0;
    $('safety-close').focus({ preventScroll: true });
  }

  function close() {
    $('safety').classList.add('hidden');
    S.ref = null;
    if (S.returnFocus?.isConnected) S.returnFocus.focus({ preventScroll: true });
  }

  // ---- İşlemler -------------------------------------------------------------
  function send(btn, event, payload, message, onDone) {
    if (!S.socket?.connected) {
      S.opts.showToast('Bağlantı yok. İnternet gelince tekrar dene.', 'error');
      return;
    }
    btn.disabled = true;
    S.socket.timeout(8000).emit(event, { ...payload, ...S.opts.ownershipProof() }, (err, res) => {
      btn.disabled = false;
      if (err || !res?.ok) {
        S.opts.showToast(res?.error || 'Yanıt alınamadı. Tekrar deneyin.', 'error');
        return;
      }
      S.opts.showToast(message, 'success');
      onDone?.();
    });
  }

  const ACTIONS = {
    open: () => open(),
    close,
    person: (btn) => open(btn.dataset.ref),
    block: (btn) => send(btn, 'safety:block', { ref: btn.dataset.ref }, 'Sporcu engellendi.', close),
    unblock: (btn) => send(btn, 'safety:unblock', { ref: btn.dataset.ref }, 'Engel kaldırıldı.'),
  };

  /** Kart açılınca veya profil değişince liste yenilenir. */
  function sync() {
    if (S.socket?.connected) S.socket.emit('safety:subscribe', S.opts.ownershipProof());
  }

  /** @param {{ showToast: Function, ownershipProof: () => object }} opts */
  function init(opts) {
    S.opts = opts;
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-safety]');
      if (!btn) return;
      window.ArcherySound.playClick();
      ACTIONS[btn.dataset.safety](btn);
    });
    $('safety-body').addEventListener('submit', (e) => {
      e.preventDefault();
      const form = new FormData(e.target);
      const payload = { ref: S.ref, kind: form.get('kind'), note: form.get('note'), block: form.get('block') === 'on' };
      send(e.target.querySelector('[type="submit"]'), 'safety:report', payload, payload.block ? 'Şikâyetin gönderildi, sporcu engellendi.' : 'Şikâyetin gönderildi.', close);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !isOpen()) return;
      e.stopImmediatePropagation(); // alttaki pencere açık kalsın
      close();
    }, true);
  }

  function listen(socket) {
    S.socket = socket;
    socket.on('connect', sync);
    socket.on('safety:mine', receive);
  }

  window.Safety = { init, listen, sync, feed, mask, canOpen, buttonHtml };
})();
