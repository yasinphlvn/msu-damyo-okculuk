/* ==========================================================================
   OKZAR: Admin Command Center Client
   ========================================================================== */

(function () {
  'use strict';

  // The manager enters every club with one sign-in; a coach's sign-in belongs to one club
  const { isManager } = window.Club;
  const ADMIN_TOKEN_KEY = isManager ? 'okzar_owner_token' : window.Club.key('msu_damyo_admin_token');
  const $ = (id) => document.getElementById(id);

  function getSavedToken() {
    try {
      return localStorage.getItem(ADMIN_TOKEN_KEY) || sessionStorage.getItem(ADMIN_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveToken(token) {
    try {
      localStorage.setItem(ADMIN_TOKEN_KEY, token);
    } catch {
      // ignore
    }
    try {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    } catch {
      // ignore
    }
  }

  function clearSavedToken() {
    try {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      // ignore
    }
    try {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      // ignore
    }
  }

  const Admin = {
    token: getSavedToken(),
    socket: null,
    config: null,
    leaderboards: null,
    athletesMap: {},
    meta: null,
    qrInfo: null,
    qrTarget: 'auto',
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
    dashboard: $('admin-dashboard'),
    sessionHeading: $('admin-session-heading'),
    liveClock: $('adm-live-clock'),

    kpiTotal: $('adm-kpi-total'),
    kpiComp: $('adm-kpi-comp'),
    kpiTrain: $('adm-kpi-train'),
    kpiDriveCard: $('adm-kpi-drive-card'),
    kpiDrive: $('adm-kpi-drive'),

    paneLive: $('adm-pane-live'),
    paneAnalytics: $('adm-pane-analytics'),
    paneDrive: $('adm-pane-drive'),
    paneSessions: $('adm-pane-sessions'),
    paneProfiles: $('adm-pane-profiles'),
    paneBrackets: $('adm-pane-brackets'),
    profilesTbody: $('profiles-tbody'),
    profilesDriveWarning: $('profiles-drive-warning'),
    profilesRefreshBtn: $('profiles-refresh-btn'),

    anlDaysSelect: $('anl-days-select'),
    anlModeSelect: $('anl-mode-select'),
    anlDiscSelect: $('anl-disc-select'),
    anlSearchInput: $('anl-search-input'),
    anlRefreshBtn: $('anl-refresh-btn'),
    anlExportHistoryBtn: $('anl-export-history-btn'),
    anlKpiRecords: $('anl-kpi-records'),
    anlKpiAthletes: $('anl-kpi-athletes'),
    anlKpiArrows: $('anl-kpi-arrows'),
    anlSubAthletes: $('anl-sub-athletes'),
    anlSubHistory: $('anl-sub-history'),
    anlAthletesTbody: $('anl-athletes-tbody'),
    anlHistoryTbody: $('anl-history-tbody'),

    searchInput: $('adm-search-input'),
    discFilterBar: $('adm-disc-filter-bar'),
    athletesTbody: $('adm-athletes-tbody'),
    qrModeBadge: $('adm-qr-mode-badge'),
    qrTargetBar: $('adm-qr-target-bar'),
    qrImg: $('adm-qr-img'),
    joinUrl: $('adm-join-url'),
    joinCodePill: $('adm-join-code-pill'),
    enlargeQrBtn: $('enlarge-qr-btn'),
    copyJoinUrlBtn: $('copy-join-url-btn'),
    shareInviteBtn: $('share-invite-btn'),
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
    driveArchiveStatus: $('drive-archive-status'),
    driveArchiveNowBtn: $('drive-archive-now-btn'),
    anlArchiveWarning: $('anl-archive-warning'),
    copyAppsScriptBtn: $('copy-apps-script-btn'),
    appsScriptPreview: $('apps-script-preview'),

    exportCsvAllBtn: $('export-csv-all-btn'),
    exportCsvCompBtn: $('export-csv-comp-btn'),
    exportCsvTrainBtn: $('export-csv-train-btn'),
    exportJsonBtn: $('export-json-btn'),
    importJsonInput: $('import-json-input'),

    sessionSettingsForm: $('session-settings-form'),
    settingSessionTitle: $('setting-session-title'),
    settingJoinCode: $('setting-join-code'),
    genJoinCodeBtn: $('gen-join-code-btn'),
    settingRequireJoinCode: $('setting-require-join-code'),
    settingPublicUrl: $('setting-public-url'),
    settingNewPin: $('setting-new-pin'),
    settingCompLocked: $('setting-comp-locked'),
    archivesList: $('adm-archives-list'),

    inspectorModal: $('inspector-modal'),
    inspTitle: $('insp-title'),
    inspSubtitle: $('insp-subtitle'),
    inspSummaryKpis: $('insp-summary-kpis'),
    inspEndsTbody: $('insp-ends-tbody'),
    inspCorrections: $('insp-corrections'),
    inspReleaseBtn: $('insp-release-device-btn'),
    inspDeleteBtn: $('insp-delete-athlete-btn'),
    inspOpenAnalyticsBtn: $('insp-open-analytics-btn'),
    closeInspectorBtn: $('close-inspector-btn'),
    closeInspectorBtn2: $('close-inspector-btn-2'),

    panePdf: $('adm-pane-pdf'),
    pdfDaysSelect: $('pdf-days-select'),
    pdfModeSelect: $('pdf-mode-select'),
    pdfDiscSelect: $('pdf-disc-select'),
    pdfSearchInput: $('pdf-search-input'),
    pdfOptSummary: $('pdf-opt-summary'),
    pdfOptAnalysis: $('pdf-opt-analysis'),
    pdfOptEnds: $('pdf-opt-ends'),
    pdfOptHistory: $('pdf-opt-history'),
    pdfSelectAll: $('pdf-select-all'),
    pdfSelectedCount: $('pdf-selected-count'),
    pdfAthletesTbody: $('pdf-athletes-tbody'),
    pdfCreateBtn: $('pdf-create-btn'),
    reportView: $('report-view'),
    reportViewTitle: $('report-view-title'),
    reportSaveBtn: $('report-save-btn'),
    reportCloseBtn: $('report-close-btn'),
    reportPages: $('report-pages'),

    anlModal: $('athlete-analytics-modal'),
    anlModalName: $('anl-modal-name'),
    anlModalSub: $('anl-modal-sub'),
    anlModalCsvBtn: $('anl-modal-csv-btn'),
    anlModalPrintBtn: $('anl-modal-print-btn'),
    closeAnlModalBtn: $('close-anl-modal-btn'),
    anlModalKpis: $('anl-modal-kpis'),
    anlModalInsights: $('anl-modal-insights'),
    anlChartTimeline: $('anl-chart-timeline'),
    anlChartEnds: $('anl-chart-ends'),
    anlModalDistribution: $('anl-modal-distribution'),
    anlModalDisciplines: $('anl-modal-disciplines'),
    anlModalSessions: $('anl-modal-sessions'),

    qrModal: $('qr-fullscreen-modal'),
    qrModalModeSub: $('qr-modal-mode-sub'),
    qrModalImg: $('qr-modal-img'),
    qrModalUrl: $('qr-modal-url'),
    qrModalCodeBox: $('qr-modal-code-box'),
    qrModalCodeVal: $('qr-modal-code-val'),
    qrModalShareBtn: $('qr-modal-share-btn'),
    closeQrModalBtn: $('close-qr-modal-btn'),
    closeQrModalBtn2: $('close-qr-modal-btn-2'),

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
    const resp = await fetch(window.Club.api(url), { ...options, headers });
    if (resp.status === 401) {
      clearSavedToken();
      Admin.token = '';
      showAuthGate();
      throw new Error('Oturum süresi doldu, lütfen yeniden giriş yapın.');
    }
    return resp;
  }

  function useToken(token) {
    Admin.token = token;
    saveToken(token);
    if (Admin.socket?.connected) Admin.socket.emit('admin:subscribe', { token });
  }

  function showAuthGate() {
    if (isManager) {
      window.location.href = '/yonetici';
      return;
    }
    els.dashboard.classList.add('hidden');
    els.authGate.classList.remove('hidden');
    window.CoachGate.open();
  }

  function formatDateTR(iso) {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function formatTimeTR(iso) {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  }

  function formatDateTimeTR(iso) {
    return `${formatDateTR(iso)} ${formatTimeTR(iso)}`;
  }

  function switchAdminTab(tabName) {
    Admin.activeTab = tabName;
    document.querySelectorAll('[data-adm-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.admTab === tabName);
    });
    els.paneLive.classList.toggle('hidden', tabName !== 'live');
    if (els.paneAnalytics) els.paneAnalytics.classList.toggle('hidden', tabName !== 'analytics');
    if (els.panePdf) els.panePdf.classList.toggle('hidden', tabName !== 'pdf');
    els.paneDrive.classList.toggle('hidden', tabName !== 'drive');
    els.paneSessions.classList.toggle('hidden', tabName !== 'sessions');
    els.paneProfiles.classList.toggle('hidden', tabName !== 'profiles');
    els.paneBrackets.classList.toggle('hidden', tabName !== 'brackets');
    $('adm-pane-clock').classList.toggle('hidden', tabName !== 'clock');
    $('adm-pane-honors').classList.toggle('hidden', tabName !== 'honors');
    $('adm-pane-penalties').classList.toggle('hidden', tabName !== 'penalties');
    if (tabName === 'penalties') window.ArcheryAdminPenalties.load();
    $('adm-pane-announcements').classList.toggle('hidden', tabName !== 'announcements');
    if (tabName === 'announcements') window.AdminAnnouncements.load();
    $('adm-pane-attendance').classList.toggle('hidden', tabName !== 'attendance');
    if (tabName === 'attendance') window.AdminAttendance.load();
    $('adm-pane-weekly').classList.toggle('hidden', tabName !== 'weekly');
    if (tabName === 'weekly') window.AdminWeekly.show();
    if (tabName === 'profiles') loadProfiles();
    $('adm-pane-coaches').classList.toggle('hidden', tabName !== 'coaches');
    if (tabName === 'coaches') window.AdminCoaches.load();
    if (tabName === 'analytics') {
      loadAnalyticsAndHistory();
    }
    if (tabName === 'pdf') {
      loadPdfAthletes();
    }
  }

  async function vacateBelt(disciplineId, name) {
    if (!window.confirm(`${name} kemeri sahibinden alınsın mı? Sonraki düelloyu kazanan kayıtlı sporcu kemeri alır.`)) return;
    try {
      const data = await (await adminFetch(`/api/admin/belts/${disciplineId}/vacate`, { method: 'POST' })).json();
      if (!data.ok) throw new Error(data.error);
      showToast('Kemer boşa çıkarıldı.', 'success');
    } catch (err) {
      showToast(err.message || 'Kemer işlemi tamamlanamadı.', 'error');
    }
  }

  let clockTimer = null;
  function startLiveClock() {
    if (!els.liveClock) return;
    const tick = () => {
      els.liveClock.textContent = `📅 ${formatDateTR()} • ${formatTimeTR()}`;
    };
    tick();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(tick, 1000);
  }

  function showDashboard() {
    els.authGate.classList.add('hidden');
    els.dashboard.classList.remove('hidden');
    startLiveClock();
  }

  // ==========================================================================
  // RENDERING
  // ==========================================================================
  function renderTopKPIs() {
    if (!Admin.leaderboards) return;
    const c = Admin.leaderboards.counts;
    els.sessionHeading.textContent = Admin.leaderboards.sessionTitle || 'OKZAR';
    els.projSessionTitle.textContent = Admin.leaderboards.sessionTitle || 'OKZAR';
    els.kpiTotal.textContent = `${c.totalAthletes} / ${c.onlineCount}`;
    els.kpiComp.textContent = `${c.competition.total}`;
    els.kpiTrain.textContent = `${c.training.total}`;

    const s = Admin.meta?.settings;
    if (s) {
      if (!s.driveConnected) {
        els.kpiDrive.textContent = '⚙️ Drive Bağla';
        els.kpiDrive.style.color = '#fbbf24';
      } else if (s.driveSyncInFlight || s.driveSyncPending) {
        els.kpiDrive.textContent = '🔄 Drive Kaydediyor...';
        els.kpiDrive.style.color = '#38bdf8';
      } else if (s.lastDriveSyncAt) {
        const dt = formatDateTimeTR(s.lastDriveSyncAt);
        els.kpiDrive.textContent = s.lastDriveSyncStatus === 'Başarılı' ? `✓ ${dt.slice(0, 16)}` : '⚠️ Yeniden Deneniyor';
        els.kpiDrive.style.color = s.lastDriveSyncStatus === 'Başarılı' ? '#34d399' : '#fbbf24';
      } else {
        els.kpiDrive.textContent = '✓ Bağlı (Hazır)';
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
      els.athletesTbody.innerHTML = '<tr><td colspan="10" class="empty-state">Seçilen mod ve kategoride henüz sporcu bulunmuyor.</td></tr>';
      return;
    }

    els.athletesTbody.innerHTML = rows
      .map((r) => {
        const lastArrows = r.lastEnd
          ? r.lastEnd.arrows.map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${a}</span>`).join('')
          : '<span style="color:var(--text-muted);">—</span>';
        const endCap = r.mode === 'competition' ? `/${r.officialEnds}` : r.trainingTargetEnds > 0 ? `/${r.trainingTargetEnds}` : '';
        const tsRef = r.updatedAt || r.createdAt;
        return `
          <tr>
            <td class="mono" style="font-weight:800; color:var(--gold-300);">${r.rank ? `#${r.rank}` : '—'}</td>
            <td>
              <span class="online-dot ${r.online ? 'on' : ''}"></span>
              <strong>${window.UI.rowPhotoHtml(r)}${escapeHtml(r.name)}</strong>${window.Honors.badge(r)}${window.Penalty.badge(r.penalty)}
              ${r.rankTitle ? `<div style="font-size:0.72rem; color:var(--text-muted); margin-left:14px;">${escapeHtml(r.rankTitle)}</div>` : ''}
            </td>
            <td><span class="badge badge-disc">${escapeHtml(r.disciplineShort)}</span></td>
            <td class="mono">${r.endsCompleted}${endCap}</td>
            <td>${lastArrows}</td>
            <td class="mono">${r.tensAndXs} / ${r.xs}</td>
            <td class="mono">${r.averagePerArrow.toFixed(2)}</td>
            <td class="mono" style="font-size:1rem; font-weight:800; color:var(--gold-300);">${window.Penalty.score(r)}</td>
            <td class="mono" style="font-size:0.73rem; color:var(--text-secondary); white-space:nowrap;">
              <div>${formatDateTR(tsRef)}</div>
              <div style="color:var(--gold-300);">${formatTimeTR(tsRef)}</div>
            </td>
            <td>
              <button type="button" class="btn-secondary inspect-btn" data-id="${r.id}" style="padding:5px 10px;">İncele</button>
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
        const dt = formatDateTimeTR(p.at);
        const pills = p.arrows.map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${a}</span>`).join('');
        return `
          <div class="pulse-item ${p.isPerfectEnd ? 'perfect' : ''}">
            <div style="display:flex; justify-content:space-between; gap:6px; margin-bottom:4px;">
              <strong>${escapeHtml(p.name)}</strong>
              <span class="mono" style="color:var(--text-muted); font-size:0.72rem;">${dt}</span>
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

  function renderArchiveStatus() {
    const a = Admin.meta.driveArchive || {};
    let text = 'Son atışından 24 saat geçen kayıtlar Drive\'a yazılır, doğrulanır ve uygulamadan silinir.';
    let color = '';
    if (!Admin.meta.settings.driveConnected) {
      text = 'Google Drive bağlı değil. Bağlanana kadar hiçbir kayıt silinmez.';
      color = '#fbbf24';
    } else if (a.error) {
      text = `${a.error} Bekleyen ${a.waitingCount} kayıt silinmedi, uygulamada duruyor.`;
      color = '#fbbf24';
    } else if (a.lastArchivedAt) {
      text += ` Son arşivleme: ${formatDateTimeTR(a.lastArchivedAt)} (${a.lastArchivedCount} kayıt).`;
    }
    els.driveArchiveStatus.textContent = text;
    els.driveArchiveStatus.style.color = color;
  }

  function renderArchiveWarning(archive) {
    const failed = archive?.ok === false;
    els.anlArchiveWarning.classList.toggle('hidden', !failed);
    els.anlArchiveWarning.textContent = failed
      ? `⚠️ Drive arşivi okunamadı, 24 saatten eski kayıtlar eksik olabilir: ${archive.error}`
      : '';
  }

  function renderMeta() {
    if (!Admin.meta) return;
    const s = Admin.meta.settings;
    const { isSystem, hasOwner } = Admin.meta;
    window.AdminCoaches.setCount(Admin.meta.coachResets);
    window.AdminPhotos.setCount(Admin.meta.pendingPhotos, Admin.meta.pendingProfiles, Admin.meta.pendingResets, Admin.meta.openReports);
    document.body.classList.toggle('no-system', !isSystem);
    if (!isSystem && Admin.activeTab === 'drive') switchAdminTab('live');
    $('owner-setup-note').classList.toggle('hidden', hasOwner || !isSystem);
    $('setting-approve-athletes').checked = Admin.meta.settings.approveAthletes;
    window.AdminClub.render(Admin.meta.club);

    els.driveWebhookInput.value = s.driveWebhookUrl || '';
    els.driveAutoSyncChk.checked = Boolean(s.driveAutoSync);
    els.settingSessionTitle.value = s.sessionTitle || '';
    if (els.settingJoinCode) els.settingJoinCode.value = s.joinCode || '';
    if (els.settingRequireJoinCode) els.settingRequireJoinCode.checked = Boolean(s.requireJoinCode);
    if (els.settingPublicUrl) els.settingPublicUrl.value = s.publicUrl || '';
    els.settingCompLocked.checked = Boolean(s.competitionLocked);

    const hasLinks = Boolean(s.driveFolderUrl || s.driveSheetUrl);
    els.driveLinksBox.classList.toggle('hidden', !hasLinks);
    if (s.driveFolderUrl) els.driveFolderLink.href = s.driveFolderUrl;
    if (s.driveSheetUrl) els.driveSheetLink.href = s.driveSheetUrl;

    renderArchiveStatus();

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

    const showBrackets = Admin.projMode === 'brackets';
    const showClock = Admin.projMode === 'clock';
    const showHonors = Admin.projMode === 'honors';
    const showFinal = Admin.projMode === 'final';
    els.projectorGrid.classList.toggle('hidden', showBrackets || showClock || showHonors || showFinal);
    $('final-stage').classList.toggle('hidden', !showFinal);
    els.projectorOverlay.classList.toggle('finals', showFinal);
    window.FinalNight.setOn(showFinal);
    $('projector-honors').classList.toggle('hidden', !showHonors);
    $('projector-brackets').classList.toggle('hidden', !showBrackets);
    $('proj-clock').classList.toggle('hidden', !showClock);
    els.projectorOverlay.classList.toggle('clocking', showClock);
    window.ArcheryAdminClock.setProjecting(showClock || showFinal); // Final Gecesi süreyi kendi şeridinde gösterir
    if (showHonors) $('projector-honors').innerHTML = window.Honors.boardHtml();
    if (showBrackets || showClock || showHonors || showFinal) return;

    const boards = Admin.leaderboards.boards?.[Admin.projMode] || {};
    // Boş kategoriler perdede yer kaplamasın
    const busy = disciplineOrder.filter((id) => boards[id]?.length);
    const shown = busy.length ? busy : disciplineOrder;
    if (els.projectorGrid.dataset.shown !== shown.join()) {
      els.projectorGrid.dataset.shown = shown.join();
      els.projectorGrid.innerHTML = shown
        .map((id) => {
          const d = disciplines[id];
          return `<section class="proj-board"><h3>${escapeHtml(d.name)}<small>${d.officialEnds} seri × ${d.arrowsPerEnd} ok, en çok ${d.maxScore}</small></h3><ol class="rows" data-disc="${id}"></ol></section>`;
        })
        .join('');
    }
    for (const id of shown) {
      window.UI.renderRows(
        els.projectorGrid.querySelector(`[data-disc="${id}"]`),
        projectorRows(boards[id] || [])
          .map(
            (r) => `
            <li class="row ${window.Penalty.rowClass(r)}" data-id="${escapeHtml(r.id)}">
              <span class="row-rank">${window.Penalty.rank(r)}</span>
              <span class="row-main"><strong>${window.UI.rowPhotoHtml(r)}${escapeHtml(r.name)}${window.Honors.badge(r)}${window.Penalty.badge(r.penalty)}</strong><small><span>Seri ${r.endsCompleted}</span><span>10+X ${r.tensAndXs}</span><span>X ${r.xs}</span><span>Ort ${r.averagePerArrow.toFixed(2)}</span></small></span>
              <span class="row-score">${window.Penalty.score(r)}</span>
            </li>`
          )
          .join('') || '<li class="empty-state">Henüz atış yok</li>'
      );
    }
  }

  /** İlk 8 satır; cezalılar listenin sonunda olduğu için en çok ikisine yer ayrılır. */
  function projectorRows(list) {
    const held = list.filter((r) => window.Penalty.isHeld(r.penalty)).slice(0, 2);
    return [...list.filter((r) => r.rank).slice(0, 8 - held.length), ...held];
  }

  // ==========================================================================
  // ATHLETE SCORECARD INSPECTOR
  // ==========================================================================
  function renderCorrections(corrections) {
    const pills = (arrows) => arrows.map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${escapeHtml(a)}</span>`).join('');
    els.inspCorrections.classList.toggle('hidden', corrections.length === 0);
    els.inspCorrections.innerHTML = `
      <div style="font-weight:700; color:var(--gold-300); margin-bottom:6px;">Puan Düzeltmeleri (${corrections.length})</div>
      ${[...corrections]
        .reverse()
        .map(
          (c) => `
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:5px 0; font-size:0.78rem; border-top:1px solid var(--border-subtle);">
          <span class="mono" style="color:var(--text-secondary);">${formatDateTimeTR(c.at)}</span>
          <strong>Seri ${Number(c.endNumber)} ${c.action === 'delete' ? 'silindi' : 'düzeltildi'}</strong>
          <span>${pills(c.before)}</span>
          ${c.after ? `<span>→</span><span>${pills(c.after)}</span>` : ''}
          ${c.by === 'admin' ? '<span>(antrenör)</span>' : ''}
        </div>`
        )
        .join('')}
    `;
  }

  async function openInspector(athleteId) {
    try {
      const resp = await fetch(window.Club.api(`/api/athletes/${encodeURIComponent(athleteId)}`));
      const data = await resp.json();
      if (!data.ok || !data.athlete) {
        showToast('Sporcu detayı yüklenemedi.', 'error');
        return;
      }
      const ath = data.athlete;
      const disc = Admin.config?.disciplines?.[ath.disciplineId];
      Admin.inspectingId = ath.id;
      Admin.inspectingNameKey = String(ath.name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');

      els.inspTitle.textContent = ath.rankTitle ? `${ath.name} (${ath.rankTitle})` : ath.name;
      els.inspSubtitle.textContent = `${ath.mode === 'competition' ? '🏆 Müsabaka' : '🎯 Antrenman'} • ${disc?.name || ath.disciplineId} • Sıra: #${data.rankInfo?.rank || '-'}/${data.rankInfo?.totalInDiscipline || '-'} • Kayıt: ${formatDateTimeTR(ath.createdAt)}`;

      els.inspSummaryKpis.innerHTML = `
        <div class="kpi-tile primary"><div class="kpi-label">Toplam${window.Penalty.badge(data.rankInfo?.penalty)}</div><div class="kpi-value">${ath.totalScore}</div></div>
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
            const dt = formatDateTimeTR(e.recordedAt);
            return `
              <tr>
                <td class="mono" style="font-weight:700; color:var(--gold-300);">S${e.endNumber}</td>
                <td>${pills}</td>
                <td class="mono" style="font-weight:700;">${e.endTotal}</td>
                <td class="mono" style="font-weight:800; color:var(--gold-300);">${e.runningTotal}</td>
                <td class="mono" style="font-size:0.74rem; color:var(--text-secondary); white-space:nowrap;">${dt}${e.editedAt ? ' (Düz.)' : ''}</td>
              </tr>
            `;
          })
          .join('');
      }

      renderCorrections(ath.corrections || []);
      els.inspReleaseBtn.classList.toggle('hidden', !ath.deviceLocked);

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
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || 'İndirme başarısız.');
      }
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
    if (!Admin.meta?.settings?.driveConnected) {
      switchAdminTab('drive');
      if (els.driveWebhookInput) {
        els.driveWebhookInput.focus();
      }
      showToast('Google Drive bulut bağlantısı için Apps Script Web URL’sini 1 kez yapıştırıp kaydedin — ya da hemen alttan Excel/JSON indirebilirsiniz.', 'info');
      return;
    }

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
      showToast(`✅ ${data.rowsCount} sporcu kaydı tarih/saat damgasıyla Google Drive'a kaydedildi!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ==========================================================================
  // LIVE QR & CROSS-DEVICE INVITE SHARING
  // ==========================================================================
  async function refreshQrCode(target = Admin.qrTarget || 'auto') {
    try {
      Admin.qrTarget = target;
      const resp = await adminFetch(`/api/qr?target=${encodeURIComponent(target)}`);
      const qr = await resp.json();
      if (!qr.ok) return;
      Admin.qrInfo = qr;

      els.qrImg.src = qr.qrDataUrl;
      els.joinUrl.textContent = qr.url;

      if (els.qrModalImg) els.qrModalImg.src = qr.qrDataUrl;
      if (els.qrModalUrl) els.qrModalUrl.textContent = qr.url;

      // Connection mode badge
      if (els.qrModeBadge) {
        if (qr.activeMode === 'online' || qr.activeMode === 'custom') {
          els.qrModeBadge.textContent = '🌐 Online HTTPS (Tüm Cihazlar / Mobil Veri + Wi-Fi)';
          els.qrModeBadge.style.background = 'rgba(16,185,129,0.16)';
          els.qrModeBadge.style.color = '#6ee7b7';
          els.qrModeBadge.style.borderColor = 'rgba(16,185,129,0.45)';
        } else if (qr.activeMode === 'lan') {
          els.qrModeBadge.textContent = '📶 Yerel Wi-Fi / Hotspot Ağı';
          els.qrModeBadge.style.background = 'rgba(56,189,248,0.14)';
          els.qrModeBadge.style.color = '#7dd3fc';
          els.qrModeBadge.style.borderColor = 'rgba(56,189,248,0.38)';
        } else {
          els.qrModeBadge.textContent = '⚠️ Yalnızca Localhost (Diğer cihazlar için Online başlatın)';
          els.qrModeBadge.style.background = 'rgba(245,158,11,0.16)';
          els.qrModeBadge.style.color = '#fcd34d';
          els.qrModeBadge.style.borderColor = 'rgba(245,158,11,0.45)';
        }
      }

      // Show Online vs Wi-Fi toggle when both endpoints exist
      const hasBoth = Boolean(qr.onlineUrl && Array.isArray(qr.lanUrls) && qr.lanUrls.length > 0);
      if (els.qrTargetBar) {
        els.qrTargetBar.classList.toggle('hidden', !hasBoth);
        els.qrTargetBar.querySelectorAll('.adm-qr-target-btn').forEach((btn) => {
          const isOnlineBtn = btn.dataset.qrTarget === 'online';
          const active = isOnlineBtn ? qr.activeMode === 'online' : qr.activeMode === 'lan';
          btn.classList.toggle('active', active);
        });
      }

      // Join Code pill & QR Modal code display
      const activeCode = Admin.meta?.settings?.requireJoinCode ? Admin.meta?.settings?.joinCode : '';
      if (els.joinCodePill) {
        if (activeCode) {
          els.joinCodePill.innerHTML = `🔑 Aktif Katılım Şifresi: <strong class="mono" style="color:var(--gold-300); letter-spacing:0.08em;">${escapeHtml(activeCode)}</strong> <span style="opacity:0.75;">(QR içine gömülü)</span>`;
          els.joinCodePill.style.borderColor = 'rgba(212,175,55,0.45)';
        } else {
          els.joinCodePill.textContent = '🔓 Şifresiz Açık Katılım (Ayarlardan şifre ekleyebilirsiniz)';
          els.joinCodePill.style.borderColor = 'var(--border-slate)';
        }
      }
      if (els.qrModalCodeBox && els.qrModalCodeVal) {
        els.qrModalCodeBox.classList.toggle('hidden', !activeCode);
        if (activeCode) els.qrModalCodeVal.textContent = activeCode;
      }
      if (els.qrModalModeSub) {
        els.qrModalModeSub.textContent = activeCode
          ? 'QR okutan cihazlar otomatik doğrulanır; manuel girişte aşağıdaki şifre kullanılır.'
          : 'Telefon kameranızla QR kodu okutun ve hemen skor kartınızı açın.';
      }
    } catch {
      // ignore transient errors
    }
  }

  async function shareInviteMessage() {
    const title = Admin.meta?.settings?.sessionTitle || 'OKZAR Canlı Skor';
    const url = Admin.qrInfo?.url || els.joinUrl.textContent || window.location.origin;
    const baseUrl = Admin.qrInfo?.baseUrl || window.location.origin;
    const activeCode = Admin.meta?.settings?.requireJoinCode ? Admin.meta?.settings?.joinCode : '';

    const lines = [
      `🏹 ${title}`,
      `📱 Canlı Skor Katılım Linki: ${url}`,
    ];
    if (activeCode) {
      lines.push(`🔑 Katılım Şifresi: ${activeCode}`);
      lines.push(`(Linke tıkladığınızda şifre otomatik dolar; doğrudan ${baseUrl} adresinden girerseniz şifreyi yazın.)`);
    } else {
      lines.push('Linke tıklayıp Ad Soyad ve yay stilinizi seçerek hemen başlayabilirsiniz.');
    }
    const text = lines.map(window.I18n.t).join('\n');

    if (navigator.share) {
      try {
        await navigator.share({ title, text, url });
        showToast('Davet mesajı paylaşıldı!', 'success');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Davet linki ve şifre bilgisi panoya kopyalandı! WhatsApp/Mesaj ile yapıştırabilirsiniz.', 'success');
    } catch {
      showToast('Bağlantıyı manuel kopyalayabilirsiniz.');
    }
  }

  function generateRandomJoinCode() {
    const prefixes = ['OKZAR', 'OKCU', 'HEDEF', 'ALTIN'];
    const p = prefixes[Math.floor(Math.random() * prefixes.length)];
    const n = String(Math.floor(100 + Math.random() * 900));
    return `${p}${n}`;
  }

  // ==========================================================================
  // BOOTSTRAP AUTHENTICATED SESSION
  // ==========================================================================
  async function bootAuthenticatedAdmin() {
    try {
      const [cfgResp, ovResp, gsResp] = await Promise.all([
        fetch(window.Club.api('/api/config')),
        adminFetch('/api/admin/overview'),
        fetch(window.Club.api('/api/drive-script')),
      ]);

      const cfg = await cfgResp.json();
      const ov = await ovResp.json();
      const gs = await gsResp.json();

      if (!ov.ok) throw new Error('Yetkilendirme başarısız');

      Admin.config = cfg;
      Admin.leaderboards = ov.leaderboards;
      Admin.athletesMap = ov.athletes || {};
      Admin.meta = ov.meta;

      if (gs.ok) {
        els.appsScriptPreview.value = gs.content;
      }

      showDashboard();
      renderMeta();
      if (isManager && new URLSearchParams(window.location.search).has('antrenorler')) switchAdminTab('coaches');
      else window.AdminCoaches.load();
      const athleteId = isManager && new URLSearchParams(window.location.search).get('sporcu');
      if (athleteId) {
        switchAdminTab('profiles');
        window.CoachView.open(athleteId);
      }
      renderLiveTable();
      await refreshQrCode('auto');

      // Connect real-time Socket.IO as Admin (polling first -> seamless upgrade to websocket)
      if (Admin.socket) Admin.socket.disconnect();
      Admin.socket = window.Club.connect({
        transports: ['polling', 'websocket'],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 20000,
      });
      window.AppUpdate.watch(Admin.socket, { autoReload: () => false }); // yazılan formlar silinmesin
      Admin.socket.on('connect', () => {
        // Oturum bu arada kapatıldıysa giriş ekranı açılır
        Admin.socket.emit('admin:subscribe', { token: Admin.token }, (ack) => ack.ok || window.AdminCoaches.load());
      });
      Admin.socket.on('leaderboards:update', (data) => {
        Admin.leaderboards = data;
        window.ArcheryAdminPenalties.setLeaderboards(data);
        renderTopKPIs();
        renderLiveTable();
        renderProjector();
      });
      Admin.socket.on('brackets:update', (brackets) => {
        window.ArcheryAdminBrackets.update(brackets);
        window.ArcheryAdminClock.setBrackets(brackets);
      });
      window.ArcheryAdminClock.listen(Admin.socket);
      window.Honors.listen(Admin.socket);
      window.FinalNight.listen(Admin.socket);
      window.ArcheryAdminPenalties.listen(Admin.socket);
      window.ArcheryAdminPenalties.setLeaderboards(Admin.leaderboards);
      window.ArcheryAdminPenalties.load();
      window.AdminAnnouncements.listen(Admin.socket);
      window.AdminAttendance.listen(Admin.socket);
      window.AdminWeekly.listen(Admin.socket);
      window.ArcheryAdminBrackets.setDisciplines(Admin.config.disciplineOrder, Admin.config.disciplines);
      Admin.socket.on('admin:meta', (meta) => {
        const prevOnline = Admin.meta?.settings?.runtimePublicUrl || '';
        const nextOnline = meta?.settings?.runtimePublicUrl || '';
        Admin.meta = meta;
        renderMeta();
        if (nextOnline && nextOnline !== prevOnline) {
          Admin.qrTarget = 'online';
          refreshQrCode('online');
          showToast('🌐 Online HTTPS bağlantısı hazır! QR kod otomatik güncellendi.', 'success');
        } else {
          refreshQrCode(Admin.qrTarget);
        }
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
  // ==========================================================================
  // REGISTERED ATHLETE PROFILES
  // ==========================================================================
  async function loadProfiles() {
    window.AdminPhotos.load();
    window.AdminReports.load();
    try {
      const data = await (await adminFetch('/api/admin/profiles')).json();
      if (!data.ok) throw new Error(data.error);

      let warning = '';
      if (!data.ready) {
        warning = "⚠️ Drive yedeği henüz okunamadı. Yedek yüklenene kadar yeni kayıt alınmaz ve mevcut yedeğin üzerine yazılmaz.";
      } else if (Admin.meta?.isSystem === false) {
        warning = data.driveConnected ? '' : 'Yedekleme kapalı. Yöneticine haber ver.';
      } else if (!data.driveConnected) {
        warning = data.databaseConnected
          ? 'Google Drive bağlı değil. Kayıtlar kalıcı veritabanında duruyor, ikinci yedek alınmıyor.'
          : data.isCloudHost
          ? '⚠️ Google Drive bağlı değil. Render yeniden başladığında bu profiller silinir. Kalıcı olmaları için Drive bağlantısını kurun.'
          : 'Google Drive bağlı değil. Profiller yalnızca bu bilgisayarda saklanıyor.';
      } else if (data.isCloudHost && !data.driveUrlFromEnv) {
        warning = '⚠️ Drive adresi yalnızca panelde kayıtlı ve Render yeniden başladığında kaybolur. Adresi Render ortam değişkenlerine GDRIVE_WEBHOOK_URL adıyla ekleyin.';
      }
      els.profilesDriveWarning.textContent = warning;
      els.profilesDriveWarning.classList.toggle('hidden', !warning);

      window.AdminIdentity.update(data.profiles);
      const profiles = data.profiles.filter((p) => !p.pending);
      window.AdminPhotos.renderAthletes(data.profiles.filter((p) => p.pending));
      window.AdminPhotos.renderResets(data.profiles.filter((p) => p.resetAsked));
      window.ArcheryCoach.update(profiles);
      if (profiles.length === 0) {
        els.profilesTbody.innerHTML = '<tr><td colspan="10" class="empty-state">Henüz kayıtlı profil yok.</td></tr>';
        return;
      }
      els.profilesTbody.innerHTML = profiles
        .map(
          (p) => `
          <tr>
            <td><strong>${window.UI.rowPhotoHtml(p)}${escapeHtml(p.name)}</strong>${window.AdminIdentity.text(p) ? `<div style="font-size:0.74rem; color:var(--text-secondary);">${escapeHtml(window.AdminIdentity.text(p))}</div>` : ''}${p.flags.map((f) => `<div class="profile-flag">${escapeHtml(f)}</div>`).join('')}</td>
            <td class="mono">${escapeHtml(p.username)}</td>
            <td class="mono">${p.totals.sessions}</td>
            <td class="mono">${p.totals.arrows}</td>
            <td class="mono">${p.totals.averagePerArrow.toFixed(2)}</td>
            <td class="mono" style="white-space:nowrap;">${window.ArcheryCoach.trendText(p)}</td>
            <td style="font-size:0.76rem; white-space:nowrap;">${window.ArcheryCoach.goalText(p)}</td>
            <td class="mono" style="font-size:0.74rem;">${p.lastShotAt ? formatDateTimeTR(p.lastShotAt) : '—'}</td>
            <td><input type="checkbox" data-profile-compare="${escapeHtml(p.id)}" aria-label="${escapeHtml(p.name)} karşılaştır" ${window.ArcheryCoach.isPicked(p.id) ? 'checked' : ''} style="width:20px; height:20px;" /></td>
            <td style="white-space:nowrap;">
              <button type="button" class="btn-primary" data-profile-view="${escapeHtml(p.id)}" style="padding:5px 10px; width:auto; min-height:0;">Sporcuyu Aç</button>
              <button type="button" class="btn-secondary" data-profile-goals="${escapeHtml(p.id)}" style="padding:5px 10px;">🎯 Hedef / Not</button>
              <button type="button" class="btn-secondary" data-identity-edit="${escapeHtml(p.id)}" style="padding:5px 10px;">Bilgileri Düzenle</button>
              ${p.photo ? `<button type="button" class="btn-secondary" data-photo-remove="${escapeHtml(p.id)}" data-name="${escapeHtml(p.name)}" style="padding:5px 10px;">Fotoğrafı Kaldır</button>` : ''}
              <button type="button" class="btn-secondary" data-profile-reset="${escapeHtml(p.id)}" data-name="${escapeHtml(p.name)}" style="padding:5px 10px;">Şifre Sıfırla</button>
              <button type="button" class="btn-secondary" data-profile-delete="${escapeHtml(p.id)}" data-name="${escapeHtml(p.name)}" style="padding:5px 10px; color:#fda4af;">Sil</button>
            </td>
          </tr>`
        )
        .join('');
    } catch (err) {
      showToast(err.message || 'Profiller yüklenemedi.', 'error');
    }
  }

  async function handleProfileAction(e) {
    const btn = e.target.closest('[data-profile-reset], [data-profile-delete]');
    if (!btn) return;
    const { name, profileReset, profileDelete } = btn.dataset;
    try {
      if (profileReset) {
        if (!confirm(`${name} için yeni geçici şifre oluşturulsun mu? Eski şifre ve açık girişler geçersiz olur.`)) return;
        const resp = await adminFetch(`/api/admin/profiles/${encodeURIComponent(profileReset)}/reset-password`, { method: 'POST' });
        const data = await resp.json();
        if (!data.ok) throw new Error(data.error);
        alert(`${name} için geçici şifre: ${data.temporaryPassword}\n\nBu şifre bir daha gösterilmez. Sporcu giriş yaptıktan sonra Profilim bölümünden değiştirebilir.`);
      } else {
        if (!confirm(`${name} profili ve tüm oturum özetleri kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`)) return;
        const data = await (await adminFetch(`/api/admin/profiles/${encodeURIComponent(profileDelete)}`, { method: 'DELETE' })).json();
        if (!data.ok) throw new Error(data.error);
        showToast('Profil silindi.', 'success');
      }
      loadProfiles();
    } catch (err) {
      showToast(err.message || 'İşlem tamamlanamadı.', 'error');
    }
  }

  function bindEvents() {
    els.profilesRefreshBtn.addEventListener('click', loadProfiles);
    els.profilesTbody.addEventListener('click', handleProfileAction);
    $('reset-queue').addEventListener('click', handleProfileAction);
    els.profilesTbody.addEventListener('click', (e) => {
      const goals = e.target.closest('[data-profile-goals]');
      const view = e.target.closest('[data-profile-view]');
      if (view) window.CoachView.open(view.dataset.profileView);
      if (goals) window.ArcheryCoach.openGoals(goals.dataset.profileGoals);
    });
    els.profilesTbody.addEventListener('change', (e) => {
      const box = e.target.closest('[data-profile-compare]');
      if (box) window.ArcheryCoach.toggleCompare(box.dataset.profileCompare, box.checked, box);
    });
    const getDiscipline = (id) => Admin.config?.disciplines?.[id];
    window.ArcheryCoach.init({
      adminFetch,
      showToast,
      escapeHtml,
      getDiscipline,
      getDisciplines: () => Admin.config.disciplineOrder.map(getDiscipline),
      reload: loadProfiles,
    });
    window.AdminIdentity.init({ adminFetch, showToast, reload: loadProfiles });
    window.AdminPhotos.init({ adminFetch, showToast, reload: loadProfiles });
    window.AdminReports.init({ adminFetch, showToast, reload: loadProfiles });
    window.CoachView.init({ adminFetch, showToast, getDisciplines: () => Admin.config.disciplines, reload: loadProfiles });
    window.AdminAnnouncements.init({ adminFetch, showToast });
    window.AdminAttendance.init({ adminFetch, showToast });
    window.AdminWeekly.init({ adminFetch, getDiscipline, openTab: () => switchAdminTab('weekly') });
    window.FinalNight.init({ getToken: () => Admin.token });
    window.ArcheryAdminClock.init({
      showToast,
      getToken: () => Admin.token,
      onLive(on) {
        if (on && !['clock', 'final'].includes(Admin.projMode)) {
          Admin.projBack = Admin.projMode;
          Admin.projMode = 'clock';
        } else if (!on && Admin.projBack) {
          Admin.projMode = Admin.projBack;
          Admin.projBack = null;
        } else return;
        renderProjector();
      },
    });
    window.AdminCoaches.init({
      adminFetch,
      showToast,
      setToken: useToken,
      openTab() {
        switchAdminTab('coaches');
        $('adm-pane-coaches').scrollIntoView();
      },
    });
    window.AdminClub.init({
      showToast,
      async save(body) {
        const data = await (await adminFetch('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
        if (!data.ok) throw new Error(data.error || 'Kaydedilemedi.');
        Admin.meta = data.meta;
        renderMeta();
      },
    });
    window.Honors.init({
      showToast,
      getDisciplines: () => Admin.config?.disciplines || {},
      onChange: () => {
        $('adm-pane-honors').innerHTML = window.Honors.boardHtml({ admin: true });
        renderProjector();
      },
      vacate: vacateBelt,
    });
    window.ArcheryAdminPenalties.init({ adminFetch, showToast, formatDateTime: formatDateTimeTR, inspect: openInspector });
    window.ArcheryAdminBrackets.init({ adminFetch, showToast, getDiscipline, formatDateTime: formatDateTimeTR });

    // Safe Logout
    els.logoutBtn.addEventListener('click', async () => {
      try {
        await adminFetch('/api/admin/logout', { method: 'POST' });
      } catch {
        // ignore
      }
      clearSavedToken();
      Admin.token = '';
      if (Admin.socket) Admin.socket.disconnect();
      showToast('Çıkış yapıldı.');
      showAuthGate();
    });

    $('adm-kpi-waiting-card').addEventListener('click', () => switchAdminTab('profiles'));

    // Clickable Drive KPI card opens Drive setup tab
    if (els.kpiDriveCard) {
      els.kpiDriveCard.addEventListener('click', () => {
        switchAdminTab('drive');
      });
    }

    // Admin Main Tabs
    document.querySelectorAll('[data-adm-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchAdminTab(btn.dataset.admTab);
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

    // QR Target Switch (Online HTTPS vs Local Wi-Fi)
    document.querySelectorAll('.adm-qr-target-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        refreshQrCode(btn.dataset.qrTarget);
      });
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

    // Share Full Invite (Link + Password)
    if (els.shareInviteBtn) {
      els.shareInviteBtn.addEventListener('click', shareInviteMessage);
    }
    if (els.qrModalShareBtn) {
      els.qrModalShareBtn.addEventListener('click', shareInviteMessage);
    }

    // Full-screen QR Modal
    const openQrModal = () => {
      if (els.qrModal) els.qrModal.classList.remove('hidden');
    };
    const closeQrModal = () => {
      if (els.qrModal) els.qrModal.classList.add('hidden');
    };
    if (els.enlargeQrBtn) els.enlargeQrBtn.addEventListener('click', openQrModal);
    if (els.qrImg) els.qrImg.addEventListener('click', openQrModal);
    if (els.closeQrModalBtn) els.closeQrModalBtn.addEventListener('click', closeQrModal);
    if (els.closeQrModalBtn2) els.closeQrModalBtn2.addEventListener('click', closeQrModal);
    if (els.qrModal) {
      els.qrModal.addEventListener('click', (e) => {
        if (e.target === els.qrModal) closeQrModal();
      });
    }

    // Generate random join code
    if (els.genJoinCodeBtn) {
      els.genJoinCodeBtn.addEventListener('click', () => {
        els.settingJoinCode.value = generateRandomJoinCode();
        if (els.settingRequireJoinCode) els.settingRequireJoinCode.checked = true;
      });
    }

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

    els.driveArchiveNowBtn.addEventListener('click', async () => {
      els.driveArchiveNowBtn.disabled = true;
      try {
        const resp = await adminFetch('/api/admin/drive/archive', { method: 'POST' });
        const data = await resp.json();
        if (!data.ok) throw new Error(data.error || 'Arşivleme başarısız.');
        showToast(
          data.archivedCount > 0
            ? `${data.archivedCount} kayıt Drive arşivine taşındı.`
            : 'Arşivlenecek 24 saatten eski atış yok.',
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        els.driveArchiveNowBtn.disabled = false;
      }
    });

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
      downloadAdminFile('/api/admin/export/csv?mode=all', `OKZAR_Tumu_${todayStamp}.csv`)
    );
    els.exportCsvCompBtn.addEventListener('click', () =>
      downloadAdminFile('/api/admin/export/csv?mode=competition', `OKZAR_Musabaka_${todayStamp}.csv`)
    );
    els.exportCsvTrainBtn.addEventListener('click', () =>
      downloadAdminFile('/api/admin/export/csv?mode=training', `OKZAR_Antrenman_${todayStamp}.csv`)
    );
    els.exportJsonBtn.addEventListener('click', () =>
      downloadAdminFile('/api/admin/export/json', `OKZAR_Yedek_${todayStamp}.json`)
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
        const joinCode = els.settingJoinCode ? els.settingJoinCode.value.trim().toUpperCase() : '';
        const requireJoinCode = els.settingRequireJoinCode ? els.settingRequireJoinCode.checked : false;
        if (requireJoinCode && !joinCode) {
          showToast('Şifre zorunlu seçeneği için bir katılım şifresi girin veya Kod Üret butonuna basın.', 'error');
          els.settingJoinCode?.focus();
          return;
        }
        const body = {
          sessionTitle: els.settingSessionTitle.value.trim(),
          joinCode,
          requireJoinCode,
          publicUrl: els.settingPublicUrl ? els.settingPublicUrl.value.trim() : '',
          competitionLocked: els.settingCompLocked.checked,
          approveAthletes: $('setting-approve-athletes').checked,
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
        if (data.token) useToken(data.token);
        // Ortak şifre değişince sunucu ortak oturumları canlı yayından çıkarır
        if (data.pinChanged && !data.token && Admin.socket?.connected) Admin.socket.emit('admin:subscribe', { token: Admin.token });
        Admin.meta = data.meta;
        els.settingNewPin.value = '';
        renderMeta();
        await refreshQrCode(Admin.qrTarget);
        showToast(
          data.pinChanged
            ? 'Ortak kulüp şifresi değişti. Ortak girişte artık yeni şifre geçerli.'
            : 'Oturum, QR ve güvenlik ayarları güncellendi!',
          'success'
        );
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
      Admin.inspectingNameKey = null;
    };
    els.closeInspectorBtn.addEventListener('click', closeInspector);
    els.closeInspectorBtn2.addEventListener('click', closeInspector);
    els.inspectorModal.addEventListener('click', (e) => {
      if (e.target === els.inspectorModal) closeInspector();
    });
    if (els.inspOpenAnalyticsBtn) {
      els.inspOpenAnalyticsBtn.addEventListener('click', () => {
        const key = Admin.inspectingNameKey;
        closeInspector();
        if (key) openAthleteAnalytics(key);
      });
    }
    $('insp-penalty-btn').addEventListener('click', () => {
      const id = Admin.inspectingId;
      closeInspector();
      switchAdminTab('penalties');
      window.ArcheryAdminPenalties.choose(id);
    });
    els.inspReleaseBtn.addEventListener('click', async () => {
      if (!Admin.inspectingId) return;
      if (!confirm('Bu ada ait skor kartını, aynı adla katılan ilk cihaz devralacak. Sporcu yeni cihazıyla hazır mı?')) return;
      try {
        const resp = await adminFetch(`/api/admin/athletes/${encodeURIComponent(Admin.inspectingId)}/release-device`, {
          method: 'POST',
        });
        const data = await resp.json();
        if (!data.ok) throw new Error(data.error);
        els.inspReleaseBtn.classList.add('hidden');
        showToast('İzin verildi. Sporcu yeni cihazda aynı ad, mod ve kategoriyle katılabilir.', 'success');
      } catch (err) {
        showToast(err.message || 'İzin verilemedi.', 'error');
      }
    });

    els.inspDeleteBtn.addEventListener('click', async () => {
      if (!Admin.inspectingId) return;
      if (!confirm('Bu sporcu aktif tablodan kaldırılsın mı? (Puanlı atışları 30+ günlük kalıcı geçmiş kasasında korunur; tamamen silmek için Analiz & Geçmiş sekmesinden Kalıcı Sil kullanabilirsiniz.)')) return;
      try {
        const resp = await adminFetch(`/api/admin/athletes/${encodeURIComponent(Admin.inspectingId)}`, {
          method: 'DELETE',
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'Silinemedi.');
        closeInspector();
        showToast('Sporcu aktif listeden kaldırıldı (puanlı atışlar geçmiş kasasında korundu).');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Analytics & 30+ Day Persistent History Vault controls
    document.querySelectorAll('.anl-sub-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sub = btn.dataset.anlSub;
        document.querySelectorAll('.anl-sub-btn').forEach((b) => b.classList.toggle('active', b === btn));
        if (els.anlSubAthletes) els.anlSubAthletes.classList.toggle('hidden', sub !== 'athletes');
        if (els.anlSubHistory) els.anlSubHistory.classList.toggle('hidden', sub !== 'history');
      });
    });

    const reloadAnalyticsDebounced = (() => {
      let t = null;
      return () => {
        if (t) clearTimeout(t);
        t = setTimeout(() => loadAnalyticsAndHistory(), 220);
      };
    })();

    if (els.anlDaysSelect) els.anlDaysSelect.addEventListener('change', () => loadAnalyticsAndHistory());
    if (els.anlModeSelect) els.anlModeSelect.addEventListener('change', () => loadAnalyticsAndHistory());
    if (els.anlDiscSelect) els.anlDiscSelect.addEventListener('change', () => loadAnalyticsAndHistory());
    if (els.anlSearchInput) els.anlSearchInput.addEventListener('input', reloadAnalyticsDebounced);
    if (els.anlRefreshBtn) els.anlRefreshBtn.addEventListener('click', () => loadAnalyticsAndHistory(true));
    if (els.anlExportHistoryBtn) {
      els.anlExportHistoryBtn.addEventListener('click', () => {
        const qs = getAnalyticsQueryString();
        const days = els.anlDaysSelect?.value || '30';
        const stamp = new Date().toISOString().slice(0, 10);
        downloadAdminFile(`/api/admin/export/history-csv?${qs}`, `OKZAR_Gecmis_${days}Gun_${stamp}.csv`);
      });
    }

    // Individual Athlete Deep Analytics Modal controls
    const closeAnlModal = () => {
      if (els.anlModal) els.anlModal.classList.add('hidden');
      Admin.activeReport = null;
    };
    if (els.closeAnlModalBtn) els.closeAnlModalBtn.addEventListener('click', closeAnlModal);
    if (els.anlModal) {
      els.anlModal.addEventListener('click', (e) => {
        if (e.target === els.anlModal) closeAnlModal();
      });
    }
    if (els.anlModalCsvBtn) {
      els.anlModalCsvBtn.addEventListener('click', () => {
        if (!Admin.activeReport) return;
        const days = els.anlDaysSelect?.value || 'all';
        const safeName = Admin.activeReport.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 28) || 'Sporcu';
        const stamp = new Date().toISOString().slice(0, 10);
        downloadAdminFile(
          `/api/admin/export/athlete-csv/${encodeURIComponent(Admin.activeReport.nameKey)}?days=${encodeURIComponent(days)}`,
          `Analiz_${safeName}_${stamp}.csv`
        );
      });
    }
    if (els.anlModalPrintBtn) {
      els.anlModalPrintBtn.addEventListener('click', () => {
        if (Admin.activeReport) openSingleReport(Admin.activeReport);
      });
    }

    bindPdfEvents();

    // Projector Broadcast Mode
    els.openProjectorBtn.addEventListener('click', () => {
      Admin.projMode = Admin.activeTab === 'clock' || window.ArcheryAdminClock.isLive() ? 'clock' : Admin.mode;
      Admin.projBack = null;
      els.projectorOverlay.classList.remove('hidden');
      renderProjector();
    });
    els.closeProjectorBtn.addEventListener('click', () => {
      els.projectorOverlay.classList.add('hidden');
      window.FinalNight.setOn(false);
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
        Admin.projBack = null; // elle seçilen görünüm süre bitince değişmesin
        renderProjector();
      });
    });

    // Reconnect immediately when mobile/tablet wakes from sleep
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Admin.socket && !Admin.socket.connected) {
        Admin.socket.connect();
      }
    });
  }

  // ==========================================================================
  // ADMIN-ONLY 30+ DAY PERSISTENT VAULT & INDIVIDUAL ATHLETE ANALYTICS ENGINE
  // ==========================================================================
  function getAnalyticsQueryString() {
    const params = new URLSearchParams({
      days: els.anlDaysSelect?.value || '30',
      mode: els.anlModeSelect?.value || 'all',
      discipline: els.anlDiscSelect?.value || 'all',
      q: els.anlSearchInput?.value?.trim() || '',
    });
    return params.toString();
  }

  async function loadAnalyticsAndHistory(showNotify = false) {
    if (!Admin.token) return;
    try {
      const qs = getAnalyticsQueryString();
      const [athResp, histResp] = await Promise.all([
        adminFetch(`/api/admin/analytics/athletes?${qs}`),
        adminFetch(`/api/admin/history?${qs}`),
      ]);
      const athData = await athResp.json();
      const histData = await histResp.json();
      if (!athData.ok || !histData.ok) throw new Error('Analiz verileri alınamadı.');

      if (els.anlKpiRecords) els.anlKpiRecords.textContent = String(histData.summary?.totalRecords ?? 0);
      if (els.anlKpiAthletes) els.anlKpiAthletes.textContent = String(histData.summary?.uniqueAthletes ?? 0);
      if (els.anlKpiArrows) els.anlKpiArrows.textContent = String(histData.summary?.totalArrows ?? 0);

      renderArchiveWarning(histData.archive);
      renderAnalyticsAthletesTable(athData.athletes || []);
      renderPersistentHistoryTable(histData.records || []);

      if (showNotify) showToast('30+ günlük geçmiş kasası ve sporcu analizleri güncellendi.', 'success');
    } catch (err) {
      showToast(err.message || 'Analiz yüklenemedi.', 'error');
    }
  }

  // Table rows shared by the panel and the PDF report
  function athleteRowHtml(a, actionCell = '') {
    const trendHtml =
      a.trendDelta > 0
        ? `<span style="color:#34d399; font-weight:700;">📈 +${a.trendDelta}</span>`
        : a.trendDelta < 0
          ? `<span style="color:#fb7185; font-weight:700;">📉 ${a.trendDelta}</span>`
          : '<span style="color:var(--text-muted);">—</span>';
    const fatHtml =
      a.fatigueDelta < -0.3
        ? `<span style="color:#fbbf24;">Yorgunluk (${a.fatigueDelta})</span>`
        : a.fatigueDelta > 0.25
          ? `<span style="color:#34d399;">Güçlenme (+${a.fatigueDelta})</span>`
          : `<span style="color:var(--text-secondary);">Dengeli (${a.fatigueDelta >= 0 ? '+' : ''}${a.fatigueDelta})</span>`;
    const consColor = a.consistencyScore >= 80 ? '#34d399' : a.consistencyScore >= 60 ? '#fbbf24' : '#fb7185';
    return `
      <tr>
        <td>
          <strong>${escapeHtml(a.name)}</strong>
          ${a.rankTitle ? `<div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(a.rankTitle)}</div>` : ''}
          <div style="font-size:0.7rem; color:var(--gold-300); margin-top:2px;">${escapeHtml((a.disciplinesUsed || []).join(' • '))}</div>
        </td>
        <td class="mono">${a.sessionCount} <span style="font-size:0.7rem; color:var(--text-muted);">(M:${a.competitionSessions}/A:${a.trainingSessions})</span></td>
        <td class="mono">${a.totalArrows}</td>
        <td class="mono" style="font-size:0.98rem; font-weight:800; color:var(--gold-300);">${a.averagePerArrow.toFixed(2)}</td>
        <td class="mono" style="font-weight:700;">${a.bestSessionScore}</td>
        <td class="mono">%${a.goldRate} <span style="font-size:0.7rem; color:var(--text-muted);">(10+X:%${a.tenRate})</span></td>
        <td class="mono" style="color:${consColor}; font-weight:700;">%${a.consistencyScore} <span style="font-size:0.7rem; color:var(--text-muted);">σ=${a.endStdDev}</span></td>
        <td style="font-size:0.74rem;">${fatHtml}<div style="margin-top:2px;">${trendHtml}</div></td>
        <td class="mono" style="font-size:0.73rem; white-space:nowrap;">${escapeHtml(a.lastShotAtTR)}</td>
        ${actionCell}
      </tr>
    `;
  }

  function renderAnalyticsAthletesTable(athletes) {
    if (!els.anlAthletesTbody) return;
    if (!athletes.length) {
      els.anlAthletesTbody.innerHTML = '<tr><td colspan="10" class="empty-state">Seçilen tarih aralığı ve filtrede sporcu kaydı bulunmuyor.</td></tr>';
      return;
    }

    els.anlAthletesTbody.innerHTML = athletes
      .map((a) =>
        athleteRowHtml(
          a,
          `<td>
              <button type="button" class="btn-primary open-ath-report-btn" data-name-key="${escapeHtml(a.nameKey)}" style="width:auto; padding:6px 11px;">📊 Analiz Aç</button>
            </td>`
        )
      )
      .join('');

    els.anlAthletesTbody.querySelectorAll('.open-ath-report-btn').forEach((btn) => {
      btn.addEventListener('click', () => openAthleteAnalytics(btn.dataset.nameKey));
    });
  }

  function historyRowHtml(r, actionCell = '') {
    const statusBadge =
      r.status === 'active'
        ? '<span class="badge" style="background:rgba(16,185,129,0.18); color:#6ee7b7; border:1px solid rgba(16,185,129,0.4);">● Aktif</span>'
        : '<span class="badge" style="background:rgba(148,163,184,0.14); color:#cbd5e1; border:1px solid rgba(148,163,184,0.3);">📦 Kalıcı Arşiv</span>';
    return `
      <tr>
        <td class="mono" style="font-size:0.74rem; white-space:nowrap;">
          <div>${escapeHtml(r.dateOnly)}</div>
          <div style="color:var(--gold-300);">${escapeHtml(r.timeOnly)}</div>
        </td>
        <td>${statusBadge}</td>
        <td>
          <strong>${escapeHtml(r.name)}</strong>
          ${r.rankTitle ? `<div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(r.rankTitle)}</div>` : ''}
        </td>
        <td>
          <span class="badge ${r.mode === 'competition' ? 'badge-comp' : 'badge-train'}">${r.mode === 'competition' ? 'Müsabaka' : 'Antrenman'}</span>
          <div style="font-size:0.72rem; color:var(--text-secondary); margin-top:2px;">${escapeHtml(r.disciplineShort)} (${escapeHtml(r.distance)})</div>
        </td>
        <td class="mono">${r.endsCompleted} (${r.arrowsShot} ok)</td>
        <td class="mono">${r.tensAndXs} / ${r.xs}</td>
        <td class="mono">${Number(r.averagePerArrow || 0).toFixed(2)}</td>
        <td class="mono" style="font-size:1rem; font-weight:800; color:var(--gold-300);">${r.totalScore}</td>
        ${actionCell}
      </tr>
    `;
  }

  function renderPersistentHistoryTable(records) {
    if (!els.anlHistoryTbody) return;
    if (!records.length) {
      els.anlHistoryTbody.innerHTML = '<tr><td colspan="9" class="empty-state">Seçilen aralıkta kalıcı kayıt bulunmuyor.</td></tr>';
      return;
    }

    els.anlHistoryTbody.innerHTML = records
      .map((r) =>
        historyRowHtml(
          r,
          `<td style="white-space:nowrap;">
              <button type="button" class="btn-secondary hist-report-btn" data-name-key="${escapeHtml(r.nameKey)}" style="padding:5px 8px;">📊 Analiz</button>
              <button type="button" class="btn-secondary hist-delete-btn" data-id="${escapeHtml(r.id)}" data-name="${escapeHtml(r.name)}" style="padding:5px 8px; border-color:rgba(225,38,69,0.45); color:#fda4af;">🗑️ Sil</button>
            </td>`
        )
      )
      .join('');

    els.anlHistoryTbody.querySelectorAll('.hist-report-btn').forEach((btn) => {
      btn.addEventListener('click', () => openAthleteAnalytics(btn.dataset.nameKey));
    });
    els.anlHistoryTbody.querySelectorAll('.hist-delete-btn').forEach((btn) => {
      btn.addEventListener('click', () => deleteHistoryRecord(btn.dataset.id, btn.dataset.name));
    });
  }

  async function deleteHistoryRecord(recordId, athleteName = '') {
    if (!confirm(`"${athleteName}" sporcusuna ait bu atış kaydı kalıcı geçmiş kasasından ve Google Drive yedeğinden KALICI OLARAK silinsin mi? Bu işlem geri alınamaz.`)) {
      return;
    }
    try {
      const resp = await adminFetch(`/api/admin/history/${encodeURIComponent(recordId)}`, {
        method: 'DELETE',
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Kayıt silinemedi.');
      showToast('Kayıt kalıcı olarak silindi ve Drive yedeği güncellendi.');
      await loadAnalyticsAndHistory();
      if (Admin.activeReport) {
        // Refresh open modal if athlete still has other sessions, else close
        const check = await adminFetch(
          `/api/admin/analytics/athlete/${encodeURIComponent(Admin.activeReport.nameKey)}?days=${encodeURIComponent(els.anlDaysSelect?.value || 'all')}`
        );
        if (check.ok) {
          const d = await check.json();
          if (d.ok && d.report) renderAthleteAnalyticsModal(d.report);
        } else if (els.anlModal) {
          els.anlModal.classList.add('hidden');
          Admin.activeReport = null;
        }
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function openAthleteAnalytics(nameKey) {
    try {
      const days = els.anlDaysSelect?.value || 'all';
      const resp = await adminFetch(
        `/api/admin/analytics/athlete/${encodeURIComponent(nameKey)}?days=${encodeURIComponent(days)}`
      );
      const data = await resp.json();
      if (!resp.ok || !data.ok || !data.report) {
        throw new Error(data.error || 'Sporcu analizi yüklenemedi.');
      }
      renderAthleteAnalyticsModal(data.report);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderSvgLineChart(points, valueKey, labelKey, accent = '#facc15', emptyMsg = 'Grafik için en az 1 puanlı oturum gerekir.') {
    if (!points || points.length === 0) {
      return `<div class="empty-state" style="padding:36px 8px;">${emptyMsg}</div>`;
    }
    const w = 420;
    const h = 165;
    const padL = 34;
    const padR = 16;
    const padT = 18;
    const padB = 30;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const vals = points.map((p) => Number(p[valueKey]) || 0);
    const minVal = Math.max(0, Math.floor(Math.min(...vals) - 0.8));
    const maxVal = Math.min(10, Math.max(minVal + 1, Math.ceil(Math.max(...vals) + 0.4)));
    const span = Math.max(0.5, maxVal - minVal);

    const coords = points.map((p, idx) => {
      const x = points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
      const y = padT + plotH - (((Number(p[valueKey]) || 0) - minVal) / span) * plotH;
      return { x, y, val: Number(p[valueKey]) || 0, label: p[labelKey] || '' };
    });

    const polyPoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const areaPoints = `${coords[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} ${polyPoints} ${coords[coords.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)}`;
    const gradId = `grad_${Math.random().toString(36).slice(2, 8)}`;

    const yTicks = [minVal, Number(((minVal + maxVal) / 2).toFixed(1)), maxVal];
    const gridHtml = yTicks
      .map((tv) => {
        const yy = padT + plotH - ((tv - minVal) / span) * plotH;
        return `
          <line x1="${padL}" y1="${yy.toFixed(1)}" x2="${w - padR}" y2="${yy.toFixed(1)}" stroke="rgba(148,163,184,0.16)" stroke-dasharray="3 3" />
          <text x="${padL - 6}" y="${(yy + 4).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10" font-family="monospace">${tv}</text>
        `;
      })
      .join('');

    const dotsHtml = coords
      .map((c, idx) => {
        const showLabel = coords.length <= 8 || idx === 0 || idx === coords.length - 1 || idx % Math.ceil(coords.length / 5) === 0;
        return `
          <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.2" fill="${accent}" stroke="#071224" stroke-width="1.6" />
          <text x="${c.x.toFixed(1)}" y="${(c.y - 8).toFixed(1)}" text-anchor="middle" fill="#f8fafc" font-size="9.5" font-weight="700" font-family="monospace">${c.val.toFixed(2)}</text>
          ${showLabel ? `<text x="${c.x.toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="#94a3b8" font-size="9" font-family="monospace">${escapeHtml(c.label)}</text>` : ''}
        `;
      })
      .join('');

    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; display:block;">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${accent}" stop-opacity="0.34" />
            <stop offset="100%" stop-color="${accent}" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        ${gridHtml}
        ${coords.length > 1 ? `<polygon points="${areaPoints}" fill="url(#${gradId})" />` : ''}
        ${coords.length > 1 ? `<polyline points="${polyPoints}" fill="none" stroke="${accent}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />` : ''}
        ${dotsHtml}
      </svg>
    `;
  }

  // Analysis sections shared by the on-screen modal and the PDF report, so both always match
  function reportSubtitle(rep) {
    return `İlk Kayıt: ${rep.firstShotAtTR} • Son Atış: ${rep.lastShotAtTR} • Toplam ${rep.sessionCount} Oturum (${rep.competitionSessions} Müsabaka / ${rep.trainingSessions} Antrenman)`;
  }

  function reportKpisHtml(rep) {
    const trendSign = rep.trendDelta > 0 ? `+${rep.trendDelta}` : `${rep.trendDelta}`;
    const fatSign = rep.fatigueDelta > 0 ? `+${rep.fatigueDelta}` : `${rep.fatigueDelta}`;
    return `
      <div class="kpi-tile primary">
        <div class="kpi-label">Genel Ok Ort.</div>
        <div class="kpi-value">${rep.averagePerArrow.toFixed(2)}</div>
        <div style="font-size:0.72rem; color:${rep.trendDelta >= 0 ? '#6ee7b7' : '#fda4af'};">Trend: ${trendSign}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">Oturum / Ok</div>
        <div class="kpi-value">${rep.sessionCount} / ${rep.totalArrows}</div>
        <div style="font-size:0.72rem; color:var(--text-secondary);">${rep.totalEnds} seri toplam</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">En İyi Skor / Seri</div>
        <div class="kpi-value">${rep.bestSessionScore} / ${rep.bestEndScore}</div>
        <div style="font-size:0.72rem; color:var(--text-secondary);">En iyi ort: ${rep.bestSessionAvg.toFixed(2)}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">İstikrar Skoru</div>
        <div class="kpi-value" style="color:${rep.consistencyScore >= 80 ? '#34d399' : rep.consistencyScore >= 60 ? '#fbbf24' : '#fb7185'};">%${rep.consistencyScore}</div>
        <div style="font-size:0.72rem; color:var(--text-secondary);">Standart Sapma σ=${rep.endStdDev}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">Altın (9-10-X)</div>
        <div class="kpi-value" style="color:var(--gold-300);">%${rep.goldRate}</div>
        <div style="font-size:0.72rem; color:var(--text-secondary);">10+X: %${rep.tenRate} • X: %${rep.xRate}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">1. → 2. Yarı</div>
        <div class="kpi-value" style="font-size:1rem;">${rep.firstHalfAvg} → ${rep.secondHalfAvg}</div>
        <div style="font-size:0.72rem; color:${rep.fatigueDelta < -0.3 ? '#fbbf24' : '#6ee7b7'};">Fark: ${fatSign}</div>
      </div>
    `;
  }

  function reportInsightsHtml(rep) {
    return (rep.insights || []).map((line) => `<li>${escapeHtml(line)}</li>`).join('');
  }

  function reportTimelineChartHtml(rep) {
    const scoredSessions = (rep.timeline || [])
      .filter((t) => t.arrowsShot > 0)
      .map((t) => ({ avg: t.averagePerArrow, lbl: t.dateOnly.slice(0, 5) }));
    return renderSvgLineChart(scoredSessions, 'avg', 'lbl', '#facc15', 'Henüz puanlı oturum grafiği yok.');
  }

  function reportEndsChartHtml(rep) {
    const endPoints = (rep.recentEndsCurve || []).map((e) => ({
      avg: e.avgPerArrow,
      lbl: `S${e.endNumber}`,
    }));
    return renderSvgLineChart(endPoints, 'avg', 'lbl', '#38bdf8', 'Henüz seri ritmi verisi yok.');
  }

  function reportDistributionHtml(rep) {
    return (rep.hitDistribution || [])
      .map(
        (b) => `
        <div class="dist-bar-row">
          <span class="mono" style="font-weight:700;">${escapeHtml(b.label)}</span>
          <div class="dist-bar-track">
            <div class="dist-bar-fill" style="width:${Math.round(b.pct)}%; background:${b.color};"></div>
          </div>
          <span class="mono" style="text-align:right; color:var(--text-secondary); white-space:nowrap;">${b.count} (%${b.pct})</span>
        </div>
      `
      )
      .join('');
  }

  function reportDisciplinesHtml(rep) {
    return (rep.disciplineBreakdown || []).length
      ? rep.disciplineBreakdown
          .map(
            (d) => `
          <div class="pulse-item" style="margin-bottom:7px;">
            <div style="display:flex; justify-content:space-between; gap:8px;">
              <strong style="color:var(--gold-300);">${escapeHtml(d.name)}</strong>
              <span class="badge badge-disc">${escapeHtml(d.distance)}</span>
            </div>
            <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:4px; display:flex; flex-wrap:wrap; gap:10px;">
              <span>Oturum: <strong>${d.sessions}</strong></span>
              <span>Ok: <strong>${d.arrows}</strong></span>
              <span>Ok Ort.: <strong style="color:#fff;">${d.averagePerArrow.toFixed(2)}</strong></span>
              <span>En İyi: <strong style="color:var(--gold-300);">${d.bestScore}</strong></span>
              <span>10+X/X: <strong>${d.tensAndXs}/${d.xs}</strong></span>
            </div>
          </div>
        `
          )
          .join('')
      : '<div class="empty-state">Kategori kaydı yok.</div>';
  }

  // Chronological sessions & ends log (newest first)
  function reportSessionsHtml(rep, { withDelete = false } = {}) {
    return [...(rep.timeline || [])]
      .reverse()
      .map((s) => {
        const endsRows =
          s.ends && s.ends.length > 0
            ? s.ends
                .map((e) => {
                  const pills = (e.arrows || []).map((a) => `<span class="arrow-pill ${arrowColorClass(a)}">${a}</span>`).join('');
                  return `
                    <tr>
                      <td class="mono" style="color:var(--gold-300); font-weight:700;">S${e.endNumber}</td>
                      <td>${pills}</td>
                      <td class="mono" style="font-weight:700;">${e.endTotal}</td>
                      <td class="mono" style="color:var(--gold-300); font-weight:800;">${e.runningTotal}</td>
                      <td class="mono" style="font-size:0.72rem; color:var(--text-secondary);">${formatDateTimeTR(e.recordedAt)}</td>
                    </tr>
                  `;
                })
                .join('')
            : '<tr><td colspan="5" class="empty-state" style="padding:10px;">Henüz seri kaydedilmemiş.</td></tr>';

        return `
          <div class="report-session" style="border:1px solid var(--border-slate); border-radius:12px; padding:11px 12px; background:rgba(4,11,22,0.55);">
            <div class="report-session-head" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
              <div>
                <span class="badge ${s.mode === 'competition' ? 'badge-comp' : 'badge-train'}">${s.mode === 'competition' ? '🏆 Müsabaka' : '🎯 Antrenman'}</span>
                <strong style="margin-left:6px;">${escapeHtml(s.disciplineName)}</strong>
                <div class="mono" style="font-size:0.74rem; color:var(--text-secondary); margin-top:3px;">
                  📅 ${escapeHtml(s.dateTimeTR)} • ${escapeHtml(s.sessionTitle)}
                </div>
              </div>
              <div style="display:flex; align-items:center; gap:10px;">
                <div class="mono" style="text-align:right;">
                  <div style="font-size:1.1rem; font-weight:800; color:var(--gold-300);">${s.totalScore} puan</div>
                  <div style="font-size:0.72rem; color:var(--text-secondary);">Ort: ${Number(s.averagePerArrow || 0).toFixed(2)} • 10+X:${s.tensAndXs} • X:${s.xs}</div>
                </div>
                ${withDelete ? `<button type="button" class="btn-secondary modal-del-session-btn" data-id="${escapeHtml(s.id)}" style="padding:5px 8px; border-color:rgba(225,38,69,0.45); color:#fda4af;">🗑️ Sil</button>` : ''}
              </div>
            </div>
            <div class="table-scroll">
              <table class="data-table">
                <thead><tr><th>Seri</th><th>Oklar (WA)</th><th>Seri</th><th>Toplam</th><th>Tarih / Saat</th></tr></thead>
                <tbody>${endsRows}</tbody>
              </table>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderAthleteAnalyticsModal(rep) {
    Admin.activeReport = rep;
    if (els.anlModalName) {
      els.anlModalName.textContent = rep.rankTitle ? `${rep.name} (${rep.rankTitle})` : rep.name;
    }
    if (els.anlModalSub) els.anlModalSub.textContent = reportSubtitle(rep);
    if (els.anlModalKpis) els.anlModalKpis.innerHTML = reportKpisHtml(rep);
    if (els.anlModalInsights) els.anlModalInsights.innerHTML = reportInsightsHtml(rep);
    if (els.anlChartTimeline) els.anlChartTimeline.innerHTML = reportTimelineChartHtml(rep);
    if (els.anlChartEnds) els.anlChartEnds.innerHTML = reportEndsChartHtml(rep);
    if (els.anlModalDistribution) els.anlModalDistribution.innerHTML = reportDistributionHtml(rep);
    if (els.anlModalDisciplines) els.anlModalDisciplines.innerHTML = reportDisciplinesHtml(rep);
    if (els.anlModalSessions) {
      els.anlModalSessions.innerHTML = reportSessionsHtml(rep, { withDelete: true });
      els.anlModalSessions.querySelectorAll('.modal-del-session-btn').forEach((btn) => {
        btn.addEventListener('click', () => deleteHistoryRecord(btn.dataset.id, rep.name));
      });
    }

    if (els.anlModal) els.anlModal.classList.remove('hidden');
  }

  // ==========================================================================
  // COLOUR PDF REPORTS (BULK & SINGLE ATHLETE)
  // ==========================================================================
  const pdfState = { athletes: [], excluded: new Set(), loadId: 0 };

  function getPdfQueryString() {
    return new URLSearchParams({
      days: els.pdfDaysSelect?.value || '30',
      mode: els.pdfModeSelect?.value || 'all',
      discipline: els.pdfDiscSelect?.value || 'all',
      q: els.pdfSearchInput?.value?.trim() || '',
    }).toString();
  }

  function selectedPdfKeys() {
    return pdfState.athletes.map((a) => a.nameKey).filter((key) => !pdfState.excluded.has(key));
  }

  function updatePdfSelection() {
    const total = pdfState.athletes.length;
    const selected = selectedPdfKeys().length;
    els.pdfSelectedCount.textContent = `${selected} / ${total} sporcu seçili`;
    els.pdfSelectAll.checked = total > 0 && selected === total;
    els.pdfSelectAll.indeterminate = selected > 0 && selected < total;
    els.pdfCreateBtn.disabled = selected === 0;
  }

  function renderPdfAthletes() {
    els.pdfAthletesTbody.innerHTML = pdfState.athletes.length
      ? pdfState.athletes
          .map(
            (a) => `
          <tr>
            <td><input type="checkbox" class="pdf-athlete-chk" data-name-key="${escapeHtml(a.nameKey)}" aria-label="${escapeHtml(a.name)}" ${pdfState.excluded.has(a.nameKey) ? '' : 'checked'} /></td>
            <td><strong>${escapeHtml(a.name)}</strong>${a.rankTitle ? `<div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(a.rankTitle)}</div>` : ''}</td>
            <td class="mono">${a.sessionCount}</td>
            <td class="mono">${a.totalArrows}</td>
            <td class="mono" style="font-weight:800; color:var(--gold-300);">${a.averagePerArrow.toFixed(2)}</td>
            <td class="mono" style="font-size:0.73rem;">${escapeHtml(a.lastShotAtTR)}</td>
          </tr>
        `
          )
          .join('')
      : '<tr><td colspan="6" class="empty-state">Seçilen tarih aralığı ve filtrede sporcu kaydı bulunmuyor.</td></tr>';
    updatePdfSelection();
  }

  async function loadPdfAthletes() {
    if (!Admin.token) return;
    const loadId = ++pdfState.loadId;
    els.pdfCreateBtn.disabled = true;
    try {
      const resp = await adminFetch(`/api/admin/analytics/athletes?${getPdfQueryString()}`);
      const data = await resp.json();
      if (!data.ok) throw new Error('Sporcu listesi alınamadı.');
      if (loadId !== pdfState.loadId) return; // a newer filter is already loading
      pdfState.athletes = data.athletes || [];
      renderPdfAthletes();
    } catch (err) {
      if (loadId !== pdfState.loadId) return;
      showToast(err.message || 'Sporcu listesi alınamadı.', 'error');
      updatePdfSelection();
    }
  }

  function selectedOptionText(select) {
    return (select?.selectedOptions?.[0]?.textContent || '').replace(/^📅\s*/, '').trim();
  }

  function reportBannerHtml(title, subtitle) {
    return `
      <header class="report-banner">
        <img class="report-org" src="/img/okzar-logo.svg" alt="OKZAR" width="548" height="108">
        <h1>${escapeHtml(title)}</h1>
        <div class="report-sub">${escapeHtml(subtitle)}</div>
      </header>
    `;
  }

  function athleteReportHtml(rep, { analysis = true, ends = true } = {}) {
    const panel = (label, body, cls = '') => `
      <div class="panel-card report-panel ${cls}">
        <div class="form-section-label">${label}</div>
        ${body}
      </div>
    `;
    return `
      <section class="report-section">
        ${reportBannerHtml(rep.rankTitle ? `${rep.name} (${rep.rankTitle})` : rep.name, reportSubtitle(rep))}
        ${
          analysis
            ? `
          <div class="report-kpis">${reportKpisHtml(rep)}</div>
          <div class="report-insights">
            <div class="form-section-label">🧠 Spor Bilimleri Otomatik Değerlendirme</div>
            <ul>${reportInsightsHtml(rep)}</ul>
          </div>
          <div class="report-grid-2">
            ${panel('📈 Oturumlara Göre Ok Ortalaması Gelişimi', reportTimelineChartHtml(rep))}
            ${panel('🎯 Son Oturum Seri Ritmi &amp; Yorgunluk Eğrisi', reportEndsChartHtml(rep))}
            ${panel('🎯 WA Halka İsabet Dağılımı (Tüm Oklar)', reportDistributionHtml(rep))}
            ${panel('🏹 Kategori Bazlı Performans Özeti', reportDisciplinesHtml(rep))}
          </div>`
            : ''
        }
        ${ends ? `<div class="form-section-label report-heading">📋 Tüm Oturum &amp; Seri Kayıtları</div><div class="report-sessions">${reportSessionsHtml(rep)}</div>` : ''}
      </section>
    `;
  }

  function teamSummaryHtml(reports, filterText) {
    const sum = (key) => reports.reduce((acc, r) => acc + (r[key] || 0), 0);
    const arrows = sum('totalArrows');
    const average = arrows > 0 ? (sum('totalScore') / arrows).toFixed(2) : '0.00';
    const tile = (label, value, primary = false) =>
      `<div class="kpi-tile ${primary ? 'primary' : ''}"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div></div>`;
    return `
      <section class="report-section">
        ${reportBannerHtml('Toplu Sporcu Analiz Raporu', `${filterText} • Rapor Tarihi: ${formatDateTimeTR()}`)}
        <div class="report-kpis cols-4">
          ${tile('Kayıtlı Atış Oturumu', sum('sessionCount'), true)}
          ${tile('Farklı Sporcu', reports.length)}
          ${tile('Toplam Kaydedilen Ok', arrows)}
          ${tile('Takım Ok Ort.', average)}
        </div>
        <div class="form-section-label report-heading">🎯 Bireysel Sporcu Analizleri</div>
        <div class="table-scroll">
          <table class="data-table report-wide-table">
            <thead><tr><th>Sporcu</th><th>Oturum</th><th>Ok</th><th>Ok Ort.</th><th>En İyi</th><th>Altın %</th><th>İstikrar</th><th>Yorgunluk / Trend</th><th>Son Atış</th></tr></thead>
            <tbody>${reports
              .map((r) => athleteRowHtml({ ...r, disciplinesUsed: r.disciplineBreakdown.map((d) => d.shortName) }))
              .join('')}</tbody>
          </table>
        </div>
      </section>
    `;
  }

  function historyReportHtml(records) {
    return `
      <section class="report-section">
        ${reportBannerHtml('Tüm Atış Kayıtları', `${records.length} oturum • Rapor Tarihi: ${formatDateTimeTR()}`)}
        <div class="table-scroll">
          <table class="data-table report-wide-table">
            <thead><tr><th>Tarih / Saat</th><th>Durum</th><th>Sporcu</th><th>Mod &amp; Kategori</th><th>Seri</th><th>10+X / X</th><th>Ort.</th><th>Toplam</th></tr></thead>
            <tbody>${records.map((r) => historyRowHtml(r)).join('')}</tbody>
          </table>
        </div>
      </section>
    `;
  }

  async function printReport() {
    // Browsers use the page title as the suggested PDF file name
    const previousTitle = document.title;
    if (document.fonts?.ready) await document.fonts.ready;
    if (els.reportView.classList.contains('hidden')) return;
    window.addEventListener('afterprint', () => (document.title = previousTitle), { once: true });
    document.title = Admin.reportFileName;
    window.print();
  }

  function openReportView(title, fileName, html) {
    Admin.reportFileName = `${fileName}_${formatDateTR().replace(/\./g, '-')}`;
    els.reportViewTitle.textContent = title;
    els.reportPages.innerHTML = html;
    els.reportView.classList.remove('hidden');
    els.reportView.scrollTop = 0;
    document.body.classList.add('report-open');
    requestAnimationFrame(() => printReport());
  }

  function closeReportView() {
    els.reportView.classList.add('hidden');
    els.reportPages.innerHTML = '';
    document.body.classList.remove('report-open');
  }

  function openSingleReport(rep) {
    openReportView(`PDF Önizleme: ${rep.name}`, `Analiz_${rep.name.trim().replace(/\s+/g, '_')}`, athleteReportHtml(rep));
  }

  async function createBulkPdf() {
    const parts = {
      summary: els.pdfOptSummary.checked,
      analysis: els.pdfOptAnalysis.checked,
      ends: els.pdfOptEnds.checked,
      history: els.pdfOptHistory.checked,
    };
    if (!Object.values(parts).some(Boolean)) {
      showToast('PDF içeriğinden en az bir bölüm seçin.', 'error');
      return;
    }

    const keys = new Set(selectedPdfKeys());
    const qs = getPdfQueryString();
    const filterText = [els.pdfDaysSelect, els.pdfModeSelect, els.pdfDiscSelect].map(selectedOptionText).join(' • ');
    els.pdfCreateBtn.disabled = true;
    els.pdfCreateBtn.textContent = '⏳ Hazırlanıyor...';
    try {
      const [repResp, histResp] = await Promise.all([
        adminFetch(`/api/admin/analytics/reports?${qs}`),
        adminFetch(`/api/admin/history?${qs}`),
      ]);
      const repData = await repResp.json();
      const histData = await histResp.json();
      if (!repData.ok || !histData.ok) throw new Error('Analiz verileri alınamadı.');

      const reports = repData.reports.filter((r) => keys.has(r.nameKey));
      const records = histData.records.filter((r) => keys.has(r.nameKey));
      if (!reports.length) throw new Error('Seçilen sporcular için kayıt bulunamadı.');

      const missing = [repData.archive, histData.archive].find((arch) => arch?.ok === false);
      if (missing) showToast('Drive arşivi okunamadı. PDF yalnızca uygulamadaki kayıtları içeriyor.', 'error');

      const html = [
        missing
          ? `<p class="report-missing">⚠️ Bu rapor eksik olabilir. Drive arşivi okunamadı: ${escapeHtml(missing.error)}</p>`
          : '',
        parts.summary ? teamSummaryHtml(reports, filterText) : '',
        ...(parts.analysis || parts.ends ? reports.map((r) => athleteReportHtml(r, parts)) : []),
        parts.history ? historyReportHtml(records) : '',
      ].join('');
      openReportView(`PDF Önizleme: ${reports.length} sporcu`, 'OKZAR_Toplu_Analiz', html);
    } catch (err) {
      showToast(err.message || 'PDF hazırlanamadı.', 'error');
    } finally {
      els.pdfCreateBtn.textContent = '📄 PDF Oluştur';
      updatePdfSelection();
    }
  }

  function bindPdfEvents() {
    let searchTimer = null;
    [els.pdfDaysSelect, els.pdfModeSelect, els.pdfDiscSelect].forEach((sel) => {
      sel.addEventListener('change', () => loadPdfAthletes());
    });
    els.pdfSearchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadPdfAthletes(), 220);
    });
    els.pdfSelectAll.addEventListener('change', () => {
      pdfState.athletes.forEach((a) => {
        if (els.pdfSelectAll.checked) pdfState.excluded.delete(a.nameKey);
        else pdfState.excluded.add(a.nameKey);
      });
      renderPdfAthletes();
    });
    els.pdfAthletesTbody.addEventListener('change', (e) => {
      const key = e.target.dataset?.nameKey;
      if (key === undefined) return;
      if (e.target.checked) pdfState.excluded.delete(key);
      else pdfState.excluded.add(key);
      updatePdfSelection();
    });
    els.pdfCreateBtn.addEventListener('click', () => createBulkPdf());
    els.reportSaveBtn.addEventListener('click', () => printReport());
    els.reportCloseBtn.addEventListener('click', closeReportView);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.reportView.classList.contains('hidden')) closeReportView();
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    if (isManager) {
      document.title = 'Yönetici Paneli | OKZAR';
      $('panel-role').textContent = 'Yönetici Paneli';
      $('back-to-clubs').classList.remove('hidden');
      document.body.classList.add('is-manager');
    }
    // A coach without a chosen club signs in with the club's code first
    if (!isManager && (!window.Club.code || !Admin.token || window.CoachGate.wantsApply())) return showAuthGate();
    if (!(await window.Club.ready())) return;
    bindEvents();
    bootAuthenticatedAdmin();
  });
})();
