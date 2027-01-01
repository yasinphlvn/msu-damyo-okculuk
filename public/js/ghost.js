/* ==========================================================================
   Hayalet Rakip: düello sekmesindeki kart ve kemer sahibinin izni.
   Maç, düello arenasında oynanır (js/duel.js); kuralları sunucu yürütür
   (lib/ghosts.js).
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, avatarHtml } = window.UI;
  const EMPTY = { own: null, belt: { status: 'vacant', name: '', run: null }, consent: null, duels: [] };
  const G = { state: EMPTY };

  const active = () => G.state.duels.find((d) => !d.result) || null;
  const runText = (run) => `15 okta ${run.total} puan${run.xs ? `, ${run.xs} X` : ''}`;

  const BELT_TEXT = {
    vacant: 'Kemerin şu an sahibi yok.',
    mine: 'Kemer sende. Kendi rekorunla yarışabilirsin.',
    private: 'Serisiyle yarışılmasına henüz izin vermedi.',
    empty: 'Bu kategoride kayıtlı 15 okluk serisi yok.',
  };

  function rivalHtml({ kind, avatar, title, name, run, text, disabled }) {
    return `
      <li class="duel-rival">
        <span class="duel-avatar spectre" aria-hidden="true">${avatar}</span>
        <span class="duel-rival-name"><strong>${title}</strong>
          ${name ? `<span class="ghost-name" translate="no">${escapeHtml(name)}</span>` : ''}
          <small>${run ? runText(run) : text}</small>
        </span>
        ${run ? `<button type="button" class="btn-primary duel-invite-btn" data-duel="ghost-start" data-kind="${kind}" ${disabled ? 'disabled' : ''}>Yarış</button>` : ''}
      </li>`;
  }

  function consentHtml() {
    const { consent, belt } = G.state;
    if (consent === null || window.Club.isSolo) return '';
    return `
      <div class="ghost-consent${belt.status === 'mine' && !consent ? ' asks' : ''}">
        <span id="ghost-consent-text"><strong>Serime karşı yarışılabilir</strong>
          <small>Altın Kemer sendeyken takım arkadaşların adını ve en iyi 15 okunu hayalet rakip olarak görür. İzni kapatınca süren düellolar da biter.</small></span>
        <button type="button" class="ghost-switch" role="switch" aria-checked="${consent}" aria-labelledby="ghost-consent-text" data-duel="ghost-consent"><i></i></button>
      </div>`;
  }

  /** @param {{ me: object, photo?: string, isDueling: boolean }} view */
  function cardHtml({ me, photo, isDueling }) {
    const { own, belt } = G.state;
    const running = active();
    const disabled = isDueling || Boolean(running);
    const past = G.state.duels
      .filter((d) => d.result)
      .map(
        (d) => `
          <li class="duel-past ${d.result}">
            ${d.ghost.kind === 'own' ? '<span>Kendi rekorun</span>' : `<span translate="no">${escapeHtml(d.opponent.name)}</span>`}
            <span class="mono">${d.score.me} - ${d.score.opponent}</span>
            <span>${d.result === 'win' ? 'Galibiyet' : 'Mağlubiyet'}</span>
          </li>`
      )
      .join('');
    return `
      <div class="panel-card ghost-card">
        <h3>${icon('ghost')} Hayalet Rakip</h3>
        <p>Rakibin salonda olmasa da düello yap. Hayalet, skor kartında art arda atılmış en iyi 15 oku yeniden atar.</p>
        ${running ? `<button type="button" class="btn-primary ghost-resume" data-duel="ghost-open">Hayalet düelloya dön</button>` : ''}
        <ul class="duel-list">
          ${rivalHtml({ kind: 'own', avatar: avatarHtml(me.name, photo), title: 'Kendi rekorun', run: own, text: 'Aynı skor kartında art arda 15 ok atınca açılır.', disabled })}
          ${window.Club.isSolo ? '' : rivalHtml({ kind: 'belt', avatar: belt.name ? avatarHtml(belt.name, belt.photo) : icon('belt'), title: 'Altın Kemer sahibi', name: belt.name, run: belt.run, text: BELT_TEXT[belt.status], disabled })}
        </ul>
        ${consentHtml()}
        ${past ? `<h4>Son 24 saatin hayalet düelloları</h4><ul class="duel-list">${past}</ul>` : ''}
        <p class="ghost-note">Sonuç sıralamayı, kemeri ve rekorunu değiştirmez. Rekor yalnızca skor kartından gelir.</p>
      </div>`;
  }

  /** Sonuç ekranındaki cümle */
  function resultText({ ghost, opponent, result }) {
    if (ghost.kind === 'own') return result === 'win' ? 'Rekor serini geride bıraktın.' : 'Rekor serin bu kez önde kaldı.';
    return result === 'win' ? `${escapeHtml(opponent.name)} adlı sporcunun serisini geçtin.` : `${escapeHtml(opponent.name)} adlı sporcunun serisi önde kaldı.`;
  }

  window.GhostRival = {
    set: (state) => (G.state = state),
    reset: () => (G.state = EMPTY),
    duels: () => G.state.duels,
    active,
    cardHtml,
    resultText,
    hasConsent: () => G.state.consent === true,
  };
})();
