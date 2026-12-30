/* ==========================================================================
   Kart paylaşma: hikâyenin son sayfasındaki seçici ile rekor veya kemer
   kazanıldığı an kendiliğinden gelen kart aynı parçayı kullanır.
   ========================================================================== */

(function () {
  'use strict';

  const { icon } = window.UI;
  const $ = (id) => document.getElementById(id);
  const PREVIEW_W = 720;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const S = { opts: null, current: null, request: 0, returnFocus: null };
  const isOpen = () => !$('card-moment').classList.contains('hidden');
  const disciplineName = (id) => S.opts.getDisciplines()[id]?.shortName || '';

  /**
   * Kartları kutuya yerleştirir; ilk kart kendiliğinden oynar.
   * @param {HTMLElement} root
   * @param {{ cards: object[], totals: object, kicker: string }} data
   * @returns {{ destroy: () => void }}
   */
  function mount(root, { cards, totals, kicker }) {
    const V = { at: 0, scene: null, image: null, video: null, abort: null, frame: 0, run: 0 };
    const tier = (card) => window.StoryCards.TIERS[card.tier].name;
    const label = (card) => window.StoryCards.contentOf(card, disciplineName).label;
    root.innerHTML = `
      ${cards.length > 1 ? `<div class="sk-picker" role="group" aria-label="Kartını seç">${cards.map((c, i) => `<button type="button" class="sk-chip tier-${c.tier}" data-sk="pick" data-i="${i}" aria-pressed="false"><small>${tier(c)}</small><span>${label(c)}</span></button>`).join('')}</div>` : ''}
      <button type="button" class="sk-preview" data-sk="replay" aria-label="Kartı yeniden oynat"><canvas></canvas></button>
      <div class="sk-actions">
        <button type="button" class="btn-primary btn-hero sk-video hidden" data-sk="video"></button>
        <button type="button" class="btn-primary btn-hero sk-image" data-sk="image" disabled>${icon('share')} Görseli Paylaş</button>
      </div>`;
    const canvas = root.querySelector('canvas');
    const videoBtn = root.querySelector('.sk-video');
    const imageBtn = root.querySelector('.sk-image');
    const { paint } = window.StoryCards.surface(PREVIEW_W, canvas);

    function play() {
      cancelAnimationFrame(V.frame);
      const { end } = window.StoryCards.T;
      const { scene } = V;
      if (!scene) return;
      if (reducedMotion.matches) return void paint(scene, end);
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(end, Math.max(0, now - start) / 1000);
        paint(scene, t);
        if (t < end) V.frame = requestAnimationFrame(step);
      };
      V.frame = requestAnimationFrame(step);
    }

    const videoText = (text, isBusy = false) => {
      videoBtn.innerHTML = text;
      videoBtn.classList.toggle('busy', isBusy);
    };

    function stopVideo() {
      V.abort?.abort();
      V.abort = null;
      V.video = null;
      videoText(`${icon('screen')} Video Yap`);
    }

    async function pick(index) {
      const run = (V.run += 1);
      V.at = index;
      V.scene = null;
      V.image = null;
      stopVideo();
      imageBtn.disabled = true;
      for (const chip of root.querySelectorAll('.sk-chip')) {
        const isOn = Number(chip.dataset.i) === index;
        chip.setAttribute('aria-pressed', String(isOn));
        if (isOn) chip.scrollIntoView({ block: 'nearest', inline: 'center' });
      }
      try {
        const scene = await window.StoryCards.scene({ card: cards[index], totals, kicker, name: S.opts.getName(), club: S.opts.getClubName(), disciplineName });
        if (run !== V.run) return;
        V.scene = scene;
        // Paylaşım penceresi dokunuştan hemen sonra açılmalı, bu yüzden görsel önceden hazırlanır
        V.image = window.StoryCards.still(scene);
        await V.image;
        if (run !== V.run) return;
        imageBtn.disabled = false;
        play();
      } catch {
        if (run === V.run) S.opts.showToast('Kart hazırlanamadı. Bağlantını kontrol edip yeniden dene.', 'error');
      }
    }

    async function makeVideo() {
      if (V.video) return window.Poster.share(videoBtn, async () => V.video, 'okzar-kartim.mp4', S.opts.showToast);
      if (V.abort || !V.scene) return;
      const abort = (V.abort = new AbortController());
      cancelAnimationFrame(V.frame);
      paint(V.scene, window.StoryCards.T.end);
      videoText('Hazırlanıyor %0', true);
      try {
        const blob = await window.CardVideo.make(V.scene, { signal: abort.signal, onProgress: (p) => videoText(`Hazırlanıyor %${Math.round(p * 100)}`, true) });
        if (V.abort !== abort) return;
        V.video = blob;
        videoText(`${icon('share')} Videoyu Paylaş`);
      } catch (err) {
        if (V.abort !== abort) return;
        stopVideo();
        if (err.name !== 'AbortError') S.opts.showToast('Video hazırlanamadı. Görseli paylaşabilirsin.', 'error');
      } finally {
        if (V.abort === abort) V.abort = null;
      }
    }

    const ACTIONS = {
      pick: (btn) => pick(Number(btn.dataset.i)),
      replay: () => !V.abort && play(),
      image: () => window.Poster.share(imageBtn, () => V.image, 'okzar-kartim.jpg', S.opts.showToast),
      video: makeVideo,
    };
    const onClick = (e) => {
      const btn = e.target.closest('[data-sk]');
      if (!btn) return;
      if (btn.dataset.sk !== 'replay') window.ArcherySound.playClick();
      ACTIONS[btn.dataset.sk](btn);
    };
    root.addEventListener('click', onClick);
    window.CardVideo.supported().then((list) => {
      videoBtn.classList.toggle('hidden', !list.length);
      imageBtn.classList.toggle('btn-hero', !list.length);
      imageBtn.classList.toggle('btn-primary', !list.length);
      imageBtn.classList.toggle('btn-secondary', Boolean(list.length));
    });
    pick(0);
    return {
      destroy() {
        V.run += 1;
        stopVideo();
        cancelAnimationFrame(V.frame);
        root.removeEventListener('click', onClick);
      },
    };
  }

  // ==========================================================================
  // O AN GELEN KART
  // ==========================================================================
  const HEADS = { record: 'Yeni rekor!', belt: 'Altın Kemer sende!' };

  function open(moment) {
    S.returnFocus = document.activeElement;
    $('card-moment-title').textContent = HEADS[moment.card.kind];
    $('card-moment').classList.remove('hidden');
    S.current?.destroy();
    S.current = mount($('card-moment-body'), { cards: [moment.card], totals: moment.totals, kicker: new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' }) });
    $('card-moment-close').focus({ preventScroll: true });
  }

  function close() {
    S.current?.destroy();
    S.current = null;
    $('card-moment').classList.add('hidden');
    $('card-moment-body').replaceChildren();
    S.returnFocus?.focus?.({ preventScroll: true });
  }

  /**
   * Rekor ya da kemer varsa kutuya kart düğmesini koyar, istenirse kartı hemen açar.
   * @param {{ session?: string, belt?: string }} query
   * @param {HTMLElement} box  ekran değişirse kutu sayfadan kalkar ve kart gelmez
   * @param {{ openNow?: boolean }} [options]
   */
  async function offer(query, box, { openNow = false } = {}) {
    if (!box || !S.opts.isSignedIn()) return;
    let moment = null;
    try {
      ({ moment } = await window.ArcheryProfile.getMoment(query));
    } catch {
      return; // kart bir ek; gelmezse sonuç ekranı olduğu gibi kalır
    }
    if (!moment || !box.isConnected) return;
    box.innerHTML = `<button type="button" class="sk-offer"><span><strong>${HEADS[moment.card.kind]}</strong><small>Kartın hazır, paylaş</small></span>${icon('share')}</button>`;
    box.querySelector('button').addEventListener('click', () => open(moment));
    if (openNow && box.offsetParent) open(moment);
  }

  /** @param {{ showToast: Function, getDisciplines: () => object, getName: () => string, getClubName: () => string, isSignedIn: () => boolean }} opts */
  function init(opts) {
    S.opts = opts;
    $('card-moment-close').addEventListener('click', close);
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || !isOpen()) return;
        e.stopPropagation();
        close();
      },
      true
    );
  }

  window.StoryShare = { init, mount, offer };
})();
