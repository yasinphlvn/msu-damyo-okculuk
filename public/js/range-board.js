/* ==========================================================================
   Süre ekranının yanındaki canlı sıralama: klasik ve makaralı ayrı tablolar.
   Atış sürerken sürenin yanında durur, süre yokken perdeyi doldurur. Sığmayan
   sporcular sırayla döner. (/sure ve yönetici projeksiyonu)
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, rowPhotoHtml, renderRows } = window.UI;
  const Clock = window.ShotClock;
  const PAGE_MS = 8000;
  const SIDE_LINES = 12; // sürenin yanında bütün tabloların toplam satırı
  const FULL_LINES = 10; // tam ekranda bir sıradaki satır
  const TITLE_LINES = 2; // başlığın kapladığı yer

  /** Satırları tablolara paylaştırır: kısa tablonun boş yeri uzun olana kalır. */
  function shareLines(counts, lines) {
    const shares = counts.map(() => 0);
    for (let left = lines; left > 0; ) {
      const open = counts.map((n, i) => i).filter((i) => shares[i] < counts[i]);
      if (!open.length) break;
      for (const i of open.slice(0, left)) shares[i] += 1;
      left -= open.length;
    }
    return shares;
  }

  function rowHtml(r) {
    return `
      <li class="${window.Penalty.rowClass(r)}" data-id="${escapeHtml(r.id)}">
        <b class="rb-rank">${r.rank && !r.arrowsShot ? '–' : window.Penalty.rank(r)}</b>
        <span class="rb-name">${rowPhotoHtml(r)}<strong translate="no">${escapeHtml(r.name)}</strong><i class="rb-time"></i></span>
        <span class="rb-last" translate="no">${(r.lastEnd || []).map(escapeHtml).join(' ')}</span>
        <span class="rb-arrows">${r.arrowsShot}</span>
        <b class="rb-score">${window.Penalty.score(r)}</b>
      </li>`;
  }

  /** @param {HTMLElement} root süre sahnesinin yanındaki boş kutu; üst kutusu .sc-split */
  function create(root) {
    const split = root.parentElement;
    root.classList.add('range-board');
    let tables = [];
    let layout = '';
    let drawn = [];

    function draw(isFull) {
      const shown = tables;
      const rowsOf = shown.map((t) => t.rows.length);
      const columns = isFull && shown.length > 1 ? 2 : 1;
      const bands = Math.ceil(shown.length / columns);
      const shares = isFull
        ? rowsOf.map((n) => Math.min(n, Math.max(3, Math.floor(FULL_LINES / bands))))
        : shareLines(rowsOf, Math.max(shown.length * 2, SIDE_LINES));
      const lines = isFull
        ? bands * (Math.max(...shares) + TITLE_LINES)
        : shares.reduce((sum, n) => sum + n + TITLE_LINES, 0);
      const manyModes = new Set(shown.map((t) => t.mode)).size > 1;
      const manyVenues = new Set(shown.map((t) => t.venue)).size > 1;

      const next = `${isFull}/${shown.map((t) => t.id).join()}`;
      if (next !== layout) {
        layout = next;
        drawn = [];
        root.innerHTML = shown
          .map((t) => {
            const notes = [manyModes ? (t.mode === 'training' ? 'Antrenman' : 'Müsabaka') : '', manyVenues ? t.venue : ''].filter(Boolean);
            return `
              <section class="rb-table">
                <h2><strong>${t.bow}</strong><span class="rb-notes">${notes.map((n) => `<small>${n}</small>`).join('')}</span><span class="rb-last">Son seri</span><span class="rb-arrows">Ok</span><span class="rb-score">Puan</span></h2>
                <ol></ol>
              </section>`;
          })
          .join('');
      }
      root.style.setProperty('--lines', Math.max(lines, isFull ? 8 : 9));
      root.style.setProperty('--columns', columns);
      root.querySelectorAll('ol').forEach((list, i) => {
        const { rows } = shown[i];
        const pages = Math.ceil(rows.length / shares[i]);
        const page = Math.floor(Date.now() / PAGE_MS) % pages;
        const html = rows.slice(page * shares[i], (page + 1) * shares[i]).map(rowHtml).join('');
        if (html === drawn[i]) return;
        drawn[i] = html;
        renderRows(list, html);
      });
    }

    /** Kişisel süreyle atanların kalan süresi adlarının yanında */
    function drawTimes(training) {
      const byAthlete = new Map(training.filter((c) => !Clock.isForgotten(c)).map((c) => [c.athleteId, c]));
      root.querySelectorAll('li').forEach((li) => {
        const clock = byAthlete.get(li.dataset.id);
        const state = Clock.read(clock);
        const el = li.querySelector('.rb-time');
        const text = state.running ? Clock.minutes(state.seconds) : '';
        if (el.textContent !== text) el.textContent = text;
        el.dataset.light = Clock.LIGHT[state.phase];
      });
    }

    let last = { data: { training: [] }, clock: null };
    /** @param {object|null} clock perdede gösterilen süre */
    function update(data, clock) {
      last = { data, clock };
      const isMatch = ['duel', 'match', 'alternate'].includes(clock?.kind) && !Clock.isOver(clock);
      const on = tables.length > 0 && !isMatch;
      const isFull = on && Clock.isOver(clock);
      split.classList.toggle('with-board', on && !isFull);
      split.classList.toggle('board-full', isFull);
      if (!on) return;
      draw(isFull);
      drawTimes(data.training || []);
    }

    return {
      update,
      setTables(next) {
        tables = next;
        update(last.data, last.clock);
      },
    };
  }

  window.RangeBoard = { create };
})();
