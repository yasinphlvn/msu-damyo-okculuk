/* ==========================================================================
   Yönetici: ceza puanı verme, tamamlanan cezayı onaylama ve iptal
   ========================================================================== */

(function () {
  'use strict';

  const { escapeHtml } = window.UI;
  const $ = (id) => document.getElementById(id);
  const S = { opts: null, penalties: null, profiles: [], cards: [] };
  const STATUS = {
    active: 'Cezalı',
    awaiting: 'Onay bekliyor',
    approved: 'Onaylandı',
    cancelled: 'İptal edildi',
  };

  async function request(method, path = '', body) {
    const resp = await S.opts.adminFetch(`/api/admin/penalties${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await resp.json();
    if (!data.ok) throw new Error(data.error || 'İşlem tamamlanamadı.');
    return data;
  }

  function itemHtml(p) {
    const open = p.status === 'active' || p.status === 'awaiting';
    const id = escapeHtml(p.id);
    const when = p.closedAt ? `${STATUS[p.status]}: ${S.opts.formatDateTime(p.closedAt)}` : `Verildi: ${S.opts.formatDateTime(p.createdAt)}`;
    return `
      <li class="pen-item ${p.status}">
        <span class="pen-item-points">−${p.points}</span>
        <div class="pen-item-main">
          <strong>${escapeHtml(p.name)}</strong>
          <small>${STATUS[p.status]}${p.reason ? `, gerekçe: ${escapeHtml(p.reason)}` : ''}</small>
          ${open ? `<div class="pen-bar"><i style="width:${(p.paid / p.points) * 100}%"></i></div>` : ''}
          <small>${open ? `${p.paid} / ${p.points} puan kapandı. ` : ''}${when}</small>
        </div>
        ${
          open
            ? `<div class="pen-item-actions">
                ${p.status === 'awaiting' ? `<button type="button" class="btn-primary" data-pen="approve" data-id="${id}">Onayla</button>` : ''}
                ${p.cardId ? `<button type="button" class="btn-secondary" data-pen="inspect" data-id="${id}">Kartını İncele</button>` : ''}
                <button type="button" class="btn-secondary" data-pen="cancel" data-id="${id}">İptal Et</button>
              </div>`
            : ''
        }
      </li>`;
  }

  function render() {
    const list = S.penalties || [];
    const waiting = list.filter((p) => p.status === 'awaiting');
    const section = (title, items) =>
      items.length ? `<h3 class="form-section-label">${title} (${items.length})</h3><ul class="pen-list">${items.map(itemHtml).join('')}</ul>` : '';
    $('pen-list').innerHTML =
      section('Onayını bekleyenler', waiting) +
        section('Süren cezalar', list.filter((p) => p.status === 'active')) +
        section('Kapanan cezalar', list.filter((p) => p.status === 'approved' || p.status === 'cancelled').slice(0, 50)) ||
      '<div class="empty-state">Henüz ceza verilmedi.</div>';
    $('pen-tab-count').textContent = waiting.length || '';
    $('pen-tab-count').classList.toggle('hidden', !waiting.length);
  }

  function setPenalties(list) {
    const known = S.penalties;
    S.penalties = list;
    render();
    if (!known) return;
    for (const p of list) {
      if (p.status === 'awaiting' && known.find((k) => k.id === p.id)?.status === 'active') {
        S.opts.showToast(`${p.name} ceza puanını tamamladı, onayını bekliyor.`, 'info');
      }
    }
  }

  function renderTargets() {
    const select = $('pen-target');
    const group = (label, options) =>
      options.length ? `<optgroup label="${label}">${options.map(([value, text]) => `<option value="${escapeHtml(value)}">${escapeHtml(text)}</option>`).join('')}</optgroup>` : '';
    const html =
      '<option value="">Sporcu seç</option>' +
      group('Açık kartlar', S.cards.map((c) => [`athleteId:${c.id}`, `${c.name} (${c.mode === 'competition' ? 'Müsabaka' : 'Antrenman'}, ${c.disciplineShort})`])) +
      group('Kayıtlı sporcular', S.profiles.map((p) => [`profileId:${p.id}`, p.name]));
    // Canlı puanlar akarken açık liste kapanmasın
    if (S.targetsHtml === html) return;
    S.targetsHtml = html;
    const current = select.value;
    select.innerHTML = html;
    select.value = current;
    if (select.selectedIndex < 0) select.value = '';
  }

  async function load() {
    const data = await request('GET');
    S.profiles = data.profiles.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    renderTargets();
    setPenalties(data.penalties);
  }

  const guard = (fn) => async (e) => {
    try {
      await fn(e);
    } catch (err) {
      S.opts.showToast(err.message, 'error');
    }
  };

  function init(opts) {
    S.opts = opts;
    $('pen-form').addEventListener(
      'submit',
      guard(async (e) => {
        e.preventDefault();
        const [key, id] = $('pen-target').value.split(':');
        const points = Number($('pen-points').value);
        const button = e.target.querySelector('[type="submit"]');
        button.disabled = true;
        try {
          const data = await request('POST', '', { [key]: id, points, reason: $('pen-reason').value });
          setPenalties(data.penalties);
          opts.showToast(`${data.penalties[0].name} için −${points} ceza puanı verildi.`, 'success');
          e.target.reset();
        } finally {
          button.disabled = false;
        }
      })
    );
    $('pen-quick').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-points]');
      if (chip) $('pen-points').value = chip.dataset.points;
    });
    $('pen-list').addEventListener(
      'click',
      guard(async (e) => {
        const button = e.target.closest('[data-pen]');
        if (!button) return;
        const p = S.penalties.find((x) => x.id === button.dataset.id);
        const action = button.dataset.pen;
        if (action === 'inspect') {
          opts.inspect(p.cardId);
          return;
        }
        if (action === 'cancel' && !confirm(`${p.name} için −${p.points} ceza iptal edilsin mi? Cezadan düşen ${p.paid} puan sporcuya geri verilir.`)) return;
        setPenalties((await request('POST', `/${encodeURIComponent(p.id)}/${action}`)).penalties);
        opts.showToast(action === 'approve' ? `${p.name} normal sonucuna döndü.` : 'Ceza iptal edildi.', 'success');
      })
    );
  }

  window.ArcheryAdminPenalties = {
    init,
    load: guard(load),
    listen(socket) {
      socket.on('admin:penalties', setPenalties);
    },
    setLeaderboards(leaderboards) {
      S.cards = Object.values(leaderboards.boards)
        .flatMap((board) => Object.values(board).flat())
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
      renderTargets();
    },
    /** Sporcu kartından "Ceza Ver" ile gelindi */
    choose(athleteId) {
      $('pen-target').value = `athleteId:${athleteId}`;
      $('pen-points').focus();
    },
  };
})();
