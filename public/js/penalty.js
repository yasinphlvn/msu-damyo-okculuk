/* ==========================================================================
   Ceza puanı görünümü: sıralama işaretleri, sporcu ekranı ve animasyonlar.
   Sporcu sayfası ve yönetici paneli birlikte kullanır.
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml, icon, countTo } = window.UI;
  const $ = (id) => document.getElementById(id);
  const SEEN_KEY = window.Club.key('okzar_penalty_seen');
  const SHOW_MS = 3600;

  const isHeld = (info) => info?.status === 'active' || info?.status === 'awaiting';
  const minus = (n) => `−${n}`;

  // ---- Sıralama satırları --------------------------------------------------
  const rowClass = (r) => (isHeld(r.penalty) ? 'is-held' : '');
  const rank = (r) => (isHeld(r.penalty) ? icon('penalty') : r.rank);

  function score(r) {
    if (r.penalty?.status === 'active') return minus(r.penalty.remaining);
    return r.penalty?.status === 'awaiting' ? '—' : r.totalScore;
  }

  function badge(info) {
    if (info?.status === 'active') return '<b class="pen-badge">Cezalı</b>';
    if (info?.status === 'awaiting') return '<b class="pen-badge waiting">Onay bekliyor</b>';
    return info?.deducted ? `<b class="pen-badge cleared">Ceza ${minus(info.deducted)}</b>` : '';
  }

  // ---- Sporcu ekranı -------------------------------------------------------
  /** Cezası düşülmüş puan; borç sürerken kalan borç, onay beklerken 0 */
  function shownScore(athlete, info) {
    if (info?.status === 'active') return -info.remaining;
    return info?.status === 'awaiting' ? 0 : Math.max(0, athlete.totalScore - (info?.deducted || 0));
  }

  function cardHtml(info) {
    if (!info) return '';
    if (info.status === 'cleared') {
      return `<p class="pen-note">${icon('penalty')} Toplamından ${info.deducted} ceza puanı düşüldü.</p>`;
    }
    const paid = info.points - info.remaining;
    const waiting = info.status === 'awaiting';
    return `
      <section class="pen-card ${waiting ? 'waiting' : ''}">
        <h3>${icon('penalty')} ${waiting ? 'Ceza tamamlandı' : `${minus(info.points)} ceza puanı`}</h3>
        ${info.reasons?.length ? `<p><strong>Gerekçe:</strong> ${info.reasons.map(escapeHtml).join(', ')}</p>` : ''}
        <div class="pen-bar"><i style="width:${(paid / info.points) * 100}%"></i></div>
        <p>${waiting ? 'Sonucun, antrenörün onaylayınca sıralamaya döner.' : `${paid} puan kapandı, ${info.remaining} puan kaldı. Attığın oklar önce cezadan düşer.`}</p>
      </section>`;
  }

  /** Atış ekranının üst panosu; cezasızken normal görünüme döner. */
  function renderHud(athlete, rankInfo) {
    const info = rankInfo?.penalty;
    const held = isHeld(info);
    const board = document.querySelector('.hud-board');
    board.classList.toggle('is-held', held);
    board.classList.toggle('waiting', info?.status === 'awaiting');
    board.style.setProperty('--paid', held ? 1 - info.remaining / info.points : 0);
    $('ath-rank-title').textContent = held ? 'Durum' : 'Sıra';
    if (held) {
      $('ath-rank').textContent = info.status === 'active' ? 'Cezalı' : 'Onay';
      $('ath-rank-of').textContent = info.status === 'active' ? `${minus(info.points)} puan` : 'bekliyor';
    }
    $('kpi-total-label').textContent = !held ? 'Puan' : info.status === 'active' ? 'Kalan ceza' : 'Ceza bitti';
    countTo($('kpi-total'), shownScore(athlete, info));
    $('penalty-card').innerHTML = cardHtml(info);
    announce(athlete.id, info);
  }

  // ---- Animasyonlar --------------------------------------------------------
  function readSeen() {
    try {
      return JSON.parse(localStorage.getItem(SEEN_KEY)) || {};
    } catch {
      return {};
    }
  }

  /** Durum, telefon kapalıyken değiştiyse de sporcu bir kez görür. */
  function announce(athleteId, info) {
    const stored = readSeen();
    const seen = stored.id === athleteId ? stored : {};
    const held = isHeld(info);
    const now = held ? { id: athleteId, status: info.status, points: info.points } : {};
    if (seen.status === now.status && seen.points === now.points) return;
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(now));
    } catch {
      /* gizli sekmede saklanamaz */
    }
    if (info?.status === 'active' && !(seen.points >= info.points)) {
      play('given', minus(info.points), 'Ceza Puanı', info.reasons?.join(', ') || 'Attığın oklar önce bu cezayı kapatır');
    } else if (info?.status === 'awaiting' && seen.status !== 'awaiting') {
      play('paid', '0', 'Ceza Tamamlandı', 'Şimdi antrenör onayı bekleniyor');
    } else if (!held && seen.status) {
      play('lifted', '✓', 'Ceza Kalktı', 'Sonucun yeniden sıralamada');
    }
  }

  let hideTimer = null;
  function play(kind, mark, title, sub) {
    // Açılış geçişi ekranı kaplarken oynarsa görülmez
    if (document.querySelector('#stinger.run, #brand-intro:not(.fade-out)')) {
      setTimeout(play, 400, kind, mark, title, sub);
      return;
    }
    const box = $('penalty-fx');
    clearTimeout(hideTimer);
    box.innerHTML = `
      <div class="pen-fx-card"><span>${escapeHtml(mark)}</span></div>
      <div class="pen-fx-band"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(sub)}</span></div>`;
    box.className = 'penalty-fx';
    void box.offsetWidth;
    box.classList.add('run', kind);
    hideTimer = setTimeout(() => (box.className = 'penalty-fx'), SHOW_MS);
    if (kind === 'given') {
      window.ArcherySound.playPenalty();
      navigator.vibrate?.([220, 90, 320]);
    } else {
      window.ArcherySound.playRankUp();
      navigator.vibrate?.([60, 50, 60]);
    }
  }

  window.Penalty = { isHeld, rowClass, rank, score, badge, shownScore, renderHud };
})();
