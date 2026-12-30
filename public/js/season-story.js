/* ==========================================================================
   Sezon Hikâyesi: dokunarak ilerleyen kısa sezon özeti ve paylaşım kartları.
   Hesap sunucudadır (lib/season-story.js); verisi olmayan sayfa hiç çıkmaz.
   Rakibin adı yalnızca ekranda görünür, paylaşılan karta yazılmaz.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, countTo } = window.UI;
  const $ = (id) => document.getElementById(id);
  const AWARDS = { bestEnd: 'En iyi seri', improved: 'En çok gelişen', duels: 'En çok düello kazanan' };
  const BOWS = { R: 'Klasik Yay', C: 'Makaralı Yay' };

  const S = { opts: null, name: '', seasons: [], story: null, slides: [], at: 0, cards: null, request: 0, returnFocus: null };

  const isOpen = () => !$('season-story').classList.contains('hidden');
  const disciplineName = (id) => S.opts.getDisciplines()[id]?.shortName || '';
  const number = (n) => n.toLocaleString('tr-TR');
  const date = (day, options = { day: 'numeric', month: 'long' }) => new Date(`${day}T12:00:00Z`).toLocaleDateString('tr-TR', { ...options, timeZone: 'Europe/Istanbul' });
  const weekDate = (ms) => new Date(ms + 24 * 60 * 60 * 1000).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'Europe/Istanbul' });

  const statsHtml = (list) => `<dl class="ss-stats">${list.map(([label, value]) => `<div><dd>${value}</dd><dt>${label}</dt></div>`).join('')}</dl>`;
  const bigHtml = (value, after = '') => `<p class="ss-big"><strong>${value}</strong>${after ? `<span>${after}</span>` : ''}</p>`;
  /** Sayarak gelen büyük sayı */
  const countHtml = (value, after) => bigHtml(`<i data-count="${value}">0</i>`, after);

  // ==========================================================================
  // SAYFALAR
  // ==========================================================================
  function coverSlide({ season, asOf }) {
    const others = S.seasons.filter((s) => s.id !== season.id);
    return `
      <p class="ss-kicker">${escapeHtml(season.name)}</p>
      <h2 translate="no">${escapeHtml(S.name)}</h2>
      <p class="ss-lead">${season.isOver ? 'Sezonun bitti. İşte hikâyen.' : `Sezon sürüyor. Bu, ${date(asOf)} gününe kadarki hikâyen.`}</p>
      ${others.length ? `<div class="ss-seasons">${others.map((s) => `<button type="button" class="btn-secondary" data-ss="season" data-id="${escapeHtml(s.id)}">${escapeHtml(s.name)}</button>`).join('')}</div>` : ''}`;
  }

  function arrowsSlide({ totals }) {
    return `
      <p class="ss-kicker">Emeğin</p>
      ${countHtml(totals.arrows, 'ok attın')}
      <p class="ss-lead">${totals.days} ayrı günde yayını eline aldın.</p>
      ${statsHtml([
        ['Oturum', totals.sessions],
        ['Müsabaka', totals.competitions],
        ['Ok ort.', totals.average.toFixed(2)],
        ['Sarı isabet', `%${totals.yellowPercent}`],
        ['10+X', number(totals.tensAndXs)],
        ['X', number(totals.xs)],
      ])}`;
  }

  function recordsSlide({ rounds, bestEnd, perfectEnds }) {
    if (!bestEnd) return '';
    const [round, ...rest] = rounds;
    const beaten = round && round.previousBest !== null ? round.score - round.previousBest : 0;
    const stats = [];
    if (round) stats.push([`En iyi seri (${bestEnd.arrows} ok)`, bestEnd.total]);
    if (perfectEnds) stats.push(['Kusursuz seri', perfectEnds]);
    for (const r of rest) stats.push([escapeHtml(disciplineName(r.disciplineId)), `${r.score}<small>/${r.maxScore}</small>`]);
    return `
      <p class="ss-kicker">${round ? 'En iyi turun' : 'En iyi serin'}</p>
      ${round ? countHtml(round.score, `/ ${round.maxScore}`) : countHtml(bestEnd.total, `/ ${bestEnd.arrows * 10}`)}
      <p class="ss-lead">${round ? `${escapeHtml(disciplineName(round.disciplineId))}, ${date(round.day)}` : escapeHtml(disciplineName(bestEnd.disciplineId))}</p>
      ${beaten > 0 ? `<p class="ss-ribbon">Önceki sezonların rekorunu ${beaten} puan geçtin</p>` : ''}
      ${stats.length ? statsHtml(stats) : ''}`;
  }

  /** Haftalık ok ortalaması; ilk ve son hafta yazıyla da görünür */
  function chartSvg(weeks) {
    const values = weeks.map((w) => w.average);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const x = (i) => 28 + (i * 304) / (weeks.length - 1);
    const y = (v) => 130 - ((v - low) / (high - low || 1)) * 88;
    const points = weeks.map((w, i) => `${x(i).toFixed(1)},${y(w.average).toFixed(1)}`);
    const label = (i, anchor) => `
      <text x="${x(i)}" y="${y(values[i]) - 14}" text-anchor="${anchor}" class="ss-value">${values[i].toFixed(2)}</text>
      <text x="${x(i)}" y="166" text-anchor="${anchor}">${weekDate(weeks[i].start)}</text>`;
    return `
      <svg class="ss-chart" viewBox="0 0 360 174" role="img" aria-label="Haftalık ok ortalaması">
        <path class="ss-area" d="M${points[0]}L${points.join('L')}L332,146L28,146Z"/>
        <polyline points="${points.join(' ')}" pathLength="1"/>
        ${points.map((p, i) => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="${i === points.length - 1 ? 7 : 4}"/>`).join('')}
        ${label(0, 'start')}${label(weeks.length - 1, 'end')}
      </svg>`;
  }

  function trendSlide({ trend }) {
    if (!trend) return '';
    const isUp = trend.gain > 0;
    return `
      <p class="ss-kicker">Gelişimin</p>
      ${isUp ? bigHtml(`+${trend.gain.toFixed(2)}`, 'ok ortalaması') : bigHtml(trend.after.toFixed(2), 'son ok ortalaman')}
      <p class="ss-lead">${isUp ? `Sezona ${trend.before.toFixed(2)} ile başladın, şimdi ${trend.after.toFixed(2)} atıyorsun.` : `Sezona ${trend.before.toFixed(2)} ile başlamıştın.`}</p>
      ${chartSvg(trend.weeks)}
      <p class="ss-note">${escapeHtml(disciplineName(trend.disciplineId))}, haftalık ok ortalaması</p>`;
  }

  function duelsSlide({ duels }) {
    if (!duels) return '';
    const { rival } = duels;
    return `
      <p class="ss-kicker">Düelloların</p>
      ${countHtml(duels.wins, 'galibiyet')}
      <p class="ss-lead">${duels.wins + duels.losses} düello bitirdin, ${duels.losses} kez yenildin.</p>
      ${rival ? `<div class="ss-rival"><small>En çok karşılaştığın rakip</small><strong translate="no">${escapeHtml(rival.name)}</strong><b>${rival.wins} - ${rival.losses}</b></div>` : ''}
      <p class="ss-note">Kayıtlı sporcularla sonuna kadar oynanan düellolar sayılır.</p>`;
  }

  function trophiesSlide({ belts, awards }) {
    if (!belts.length && !awards.length) return '';
    return `
      <p class="ss-kicker">Ödüllerin</p>
      ${belts
        .map((b) => `<div class="ss-belt">${window.Honors.beltArt(b.bow)}<strong>Altın Kemer</strong><span>${BOWS[b.bow]}, ${b.won} kez kazandın</span>${b.holds ? '<p class="ss-ribbon">Kemer hâlâ sende</p>' : ''}</div>`)
        .join('')}
      ${awards.length ? `<h3>Haftanın Okçusu</h3>${statsHtml(awards.map((a) => [AWARDS[a.kind], `${a.count} kez`]))}` : ''}`;
  }

  /** Kazanılan unvanlar yanar, kalanlar nasıl kazanıldığını söyler */
  function titlesSlide({ titles }) {
    const { TITLES } = window.StoryCards;
    const [main] = titles;
    const emblem = (id, isEarned) => `<svg viewBox="0 0 100 100" aria-hidden="true" style="color:${isEarned ? TITLES[id].color : '#64718d'}"><path d="${TITLES[id].path}"/></svg>`;
    const earned = new Set(titles.map((t) => t.id));
    const rest = Object.keys(TITLES).filter((id) => id !== main?.id).sort((a, b) => earned.has(b) - earned.has(a));
    return `
      <p class="ss-kicker">Okçu kimliğin</p>
      ${main ? `<div class="ss-title">${emblem(main.id, true)}<h2>${TITLES[main.id].name}</h2></div><p class="ss-lead">${TITLES[main.id].why(main.values)}</p>` : '<h2>Unvanını bekliyor</h2><p class="ss-lead">Unvanlar yalnızca kendi atışlarından çıkar.</p>'}
      <ul class="ss-title-list">${rest
        .map((id) => `<li class="${earned.has(id) ? 'earned' : ''}">${emblem(id, earned.has(id))}<span><strong>${TITLES[id].name}</strong><small>${earned.has(id) ? 'Kazandın' : TITLES[id].how}</small></span></li>`)
        .join('')}</ul>`;
  }

  function shareSlide({ canShare }) {
    return canShare ? '<div id="ss-cards" class="ss-cards"></div>' : '<p class="pen-note">Cezan kapanınca hikâyeni paylaşabilirsin.</p>';
  }

  // ==========================================================================
  // GEZİNME
  // ==========================================================================
  function dropCards() {
    S.cards?.destroy();
    S.cards = null;
  }

  function show(index) {
    dropCards();
    S.at = Math.max(0, Math.min(S.slides.length - 1, index));
    const [kind, html] = S.slides[S.at];
    const isLast = S.at === S.slides.length - 1;
    $('ss-bars').innerHTML = S.slides.map((_, i) => `<i class="${i <= S.at ? 'on' : ''}"></i>`).join('');
    $('ss-bars').setAttribute('aria-label', `Sayfa ${S.at + 1} / ${S.slides.length}`);
    $('ss-stage').className = `ss-stage ss-${kind}`;
    $('ss-stage').innerHTML = `<div class="ss-slide">${html}</div>`;
    $('ss-stage').scrollTop = 0;
    $('ss-prev').disabled = S.at === 0;
    $('ss-next').innerHTML = isLast ? 'Bitir' : `Devam ${icon('next')}`;
    for (const el of $('ss-stage').querySelectorAll('[data-count]')) {
      el.dataset.value = 0;
      countTo(el, Number(el.dataset.count));
    }
    if ($('ss-cards')) S.cards = window.StoryShare.mount($('ss-cards'), { cards: S.story.cards, totals: S.story.totals, kicker: S.story.season.name });
  }

  const next = () => (S.at === S.slides.length - 1 ? close() : show(S.at + 1));

  function message(html) {
    S.slides = [];
    $('ss-bars').innerHTML = '';
    $('ss-stage').className = 'ss-stage ss-message';
    $('ss-stage').innerHTML = `<div class="ss-slide">${html}</div>`;
  }

  async function load(seasonId = '') {
    const request = (S.request += 1);
    dropCards();
    S.story = null;
    $('season-story').classList.add('loading');
    message('<p class="ss-lead">Hikâyen hazırlanıyor...</p>');
    try {
      const data = await window.ArcheryProfile.getSeason(seasonId);
      if (request !== S.request) return;
      S.seasons = data.seasons;
      S.story = data.story;
      if (!data.story) {
        message('<p class="ss-lead">Hikâyen ilk kayıtlı serinle başlayacak. Profilinle birkaç ok at, sonra buraya dön.</p>');
        return;
      }
      const makers = { cover: coverSlide, arrows: arrowsSlide, records: recordsSlide, trend: trendSlide, duels: duelsSlide, trophies: trophiesSlide, titles: titlesSlide, share: shareSlide };
      S.slides = Object.entries(makers).map(([kind, make]) => [kind, make(data.story)]).filter(([, html]) => html);
      $('season-story').classList.remove('loading');
      show(0);
      $('ss-next').focus({ preventScroll: true });
    } catch (err) {
      if (request !== S.request) return;
      message(`<p class="ss-lead">${escapeHtml(err.message)}</p><button type="button" class="btn-secondary" data-ss="retry">Tekrar Dene</button>`);
    }
  }

  function open() {
    S.returnFocus = document.activeElement;
    S.name = window.ArcheryProfile.getProfile()?.name || '';
    $('season-story').classList.remove('hidden');
    $('ss-close').focus({ preventScroll: true });
    load();
  }

  function close() {
    S.request += 1;
    S.story = null;
    dropCards();
    $('season-story').classList.add('hidden');
    S.returnFocus?.focus?.({ preventScroll: true });
  }

  const ACTIONS = {
    open,
    close,
    next,
    prev: () => show(S.at - 1),
    retry: () => load(),
    season: (btn) => load(btn.dataset.id),
  };

  /** @param {{ showToast: Function, getDisciplines: () => Record<string, object> }} opts */
  function init(opts) {
    S.opts = opts;
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ss]');
      if (btn) {
        window.ArcherySound.playClick();
        ACTIONS[btn.dataset.ss](btn);
      } else if (S.slides.length && e.target.closest('#ss-stage') && !e.target.closest('#ss-cards')) {
        // Ekranın soluna dokunmak geri, kalanına dokunmak ileri götürür; son sayfa yanlışlıkla kapanmaz
        if (e.clientX < window.innerWidth * 0.3) show(S.at - 1);
        else if (S.at < S.slides.length - 1) next();
      }
    });
    // Alttaki profil penceresi de Escape dinler; önce hikâye kapanmalı
    document.addEventListener(
      'keydown',
      (e) => {
        if (!isOpen()) return;
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
        if (!S.slides.length) return;
        if (e.key === 'ArrowRight' && S.at < S.slides.length - 1) next();
        if (e.key === 'ArrowLeft') show(S.at - 1);
      },
      true
    );
  }

  window.SeasonStory = { init };
})();
