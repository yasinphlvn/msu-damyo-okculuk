/* ==========================================================================
   Sporcunun eleme maçı: sıradaki seti kendi telefonundan girer.
   ========================================================================== */

(function () {
  'use strict';

  const V = window.BracketView;
  const $ = (id) => document.getElementById(id);
  const RINGS = { X: 'ring-x', 10: 'ring-gold', 9: 'ring-gold', 8: 'ring-red', 7: 'ring-red', 6: 'ring-blue', 5: 'ring-blue', 4: 'ring-black', 3: 'ring-black', 2: 'ring-white', 1: 'ring-white', M: 'ring-miss' };
  const KEYS = ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'];

  const Match = { opts: null, brackets: [], arrows: [], step: '', sending: false };

  function myMatch() {
    const id = Match.opts.getAthlete()?.id;
    if (!id) return null;
    const mine = [];
    for (const bracket of Match.brackets) {
      for (const match of bracket.matches) {
        const side = ['a', 'b'].find((s) => match[s]?.athleteId === id);
        if (side && V.isPlayer(match.a) && V.isPlayer(match.b)) mine.push({ bracket, match, side });
      }
    }
    // Süren maç, yoksa oynanan son maçın sonucu
    return mine.find((m) => V.isLive(m.match)) || mine.sort((x, y) => x.match.round - y.match.round)[0] || null;
  }

  const pills = (arrows) =>
    (Array.isArray(arrows) ? arrows : [arrows])
      .map((a) => `<span class="arrow-pill ${Match.opts.arrowColorClass(a)}">${V.escapeHtml(a)}</span>`)
      .join('');

  /** Ok yuvaları ve tuş takımı; düello ekranı da kullanır. */
  function entryHtml({ arrows, count, sending, sendLabel }) {
    return `
        <div class="arrow-slots cols-${count === 1 ? 1 : 3}">
          ${Array.from({ length: count }, (_, i) => `<div class="arrow-slot ${arrows[i] ? `filled ${Match.opts.arrowColorClass(arrows[i])}` : ''}">${arrows[i] || '•'}</div>`).join('')}
        </div>
        <div class="keypad-grid match-keys">
          ${KEYS.map((k) => `<button type="button" class="key-btn ${RINGS[k]}" data-match-key="${k}" ${arrows.length >= count ? 'disabled' : ''}>${k}</button>`).join('')}
        </div>
        <div class="keypad-actions">
          <button type="button" class="btn-secondary" data-match-undo ${arrows.length ? '' : 'disabled'}>${window.UI.icon('undo')} Geri Al</button>
          <button type="button" class="btn-primary" data-match-send ${arrows.length === count && !sending ? '' : 'disabled'}>${sendLabel}</button>
        </div>`;
  }

  function render() {
    const panel = $('match-panel');
    const current = myMatch();
    panel.classList.toggle('hidden', !current);
    if (!current) return;
    const { bracket, match, side } = current;
    const other = side === 'a' ? 'b' : 'a';
    const { phase, setIndex, score } = match.status;
    const shootOff = phase === 'shootoff';
    const count = shootOff ? 1 : 3;
    const list = shootOff ? match.shootOffs : match.sets;
    const sent = Boolean(list[setIndex]?.[side]);
    const canEnter = !match.winner && (phase === 'set' || shootOff) && !sent;

    // Set değişince yarım girilmiş oklar eski sete ait olur
    const step = `${bracket.id}/${match.id}/${phase}/${setIndex}`;
    if (Match.step !== step) {
      Match.step = step;
      Match.arrows = [];
    }

    let info;
    if (match.winner) info = match.winner === side ? '🎉 Maçı kazandın!' : 'Maç bitti. Tebrikler, iyi mücadeleydi.';
    else if (phase === 'judge') info = 'Tek okta puanlar eşit. Hakem merkeze yakın oku belirleyecek.';
    else if (sent) info = 'Puanın kaydedildi. Rakibin puanı bekleniyor.';
    else info = shootOff ? 'Eşitlik! Tek ok atışı: okunun puanını gir.' : `${setIndex + 1}. set: 3 okunun puanını gir.`;

    const rows = [
      ...match.sets.map((s, i) => [`${i + 1}. set`, s]),
      ...match.shootOffs.map((s) => ['Tek ok', s]),
    ]
      .map(
        ([label, s]) =>
          `<div class="match-row"><span>${s[side] ? pills(s[side]) : '…'}</span><span>${label}</span><span>${s[other] ? pills(s[other]) : '…'}</span></div>`
      )
      .join('');

    panel.innerHTML = `
      <div class="match-head">
        <span>${V.roundName(match.round, match.id)}</span>
        <span>Hedef ${match.targets[side === 'a' ? 0 : 1]}</span>
      </div>
      <div class="match-score">
        <div><small>Sen</small><strong>${score[side]}</strong></div>
        <span>${bracket.setSystem ? 'set puanı' : 'toplam'}</span>
        <div><small>${V.escapeHtml(match[other].name)}</small><strong>${score[other]}</strong></div>
      </div>
      ${rows}
      <p class="match-info" role="status">${info}</p>
      ${canEnter ? entryHtml({ arrows: Match.arrows, count, sending: Match.sending, sendLabel: `${shootOff ? 'Oku' : 'Seti'} Kaydet` }) : ''}`;
  }

  function send() {
    const { bracket, match } = myMatch();
    const { phase, setIndex } = match.status;
    const socket = Match.opts.getSocket();
    if (!socket.connected) {
      Match.opts.showToast('Bağlantı yok. Bağlantı gelince tekrar kaydedin; girdiğiniz puanlar duruyor.', 'error');
      return;
    }
    Match.sending = true;
    render();
    socket.timeout(8000).emit(
      'match:submit',
      { bracketId: bracket.id, matchId: match.id, shootOff: phase === 'shootoff', setIndex, arrows: Match.arrows, ...Match.opts.ownershipProof() },
      (err, res) => {
        Match.sending = false;
        if (err || !res?.ok) {
          Match.opts.showToast(res?.error || 'Yanıt alınamadı. Tekrar kaydetmeyi deneyin.', 'error');
        }
        render();
      }
    );
  }

  function init(opts) {
    Match.opts = opts;
    $('match-panel').addEventListener('click', (e) => {
      const key = e.target.closest('[data-match-key]');
      if (key) Match.arrows.push(key.dataset.matchKey);
      else if (e.target.closest('[data-match-undo]')) Match.arrows.pop();
      else if (e.target.closest('[data-match-send]')) return send();
      else return undefined;
      opts.playClick();
      return render();
    });
  }

  window.ArcheryMatch = {
    init,
    entryHtml,
    render,
    update(brackets) {
      Match.brackets = brackets;
      render();
    },
    forDiscipline: (disciplineId) => Match.brackets.filter((b) => b.disciplineId === disciplineId),
  };
})();
