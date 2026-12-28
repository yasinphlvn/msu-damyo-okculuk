/* ==========================================================================
   Yönetici: eleme tablosu kurma, maç puanı düzeltme ve hakem kararı
   ========================================================================== */

(function () {
  'use strict';

  const V = window.BracketView;
  const $ = (id) => document.getElementById(id);
  const S = { opts: null, brackets: [], selectedId: '', openMatchId: '' };

  const selected = () => S.brackets.find((b) => b.id === S.selectedId) || S.brackets[0] || null;
  const discName = (id) => S.opts.getDiscipline(id)?.name || id;
  const label = (b) => `${discName(b.disciplineId)} • ${S.opts.formatDateTime(b.createdAt)}`;

  async function request(method, path, body) {
    const resp = await S.opts.adminFetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await resp.json();
    if (!data.ok) throw new Error(data.error || 'İşlem tamamlanamadı.');
    return data;
  }

  const guard = (fn) => async (e) => {
    try {
      await fn(e);
    } catch (err) {
      S.opts.showToast(err.message, 'error');
    }
  };

  function render() {
    const b = selected();
    $('bk-select').innerHTML = S.brackets
      .map((x) => `<option value="${V.escapeHtml(x.id)}" ${x === b ? 'selected' : ''}>${V.escapeHtml(label(x))}</option>`)
      .join('');
    $('bk-toolbar').classList.toggle('hidden', !b);
    $('bk-admin-view').innerHTML = b
      ? V.bracketHtml(b, { clickable: true })
      : '<div class="empty-state">Henüz eleme tablosu yok. Sıralama atışları bitince yukarıdan kategori seçip tabloyu oluşturun.</div>';
    renderProjector();
  }

  function renderProjector() {
    const running = S.brackets.filter((b) => !b.matches.find((m) => m.id === 'r2-1').winner);
    const shown = running.length ? running : S.brackets.slice(0, 1);
    $('projector-brackets').innerHTML = shown.length
      ? shown.map((b) => `<section class="panel-card"><h3>${V.escapeHtml(discName(b.disciplineId))}</h3>${V.bracketHtml(b)}</section>`).join('')
      : '<div class="empty-state">Henüz eleme tablosu yok.</div>';
  }

  // ---- Maç penceresi -------------------------------------------------------
  function openMatch(matchId) {
    const b = selected();
    const m = b?.matches.find((x) => x.id === matchId);
    if (!m) return;
    S.openMatchId = matchId;
    const tie = m.status.phase === 'judge' || m.status.phase === 'shootoff' || m.shootOffs.length > 0;
    const input = (kind, i, side, value) =>
      `<input class="input-field mono" data-kind="${kind}" data-i="${i}" data-side="${side}" aria-label="${kind === 'set' ? `${i + 1}. set` : 'Tek ok'}, ${V.escapeHtml(m[side].name)}" value="${V.escapeHtml(value)}" placeholder="${kind === 'set' ? 'Örn: X 10 9' : 'Örn: 10'}" autocomplete="off" />`;
    const rows = Array.from({ length: 5 }, (_, i) => {
      const s = m.sets[i] || {};
      return `<span>${i + 1}. set</span>${input('set', i, 'a', (s.a || []).join(' '))}${input('set', i, 'b', (s.b || []).join(' '))}`;
    });
    if (tie) {
      const last = m.shootOffs.length + (m.status.phase === 'shootoff' && !m.shootOffs[m.status.setIndex] ? 1 : 0);
      for (let i = 0; i < Math.max(1, last); i += 1) {
        const s = m.shootOffs[i] || {};
        rows.push(`<span>Tek ok</span>${input('so', i, 'a', s.a || '')}${input('so', i, 'b', s.b || '')}`);
      }
    }
    $('bk-modal-title').textContent = `${V.roundName(m.round, m.id)} • Hedef ${m.targets[0]}-${m.targets[1]}`;
    $('bk-modal-status').textContent = `${V.statusText(m)} • ${b.setSystem ? 'Set puanı' : 'Toplam'}: ${m.status.score.a} - ${m.status.score.b}`;
    $('bk-modal-grid').innerHTML = `<span></span><strong>${V.escapeHtml(m.a.name)}</strong><strong>${V.escapeHtml(m.b.name)}</strong>${rows.join('')}`;
    $('bk-win-a').textContent = `${m.a.name} kazandı`;
    $('bk-win-b').textContent = `${m.b.name} kazandı`;
    $('bk-modal-decide').classList.toggle('hidden', m.decidedBy === 'score');
    $('bk-modal').classList.remove('hidden');
  }

  const closeMatch = () => $('bk-modal').classList.add('hidden');
  const matchPath = () => `/api/admin/brackets/${encodeURIComponent(selected().id)}/matches/${encodeURIComponent(S.openMatchId)}`;

  async function saveMatch(e) {
    e.preventDefault();
    const body = { sets: [], shootOffs: [] };
    $('bk-modal-grid')
      .querySelectorAll('input')
      .forEach((inp) => {
        const list = inp.dataset.kind === 'set' ? body.sets : body.shootOffs;
        const row = (list[Number(inp.dataset.i)] ||= {});
        const arrows = inp.value.trim().split(/[\s,;-]+/).filter(Boolean);
        row[inp.dataset.side] = inp.dataset.kind === 'set' ? arrows : arrows[0] || '';
      });
    await request('PUT', matchPath(), body);
    closeMatch();
    S.opts.showToast('Maç puanları kaydedildi.', 'success');
  }

  async function decide(side) {
    const m = selected().matches.find((x) => x.id === S.openMatchId);
    if (!confirm(`${m[side].name} bu maçın kazananı ilan edilsin mi?`)) return;
    await request('POST', `${matchPath()}/winner`, { side });
    closeMatch();
  }

  function init(opts) {
    S.opts = opts;
    $('bk-create-form').addEventListener(
      'submit',
      guard(async (e) => {
        e.preventDefault();
        const data = await request('POST', '/api/admin/brackets', {
          disciplineId: $('bk-discipline').value,
          size: Number($('bk-size').value),
          firstTarget: Number($('bk-target').value),
        });
        S.selectedId = data.id;
        render();
        opts.showToast(
          data.penalized.length
            ? `Tablo kuruldu. Cezalı olduğu için alınmayanlar: ${data.penalized.join(', ')}.`
            : data.tieAtCut
            ? 'Tablo kuruldu. Dikkat: son sıradaki sporcu, dışarıda kalan sporcuyla eşit durumda.'
            : 'Eleme tablosu kuruldu. Sporcular maçlarını telefonlarında görüyor.',
          data.tieAtCut || data.penalized.length ? 'info' : 'success'
        );
      })
    );
    $('bk-select').addEventListener('change', (e) => {
      S.selectedId = e.target.value;
      render();
    });
    $('bk-delete-btn').addEventListener(
      'click',
      guard(async () => {
        const b = selected();
        if (!confirm(`${label(b)} tablosu ve bütün maç puanları kalıcı olarak silinsin mi?`)) return;
        await request('DELETE', `/api/admin/brackets/${encodeURIComponent(b.id)}`);
        opts.showToast('Eleme tablosu silindi.', 'success');
      })
    );
    $('bk-admin-view').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-match-id]');
      if (btn) openMatch(btn.dataset.matchId);
    });
    $('bk-modal-form').addEventListener('submit', guard(saveMatch));
    $('bk-win-a').addEventListener('click', guard(() => decide('a')));
    $('bk-win-b').addEventListener('click', guard(() => decide('b')));
    $('bk-modal-close').addEventListener('click', closeMatch);
    $('bk-modal').addEventListener('click', (e) => {
      if (e.target === $('bk-modal')) closeMatch();
    });
  }

  window.ArcheryAdminBrackets = {
    init,
    update(brackets) {
      S.brackets = brackets;
      render();
    },
    setDisciplines(order, disciplines) {
      $('bk-discipline').innerHTML = order
        .map((id) => `<option value="${id}">${V.escapeHtml(disciplines[id].name)}</option>`)
        .join('');
      render();
    },
  };
})();
