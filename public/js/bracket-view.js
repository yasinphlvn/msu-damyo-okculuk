/* ==========================================================================
   Eleme tablosu görünümü: yönetici paneli, projeksiyon ve sporcu ekranı ortak kullanır.
   ========================================================================== */

(function () {
  'use strict';

  const escapeHtml = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function roundName(round, id) {
    if (id === 'bronze') return 'Üçüncülük';
    return { 2: 'Final', 4: 'Yarı Final', 8: 'Çeyrek Final' }[round] || `Son ${round}`;
  }

  const isPlayer = (entrant) => Boolean(entrant && !entrant.empty);
  const isLive = (m) => isPlayer(m.a) && isPlayer(m.b) && !m.winner;

  function statusText(match) {
    if (match.decidedBy === 'bye') return match.winner ? 'Maçsız geçti' : '';
    if (match.winner) return match.decidedBy === 'judge' ? 'Hakem kararı' : 'Bitti';
    if (!isLive(match)) return 'Bekleniyor';
    const { phase, setIndex } = match.status;
    if (phase === 'judge') return 'Hakem kararı bekleniyor';
    if (phase === 'shootoff') return 'Tek ok atışı';
    return `${setIndex + 1}. set`;
  }

  function matchHtml(match, clickable) {
    const row = (side) => {
      const p = match[side];
      const name = isPlayer(p) ? escapeHtml(p.name) : p?.empty ? 'Rakip yok' : 'Belli değil';
      const seed = isPlayer(p) ? `<span class="bk-seed">${p.seed}</span>` : '';
      const played = match.sets.length > 0;
      return `
        <div class="bk-side${match.winner === side ? ' bk-win' : ''}${isPlayer(p) ? '' : ' bk-tbd'}">
          ${seed}<span class="bk-name">${name}</span>
          <span class="bk-score">${played ? match.status.score[side] : ''}${match.winner === side ? ' ✓' : ''}</span>
        </div>`;
    };
    const tag = clickable && isPlayer(match.a) && isPlayer(match.b) ? 'button type="button"' : 'div';
    return `
      <${tag} class="bk-match${isLive(match) ? ' bk-live' : ''}" data-match-id="${escapeHtml(match.id)}">
        <div class="bk-meta"><span>Hedef ${match.targets[0]}-${match.targets[1]}</span><span>${statusText(match)}</span></div>
        ${row('a')}${row('b')}
      </${tag.split(' ')[0]}>`;
  }

  function bracketHtml(bracket, { clickable = false } = {}) {
    const rounds = [...new Set(bracket.matches.map((m) => m.round))].sort((a, b) => b - a);
    const bronze = bracket.matches.find((m) => m.id === 'bronze');
    const columns = rounds.map((round) => {
      const matches = bracket.matches.filter((m) => m.round === round && m.id !== 'bronze');
      return `
        <div class="bk-round">
          <h4>${roundName(round)}</h4>
          <div class="bk-matches">${matches.map((m) => matchHtml(m, clickable)).join('')}</div>
          ${round === 2 && bronze ? `<h4>Üçüncülük</h4>${matchHtml(bronze, clickable)}` : ''}
        </div>`;
    });
    const final = bracket.matches.find((m) => m.id === 'r2-1');
    const champion = final.winner ? final[final.winner] : null;
    return `
      ${champion ? `<div class="bk-champion">🏆 Şampiyon: <strong>${escapeHtml(champion.name)}</strong></div>` : ''}
      <div class="bk-scroll"><div class="bk-board">${columns.join('')}</div></div>`;
  }

  window.BracketView = { bracketHtml, roundName, isPlayer, isLive, statusText, escapeHtml };
})();
