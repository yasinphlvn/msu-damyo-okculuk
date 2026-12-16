/* ==========================================================================
   MSÜ Deniz Astsubay MYO Okçuluk — Admin Command Center Client
   Brand Architecture: Y·G APEX™ — Dr. Yasin Gökşin
   ========================================================================== */

(function () {
  'use strict';

  const ADMIN_TOKEN_KEY = 'msu_damyo_admin_token';
  const $ = (id) => document.getElementById(id);

  const Admin = {
    token: sessionStorage.getItem(ADMIN_TOKEN_KEY) || '',
    socket: null,
    config: null,
    leaderboards: null,
    athletesMap: {},
    meta: null,
    mode: 'competition',
    disciplineFilter: 'all',
    searchQuery: '',
    activeTab: 'live',
    projMode: 'competition',
    inspectingId: null,
    pulseHistory: [],
  };

  const els = {
    toastContainer: $('toast-container'),
    authGate: $('admin-auth-gate'),
    gateLoginForm: $('gate-login-form'),
    gatePinInput: $('gate-pin-input'),
    dashboard: $('admin-dashboard'),
    sessionHeading: $('admin-session-heading'),

    kpiTotal: $('adm-kpi-total'),
    kpiComp: $('adm-kpi-comp'),
    kpiTrain: $('adm-kpi-train'),
    kpiDrive: $('adm-kpi-drive'),

    paneLive: $('adm-pane-live'),
    paneDrive: $('adm-pane-drive'),
    paneSessions: $('adm-pane-sessions'),

    searchInput: $('adm-search-input'),
    discFilterBar: $('adm-disc-filter-bar'),
    athletesTbody: $('adm-athletes-tbody'),
    qrImg: $('adm-qr-img'),
    joinUrl: $('adm-join-url'),
    copyJoinUrlBtn: $('copy-join-url-btn'),
    pulseFeed: $('adm-pulse-feed'),

    driveConfigForm: $('drive-config-form'),
    driveWebhookInput: $('drive-webhook-input'),
    driveAutoSyncChk: $('drive-autosync-chk'),
    driveSyncNowBtn: $('drive-sync-now-btn'),
    quickDriveSyncBtn: $('quick-drive-sync-btn'),
    driveRestoreBtn: $('drive-restore-btn'),
    driveLinksBox: $('drive-links-box'),
    driveFolderLink: $('drive-folder-link'),
    driveSheetLink: $('drive-sheet-link'),
    driveSyncLogs: $('drive-sync-logs'),
    copyAppsScriptBtn: $('copy-apps-script-btn'),
    appsScriptPreview: $('apps-script-preview'),

    exportCsvAllBtn: $('export-csv-all-btn'),
    exportCsvCompBtn: $('export-csv-comp-btn'),
    exportCsvTrainBtn: $('export-csv-train-btn'),
    exportJsonBtn: $('export-json-btn'),
    importJsonInput: $('import-json-input'),

    sessionSettingsForm: $('session-settings-form'),
    settingSessionTitle: $('setting-session-title'),
    settingNewPin: $('setting-new-pin'),
    settingCompLocked: $('setting-comp-locked'),
    archivesList: $('adm-archives-list'),

    inspectorModal: $('inspector-modal'),
    inspTitle: $('insp-title'),
    inspSubtitle: $('insp-subtitle'),
    inspSummaryKpis: $('insp-summary-kpis'),
    inspEndsTbody: $('insp-ends-tbody'),
    inspDeleteBtn: $('insp-delete-athlete-btn'),
    closeInspectorBtn: $('close-inspector-btn'),
    closeInspectorBtn2: $('close-inspector-btn-2'),

    openProjectorBtn: $('open-projector-btn'),
    projectorOverlay: $('projector-overlay'),
    projSessionTitle: $('proj-session-title'),
    projectorGrid: $('projector-grid'),
    projFullscreenBtn: $('proj-fullscreen-btn'),
    closeProjectorBtn: $('close-projector-btn'),
    logoutBtn: $('admin-logout-btn'),
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, type = 'info') {
    const div = document.createElement('div');
    div.className = `toast ${type}`;
    div.textContent = msg;
    els.toastContainer.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s ease';
      setTimeout(() => div.remove(), 260);
    }, 3400);
  }

  function arrowColorClass(val) {
    const v = String(val).toUpperCase();
    if (v === 'X') return 'ring-x';
    if (v === '10' || v === '9') return 'ring-gold';
    if (v === '8' || v === '7') return 'ring-red';
    if (v === '6' || v === '5') return 'ring-blue';
    if (v === '4' || v === '3') return 'ring-black';
    if (v === '2' || v === '1') return 'ring-white';
    return 'ring-miss';
  }

  async function adminFetch(url, options = {}) {
    const headers = {
      ...(options.headers || {}),
      'x-admin-token': Admin.token,
    };
    const resp = await fetch(url, { ...options, headers });
    if (resp.status === 401) {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      Admin.token = '';
      showAuthGate();
      throw new Error('Oturum süresi doldu, lütfen yeniden giriş yapın.');
    }
    return resp;
  }

  function showAuthGate() {
    els.dashboard.classList.add('hidden');
    els.authGate.classList.remove('hidden');
    els.gatePinInput.focus();
  }

  function showDashboard() {
    els.authGate.classList.add('hidden');
    els.dashboard.classList.remove('hidden');
  }

  // ==========================================================================
  // RENDERING
  // ==========================================================================
  function renderTopKPIs() {
    if (!Admin.leaderboards) return;
    const c = Admin.leaderboards.counts;
    els.sessionHeading.textContent = Admin.leaderboards.sessionTitle || 'MSÜ DAMYO Okçuluk';
    els.projSessionTitle.textContent = Admin.leaderboards.sessionTitle || 'MSÜ DAMYO Okçuluk';
    els.kpiTotal.textContent = `${c.totalAthletes} / ${c.onlineCount}`;
    els.kpiComp.textContent = `${c.competition.total}`;
    els.kpiTrain.textContent = `${c.training.total}`;

    const s = Admin.meta?.settings;
    if (s) {
      if (!s.driveWebhookUrl) {
        els.kpiDrive.textContent = 'Kurulum Bekliyor';
        els.kpiDrive.style.color = '#fbbf24';
      } else if (s.lastDriveSyncAt) {
        const t = new Date(s.lastDriveSyncAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
        els.kpiDrive.textContent = s.lastDriveSyncStatus === 'Başarılı' ? `✓ ${t}` : 'Hata';
        els.kpiDrive.style.color = s.lastDriveSyncStatus === 'Başarılı' ? '#34d399' : '#fb7185';
      } else {
        els.kpiDrive.textContent = 'Bağlı (Hazır)';
        els.kpiDrive.style.color = '#38bdf8';
      }
    }
  }

  function renderLiveTable() {
    if (!Admin.config || !Admin.leaderboards) return;
    const { disciplines, disciplineOrder } = Admin.config;
    const modeCounts = Admin.leaderboards.counts?.[Admin.mode] || {};

    // Mode switch highlight
    document.querySelectorAll('.adm-mode-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === Admin.mode);
    });

    // Discipline filter pills
    const filterButtons = [
      `<button type="button" class="filter-tab ${Admin.disciplineFilter === 'all' ? 'active' : ''}" data-disc="all">Tümü (4 Stil) <span class="filter-count">${modeCounts.total || 0}</span></button>`,
      ...disciplineOrder.map((id) => {
        const d = disciplines[id];
        return `<button type="button" class="filter-tab ${Admin.disciplineFilter === id ? 'active' : ''}" data-disc="${id}">${escapeHtml(d.shortName)} (${d.distance}) <span class="filter-count">${modeCounts[id] || 0}</span></button>`;
      }),
    ];
    els.discFilterBar.innerHTML = filterButtons.join('');
    els.discFilterBar.querySelectorAll('.filter-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        Admin.disciplineFilter = btn.dataset.disc;
        renderLiveTable();
      });
    });

    // Collect rows
    const discsToShow = Admin.disciplineFilter === 'all' ? disciplineOrder : [Admin.disciplineFilter];
    const query = Admin.searchQuery.trim().toLocaleLowerCase('tr-TR');
    const rows = [];

    for (const discId of discsToShow) {
      const list = Admin.leaderboards.boards?.[Admin.mode]?.[discId] || [];
      for (const r of list) {
        if (query && !r.name.toLocaleLowerCase('tr-TR').includes(query) && !(r.rankTitle || '').toLocaleLowerCase('tr-TR').includes(query)) {
          continue;
        }
        rows.push(r);
      }
    }

    if (rows.length === 0) {
      els.athletesTbody.innerHTML = '<tr><td colspan="9" class="empty-state">Seçilen mod ve kategoride henüz sporcu bulunmuyor.</td></tr>';
      return;
    }

    els.athletesTbody.innerHTML = rows
      .map((r) => {
        const lastArrows = r.lastEnd
          ? r.lastEnd.arrows.map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${a}</span>`).join('')
          : '<span style="color:var(--text-muted);">—</span>';
        const endCap = r.mode === 'competition' ? `/${r.officialEnds}` : r.trainingTargetEnds > 0 ? `/${r.trainingTargetEnds}` : '';
        return `
          <tr>
            <td class="mono" style="font-weight:800; color:var(--gold-300);">#${r.rank}</td>
            <td>
              <span class="online-dot ${r.online ? 'on' : ''}"></span>
              <strong>${escapeHtml(r.name)}</strong>
              ${r.rankTitle ? `<div style="font-size:0.72rem; color:var(--text-muted); margin-left:14px;">${escapeHtml(r.rankTitle)}</div>` : ''}
            </td>
            <td><span class="badge badge-disc">${escapeHtml(r.disciplineShort)}</span></td>
            <td class="mono">${r.endsCompleted}${endCap}</td>
            <td>${lastArrows}</td>
            <td class="mono">${r.tensAndXs} / ${r.xs}</td>
            <td class="mono">${r.averagePerArrow.toFixed(2)}</td>
            <td class="mono" style="font-size:1rem; font-weight:800; color:var(--gold-300);">${r.totalScore}</td>
            <td>
              <button type="button" class="btn-secondary inspect-btn" data-id="${r.id}" style="padding:5px 10px; font-size:0.75rem;">İncele</button>
            </td>
          </tr>
        `;
      })
      .join('');

    els.athletesTbody.querySelectorAll('.inspect-btn').forEach((btn) => {
      btn.addEventListener('click', () => openInspector(btn.dataset.id));
    });
  }

  function renderPulseFeed() {
    if (Admin.pulseHistory.length === 0) {
      els.pulseFeed.innerHTML = '<div class="empty-state" style="padding:18px 8px;">Sporcular seri girdikçe burada anlık görünür.</div>';
      return;
    }
    els.pulseFeed.innerHTML = Admin.pulseHistory
      .map((p) => {
        const t = new Date(p.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const pills = p.arrows.map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${a}</span>`).join('');
        return `
          <div class="pulse-item ${p.isPerfectEnd ? 'perfect' : ''}">
            <div style="display:flex; justify-content:space-between; gap:6px; margin-bottom:4px;">
              <strong>${escapeHtml(p.name)}</strong>
              <span class="mono" style="color:var(--text-muted); font-size:0.72rem;">${t}</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
              <div>${pills}</div>
              <span class="mono" style="color:var(--gold-300); font-weight:700;">S${p.endNumber}: +${p.endTotal} (Top: ${p.totalScore})</span>
            </div>
            <div style="font-size:0.72rem; color:var(--text-secondary); margin-top:3px;">
              ${p.mode === 'competition' ? '🏆 Müsabaka' : '🎯 Antrenman'} • ${escapeHtml(p.disciplineShort)}
              ${p.isPerfectEnd ? ' • ⭐ MÜKEMMEL SERİ!' : ''}
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderMeta() {
    if (!Admin.meta) return;
    const s = Admin.meta.settings;

    els.driveWebhookInput.value = s.driveWebhookUrl || '';
    els.driveAutoSyncChk.checked = Boolean(s.driveAutoSync);
    els.settingSessionTitle.value = s.sessionTitle || '';
    els.settingCompLocked.checked = Boolean(s.competitionLocked);

    const hasLinks = Boolean(s.driveFolderUrl || s.driveSheetUrl);
    els.driveLinksBox.classList.toggle('hidden', !hasLinks);
    if (s.driveFolderUrl) els.driveFolderLink.href = s.driveFolderUrl;
    if (s.driveSheetUrl) els.driveSheetLink.href = s.driveSheetUrl;

    // Sync logs
    const logs = Admin.meta.syncLogs || [];
    if (logs.length === 0) {
      els.driveSyncLogs.innerHTML = '<div class="empty-state" style="padding:14px;">Henüz Google Drive senkronizasyonu yapılmadı.</div>';
    } else {
      els.driveSyncLogs.innerHTML = logs
        .map((l) => {
          const dt = new Date(l.at).toLocaleString('tr-TR');
          return `
            <div class="pulse-item" style="border-left:3px solid ${l.ok ? '#34d399' : '#fb7185'};">
              <div style="display:flex; justify-content:space-between; font-size:0.74rem; color:var(--text-muted);">
                <span>${l.ok ? '✅ Başarılı' : '❌ Hata'} (${escapeHtml(l.trigger)})</span>
                <span class="mono">${dt}</span>
              </div>
              <div style="margin-top:3px;">${escapeHtml(l.message)}</div>
            </div>
          `;
        })
        .join('');
    }

    // Archives
    const archives = Admin.meta.archives || [];
    if (archives.length === 0) {
      els.archivesList.innerHTML = '<div class="empty-state">Henüz arşivlenmiş oturum yok.</div>';
    } else {
      els.archivesList.innerHTML = archives
        .map((a) => {
          const dt = new Date(a.archivedAt).toLocaleString('tr-TR');
          return `
            <div class="pulse-item">
              <div style="font-weight:700; color:var(--gold-300);">${escapeHtml(a.title)}</div>
              <div style="font-size:0.76rem; color:var(--text-secondary); margin-top:3px;">
                📅 ${dt} • 👥 ${a.athleteCount} sporcu
              </div>
            </div>
          `;
        })
        .join('');
    }

    renderTopKPIs();
  }

  function renderProjector() {
    if (els.projectorOverlay.classList.contains('hidden') || !Admin.config || !Admin.leaderboards) return;
    const { disciplines, disciplineOrder } = Admin.config;

    document.querySelectorAll('.proj-mode-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.projMode === Admin.projMode);
    });

    const medals = ['🥇', '🥈', '🥉'];
    els.projectorGrid.innerHTML = disciplineOrder
      .map((discId) => {
        const d = disciplines[discId];
        const list = Admin.leaderboards.boards?.[Admin.projMode]?.[discId] || [];
        const rowsHtml =
          list.length === 0
            ? '<div class="empty-state" style="padding:20px;">Bu kategoride henüz atış yok</div>'
            : list
                .slice(0, 8)
                .map(
                  (r, i) => `
                  <div style="display:grid; grid-template-columns:40px 1fr 68px 66px 76px; align-items:center; gap:8px; padding:8px 10px; border-radius:9px; background:${i === 0 ? 'rgba(212,175,55,0.18)' : 'rgba(4,11,22,0.58)'}; border:1px solid ${i === 0 ? 'rgba(212,175,55,0.48)' : 'rgba(148,163,184,0.12)'}; margin-bottom:6px;">
                    <span class="mono" style="font-weight:800; color:var(--gold-300);">${medals[i] || `#${r.rank}`}</span>
                    <span style="font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(r.name)}</span>
                    <span class="mono" style="font-size:0.8rem; color:var(--text-secondary);">S${r.endsCompleted}</span>
                    <span class="mono" style="font-size:0.8rem; color:var(--text-secondary);">${r.tensAndXs}/${r.xs}</span>
                    <span class="mono" style="text-align:right; font-size:1.15rem; font-weight:800; color:var(--gold-300);">${r.totalScore}</span>
                  </div>
                `
                )
                .join('');

        return `
          <div class="panel-card" style="padding:14px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid var(--border-subtle);">
              <div>
                <div style="font-family:var(--font-display); font-size:1.05rem; font-weight:700; color:#fff;">${escapeHtml(d.name)}</div>
                <div style="font-size:0.75rem; color:var(--gold-300);">${d.distance} • ${d.arrowsPerEnd} Ok/Seri • Maks ${d.maxScore}</div>
              </div>
              <span class="badge badge-disc">${list.length} Sporcu</span>
            </div>
            ${rowsHtml}
          </div>
        `;
      })
      .join('');
  }

  // ==========================================================================
  // ATHLETE SCORECARD INSPECTOR
  // ==========================================================================
  async function openInspector(athleteId) {
    try {
      const resp = await fetch(`/api/athletes/${encodeURIComponent(athleteId)}`);
      const data = await resp.json();
      if (!data.ok || !data.athlete) {
        showToast('Sporcu detayı yüklenemedi.', 'error');
        return;
      }
      const ath = data.athlete;
      const disc = Admin.config?.disciplines?.[ath.disciplineId];
      Admin.inspectingId = ath.id;

      els.inspTitle.textContent = ath.rankTitle ? `${ath.name} (${ath.rankTitle})` : ath.name;
      els.inspSubtitle.textContent = `${ath.mode === 'competition' ? '🏆 Müsabaka' : '🎯 Antrenman'} • ${disc?.name || ath.disciplineId} • Sıra: #${data.rankInfo?.rank || '-'}/${data.rankInfo?.totalInDiscipline || '-'}`;

      els.inspSummaryKpis.innerHTML = `
        <div class="kpi-tile primary"><div class="kpi-label">Toplam</div><div class="kpi-value">${ath.totalScore}</div></div>
        <div class="kpi-tile"><div class="kpi-label">1. / 2. Yarı</div><div class="kpi-value" style="font-size:1rem;">${ath.firstHalfScore}/${ath.secondHalfScore}</div></div>
        <div class="kpi-tile"><div class="kpi-label">10 + X</div><div class="kpi-value">${ath.tensAndXs}</div></div>
        <div class="kpi-tile"><div class="kpi-label">X</div><div class="kpi-value">${ath.xs}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Ok Ort.</div><div class="kpi-value">${ath.averagePerArrow.toFixed(2)}</div></div>
      `;

      if (ath.ends.length === 0) {
        els.inspEndsTbody.innerHTML = '<tr><td colspan="5" class="empty-state">Henüz seri kaydedilmemiş.</td></tr>';
      } else {
        els.inspEndsTbody.innerHTML = ath.ends
          .map((e) => {
            const pills = e.arrows.map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${a}</span>`).join('');
            const tm = new Date(e.recordedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
            return `
              <tr>
                <td class="mono" style="font-weight:700; color:var(--gold-300);">S${e.endNumber}</td>
                <td>${pills}</td>
                <td class="mono" style="font-weight:700;">${e.endTotal}</td>
                <td class="mono" style="font-weight:800; color:var(--gold-300);">${e.runningTotal}</td>
                <td class="mono" style="font-size:0.76rem; color:var(--text-muted);">${tm}${e.editedAt ? ' (Düz.)' : ''}</td>
              </tr>
            `;
          })
          .join('');
      }

      els.inspectorModal.classList.remove('hidden');
    } catch {
      showToast('Sporcu bilgisi alınamadı.', 'error');
    }
  }

  // ==========================================================================
  // DOWNLOAD HELPERS
  // ==========================================================================
  async function downloadAdminFile(endpoint, fallbackName) {
    try {
      const resp = await adminFetch(endpoint);
      if (!resp.ok) throw new Error('İndirme başarısız.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`${fallbackName} indirildi.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function triggerDriveSync(reason = 'manual') {
    showToast('☁️ Google Drive bulut yedeklemesi başlatıldı...');
    try {
      const resp = await adminFetch('/api/admin/drive/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        showToast(data.error || 'Google Drive senkronizasyonu başarısız.', 'error');
        return;
      }
      showToast(`✅ ${data.rowsCount} sporcu kaydı Google Drive'a kaydedildi!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ==========================================================================
  // BOOTSTRAP AUTHENTICATED SESSION
  // ==========================================================================
  async function bootAuthenticatedAdmin() {
    try {
      const [cfgResp, ovResp, qrResp, gsResp] = await Promise.all([
        fetch('/api/config'),
        adminFetch('/api/admin/overview'),
        fetch('/api/qr'),
        fetch('/api/drive-script'),
      ]);

      const cfg = await cfgResp.json();
      const ov = await ovResp.json();
      const qr = await qrResp.json();
      const gs = await gsResp.json();

      if (!ov.ok) throw new Error('Yetkilendirme başarısız');

      Admin.config = cfg;
      Admin.leaderboards = ov.leaderboards;
      Admin.athletesMap = ov.athletes || {};
      Admin.meta = ov.meta;

      if (qr.ok) {
        els.qrImg.src = qr.qrDataUrl;
        els.joinUrl.textContent = qr.url;
      }
      if (gs.ok) {
        els.appsScriptPreview.value = gs.content;
      }

      showDashboard();
      renderMeta();
      renderLiveTable();

      // Connect real-time Socket.IO as Admin
      if (Admin.socket) Admin.socket.disconnect();
      Admin.socket = io({ transports: ['websocket', 'polling'] });
      Admin.socket.on('connect', () => {
        Admin.socket.emit('admin:subscribe', { token: Admin.token });
      });
      Admin.socket.on('leaderboards:update', (data) => {
        Admin.leaderboards = data;
        renderTopKPIs();
        renderLiveTable();
        renderProjector();
      });
      Admin.socket.on('admin:meta', (meta) => {
        Admin.meta = meta;
        renderMeta();
      });
      Admin.socket.on('admin:scorePulse', (pulse) => {
        Admin.pulseHistory.unshift(pulse);
        if (Admin.pulseHistory.length > 30) Admin.pulseHistory.pop();
        renderPulseFeed();
      });
    } catch {
      showAuthGate();
    }
  }

  // ==========================================================================
  // EVENT BINDINGS
  // ==========================================================================
  function bindEvents() {
    // Gate Login
    els.gateLoginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = els.gatePinInput.value.trim();
      if (!pin) return;
      try {
        const resp = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          showToast(data.error || 'Hatalı PIN kodu.', 'error');
          return;
        }
        Admin.token = data.token;
        sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
        els.gatePinInput.value = '';
        await bootAuthenticatedAdmin();
      } catch {
        showToast('Sunucuya bağlanılamadı.', 'error');
      }
    });

    // Safe Logout
    els.logoutBtn.addEventListener('click', async () => {
      try {
        await adminFetch('/api/admin/logout', { method: 'POST' });
      } catch {
        // ignore
      }
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      Admin.token = '';
      if (Admin.socket) Admin.socket.disconnect();
      showAuthGate();
      showToast('Yönetici oturumu güvenli şekilde kapatıldı.');
    });

    // Admin Main Tabs
    document.querySelectorAll('[data-adm-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        Admin.activeTab = btn.dataset.admTab;
        document.querySelectorAll('[data-adm-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        els.paneLive.classList.toggle('hidden', Admin.activeTab !== 'live');
        els.paneDrive.classList.toggle('hidden', Admin.activeTab !== 'drive');
        els.paneSessions.classList.toggle('hidden', Admin.activeTab !== 'sessions');
      });
    });

    // Competition vs Training Mode Switch in Live Tab
    document.querySelectorAll('.adm-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Admin.mode = btn.dataset.mode;
        renderLiveTable();
      });
    });

    els.searchInput.addEventListener('input', () => {
      Admin.searchQuery = els.searchInput.value;
      renderLiveTable();
    });

    // Copy Join URL
    els.copyJoinUrlBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(els.joinUrl.textContent);
        showToast('Katılım bağlantısı kopyalandı!', 'success');
      } catch {
        showToast('Bağlantıyı manuel kopyalayabilirsiniz.');
      }
    });

    // Google Drive Config Save
    els.driveConfigForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const resp = await adminFetch('/api/admin/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            driveWebhookUrl: els.driveWebhookInput.value.trim(),
            driveAutoSync: els.driveAutoSyncChk.checked,
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'Kaydedilemedi.');
        Admin.meta = data.meta;
        renderMeta();
        showToast('Google Drive bulut ayarları kaydedildi!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    els.driveSyncNowBtn.addEventListener('click', () => triggerDriveSync('manual'));
    els.quickDriveSyncBtn.addEventListener('click', () => triggerDriveSync('quick_header'));

    els.driveRestoreBtn.addEventListener('click', async () => {
      if (!confirm('Google Drive üzerindeki son yedek yüklenecek ve mevcut aktif liste güncellenecek. Onaylıyor musunuz?')) return;
      try {
        const resp = await adminFetch('/api/admin/drive/restore', { method: 'POST' });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          showToast(data.error || 'Geri yükleme başarısız.', 'error');
          return;
        }
        showToast(`✅ Drive'dan ${data.restoredAthletes} sporcu kaydı geri yüklendi!`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    els.copyAppsScriptBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(els.appsScriptPreview.value);
        showToast('Google Apps Script kodu panoya kopyalandı!', 'success');
      } catch {
        els.appsScriptPreview.select();
        document.execCommand('copy');
        showToast('Kod kopyalandı!', 'success');
      }
    });

    // Exports & Imports
    const todayStamp = new Date().toISOString().slice(0, 10);
    els.exportCsvAllBtn.addEventListener('click', () =>
      downloadAdminFile('/api/admin/export/csv?mode=all', `MSU_DAMYO_Okculuk_Tumu_${todayStamp}.csv`)
    );
    els.exportCsvCompBtn.addEventListener('click', () =>
      downloadAdminFile('/api/admin/export/csv?mode=competition', `MSU_DAMYO_Okculuk_Musabaka_${todayStamp}.csv`)
    );
    els.exportCsvTrainBtn.addEventListener('click', () =>
      downloadAdminFile('/api/admin/export/csv?mode=training', `MSU_DAMYO_Okculuk_Antrenman_${todayStamp}.csv`)
    );
    els.exportJsonBtn.addEventListener('click', () =>
      downloadAdminFile('/api/admin/export/json', `MSU_DAMYO_Okculuk_Yedek_${todayStamp}.json`)
    );

    els.importJsonInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        const resp = await adminFetch('/api/admin/import/json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(json),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'Yüklenemedi.');
        showToast(`✅ ${data.count} sporcu kaydı JSON yedeğinden yüklendi!`, 'success');
      } catch (err) {
        showToast(`JSON hatası: ${err.message}`, 'error');
      } finally {
        els.importJsonInput.value = '';
      }
    });

    // Session Settings
    els.sessionSettingsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const body = {
          sessionTitle: els.settingSessionTitle.value.trim(),
          competitionLocked: els.settingCompLocked.checked,
        };
        if (els.settingNewPin.value.trim()) {
          body.newPin = els.settingNewPin.value.trim();
        }
        const resp = await adminFetch('/api/admin/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'Kaydedilemedi.');
        Admin.meta = data.meta;
        els.settingNewPin.value = '';
        renderMeta();
        showToast('Oturum ayarları güncellendi!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Archive & Reset buttons
    document.querySelectorAll('.archive-reset-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.dataset.resetMode;
        const label = mode === 'competition' ? 'Müsabaka' : mode === 'training' ? 'Antrenman' : 'TÜM';
        if (!confirm(`${label} kayıtları arşive kaldırılıp yeni oturum başlatılsın mı?`)) return;
        try {
          const resp = await adminFetch('/api/admin/archive-and-reset', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode }),
          });
          const data = await resp.json();
          if (!resp.ok || !data.ok) throw new Error(data.error || 'Arşivlenemedi.');
          Admin.meta = data.meta;
          renderMeta();
          showToast(`📦 ${data.archivedCount} sporcu arşivlendi ve liste temizlendi.`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Inspector Modal
    const closeInspector = () => {
      els.inspectorModal.classList.add('hidden');
      Admin.inspectingId = null;
    };
    els.closeInspectorBtn.addEventListener('click', closeInspector);
    els.closeInspectorBtn2.addEventListener('click', closeInspector);
    els.inspectorModal.addEventListener('click', (e) => {
      if (e.target === els.inspectorModal) closeInspector();
    });
    els.inspDeleteBtn.addEventListener('click', async () => {
      if (!Admin.inspectingId) return;
      if (!confirm('Bu sporcunun mevcut oturumdaki tüm skorları silinsin mi?')) return;
      try {
        const resp = await adminFetch(`/api/admin/athletes/${encodeURIComponent(Admin.inspectingId)}`, {
          method: 'DELETE',
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'Silinemedi.');
        closeInspector();
        showToast('Sporcu kaydı silindi.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Projector Broadcast Mode
    els.openProjectorBtn.addEventListener('click', () => {
      Admin.projMode = Admin.mode;
      els.projectorOverlay.classList.remove('hidden');
      renderProjector();
    });
    els.closeProjectorBtn.addEventListener('click', () => {
      els.projectorOverlay.classList.add('hidden');
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    });
    els.projFullscreenBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        els.projectorOverlay.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    document.querySelectorAll('.proj-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Admin.projMode = btn.dataset.projMode;
        renderProjector();
      });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    if (Admin.token) {
      bootAuthenticatedAdmin();
    } else {
      showAuthGate();
    }
  });
})();
