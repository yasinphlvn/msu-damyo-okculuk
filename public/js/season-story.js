/* ==========================================================================
   Sezon Hikâyesi: dokunarak ilerleyen kısa sezon özeti ve paylaşım görseli.
   Hesap sunucudadır (lib/season-story.js); verisi olmayan sayfa hiç çıkmaz.
   Rakibin adı yalnızca ekranda görünür, paylaşılan görsele yazılmaz.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, countTo } = window.UI;
  const $ = (id) => document.getElementById(id);
  const AWARDS = { bestEnd: 'En iyi seri', improved: 'En çok gelişen', duels: 'En çok düello kazanan' };
  const BOWS = { R: 'Klasik Yay', C: 'Makaralı Yay' };

  const S = { opts: null, name: '', seasons: [], story: null, slides: [], at: 0, poster: null, posterUrl: '', request: 0, returnFocus: null };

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

  function shareSlide({ canShare }) {
    return `
      <img id="ss-poster" class="ss-poster" alt="Sezon özeti görseli" width="1080" height="1350">
      ${canShare ? `<button type="button" class="btn-primary btn-hero" data-ss="share">${icon('share')} Hikâyemi Paylaş</button>` : '<p class="pen-note">Cezan kapanınca hikâyeni paylaşabilirsin.</p>'}`;
  }

  // ==========================================================================
  // PAYLAŞIM GÖRSELİ
  // ==========================================================================
  /** En çok üç öne çıkan satır */
  function highlights({ trend, belts, awards, rounds }) {
    const lines = [];
    const belt = belts.reduce((n, b) => n + b.won, 0);
    if (belt) lines.push(`Altın Kemer: ${belt} kez`);
    if (rounds[0] && rounds[0].previousBest !== null && rounds[0].score > rounds[0].previousBest) lines.push(`Rekorunu ${rounds[0].score - rounds[0].previousBest} puan geçti`);
    if (trend?.gain > 0) lines.push(`Ok ortalaması ${trend.before.toFixed(2)} → ${trend.after.toFixed(2)}`);
    const wins = awards.reduce((n, a) => n + a.count, 0);
    if (wins) lines.push(`Haftanın Okçusu: ${wins} kez`);
    return lines.slice(0, 3);
  }

  async function drawPoster(story) {
    const { season, totals, rounds, bestEnd, duels } = story;
    const lines = highlights(story);
    const { g, text, finish } = await window.Poster.create({ shadeFrom: 0, shadeTo: 700 });
    const top = 640 - lines.length * 66;
    text(season.name, 66, top - 134, '700', 54, '#ffc928', { max: 948 });
    text(S.name.toLocaleUpperCase('tr-TR'), 62, top, 'italic 800', 124, '#fff', { max: 952 });
    lines.forEach((line, i) => {
      const y = top + 44 + i * 66;
      g.fillStyle = '#ffc928';
      g.fillRect(66, y, 10, 46);
      text(line, 96, y + 38, '700', 46, '#fff', { max: 918 });
    });
    const tiles = [
      [number(totals.arrows), 'ok'],
      [totals.days, 'atış günü'],
      [totals.average.toFixed(2), 'Ok ort.'],
      rounds[0] ? [rounds[0].score, `En iyi tur / ${rounds[0].maxScore}`] : [`%${totals.yellowPercent}`, 'Sarı isabet'],
      bestEnd ? [bestEnd.total, `En iyi seri / ${bestEnd.arrows * 10}`] : [totals.xs, 'X'],
      duels ? [`${duels.wins} - ${duels.losses}`, 'Düello'] : [number(totals.tensAndXs), '10+X'],
    ];
    tiles.forEach(([value, label], i) => {
      const x = 64 + (i % 3) * 322;
      const y = 700 + Math.floor(i / 3) * 278;
      g.fillStyle = 'rgba(30,47,77,0.92)';
      g.fillRect(x, y, 308, 262);
      g.fillStyle = i === 3 ? '#ffc928' : '#2f5fae';
      g.fillRect(x, y, 308, 8);
      text(String(value), x + 22, y + 158, 'italic 800', 132, i === 3 ? '#ffc928' : '#fff', { max: 264 });
      text(label, x + 24, y + 220, '600', 40, '#c4d0e4', { max: 262 });
    });
    return finish();
  }

  function dropPoster() {
    if (S.posterUrl) URL.revokeObjectURL(S.posterUrl);
    S.posterUrl = '';
    S.poster = null;
  }

  async function showPoster() {
    const { story } = S;
    S.poster = S.poster || drawPoster(story);
    try {
      const blob = await S.poster;
      if (S.story !== story || !$('ss-poster')) return;
      S.posterUrl = S.posterUrl || URL.createObjectURL(blob);
      $('ss-poster').src = S.posterUrl;
    } catch {
      if (S.story === story) S.poster = null; // paylaş düğmesi yeniden dener
    }
  }

  // ==========================================================================
  // GEZİNME
  // ==========================================================================
  function show(index) {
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
    if (isLast) showPoster();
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
    dropPoster();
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
      const makers = { cover: coverSlide, arrows: arrowsSlide, records: recordsSlide, trend: trendSlide, duels: duelsSlide, trophies: trophiesSlide, share: shareSlide };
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
    dropPoster();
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
    share: (btn) => window.Poster.share(btn, () => S.poster || drawPoster(S.story), 'okzar-sezon-hikayem.jpg', S.opts.showToast),
  };

  /** @param {{ showToast: Function, getDisciplines: () => Record<string, object> }} opts */
  function init(opts) {
    S.opts = opts;
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ss]');
      if (btn) {
        window.ArcherySound.playClick();
        ACTIONS[btn.dataset.ss](btn);
      } else if (S.slides.length && e.target.closest('#ss-stage')) {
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
