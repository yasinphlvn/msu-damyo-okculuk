const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'archery-db.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Runtime tunnel / public URL reported by launcher or env
let runtimePublicUrl = normalizePublicUrl(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '');

function normalizePublicUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

function getLocalLanIPs() {
  const interfaces = os.networkInterfaces();
  const preferred = [];
  const fallback = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!Array.isArray(addrs)) continue;
    const isVirtual = /^(docker|veth|br-|virbr|vmnet|vbox|lo|utun|tun|tap|tailscale)/i.test(name);
    for (const addr of addrs) {
      const family = typeof addr.family === 'string' ? addr.family : String(addr.family);
      if (family !== 'IPv4' && family !== '4') continue;
      if (addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue; // link-local APPA
      if (!isVirtual) {
        preferred.push(addr.address);
      } else {
        fallback.push(addr.address);
      }
    }
  }
  // Prefer private RFC1918 LAN addresses (192.168.x.x first, then 10.x.x.x, then 172.x.x.x)
  const rankIp = (ip) => {
    if (ip.startsWith('192.168.')) return 1;
    if (ip.startsWith('10.')) return 2;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 3;
    return 4;
  };
  preferred.sort((a, b) => rankIp(a) - rankIp(b));
  fallback.sort((a, b) => rankIp(a) - rankIp(b));
  return [...new Set([...preferred, ...fallback])];
}

function isLocalHostname(hostHeader) {
  const h = String(hostHeader || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return !h || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0';
}

function isLoopbackRequest(req) {
  const ip = String(req.socket?.remoteAddress || req.ip || '').toLowerCase();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

// ============================================================================
// WORLD ARCHERY (WA) / TOF DISCIPLINE DEFINITIONS
// ============================================================================
const DISCIPLINES = {
  recurve_indoor: {
    id: 'recurve_indoor',
    order: 1,
    name: 'Klasik Yay — Kapalı Salon',
    shortName: 'Klasik Salon',
    bowType: 'Klasik Yay',
    bowCode: 'R',
    venue: 'Kapalı Salon',
    distance: '18m',
    targetFace: '40 cm (10 Bölge / 3-Spot)',
    arrowsPerEnd: 3,
    officialEnds: 20,
    halfEnds: 10,
    maxArrows: 60,
    maxScore: 600,
    validValues: ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'],
    primaryRange: ['X', '10', '9', '8', '7', '6'],
    compoundInnerTen: false,
    ruleSummary: 'WA 18m Kapalı Salon: 20 seri × 3 ok (60 ok, maks 600 puan). X ve 10 = 10 puan. Eşitlikte önce 10+X, sonra X sayısına bakılır.',
  },
  recurve_outdoor: {
    id: 'recurve_outdoor',
    order: 2,
    name: 'Klasik Yay — Açık Hava',
    shortName: 'Klasik Açık',
    bowType: 'Klasik Yay',
    bowCode: 'R',
    venue: 'Açık Hava',
    distance: '70m',
    targetFace: '122 cm (10 Bölge)',
    arrowsPerEnd: 6,
    officialEnds: 12,
    halfEnds: 6,
    maxArrows: 72,
    maxScore: 720,
    validValues: ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'],
    primaryRange: ['X', '10', '9', '8', '7', '6'],
    compoundInnerTen: false,
    ruleSummary: 'WA 720 Açık Hava (70m): 12 seri × 6 ok (72 ok, maks 720 puan). 122 cm hedef yüzü. Eşitlikte 10+X ve X sayısına bakılır.',
  },
  compound_indoor: {
    id: 'compound_indoor',
    order: 3,
    name: 'Makaralı Yay — Kapalı Salon',
    shortName: 'Makaralı Salon',
    bowType: 'Makaralı Yay',
    bowCode: 'C',
    venue: 'Kapalı Salon',
    distance: '18m',
    targetFace: '40 cm Triple Spot (İç 10)',
    arrowsPerEnd: 3,
    officialEnds: 20,
    halfEnds: 10,
    maxArrows: 60,
    maxScore: 600,
    validValues: ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'],
    primaryRange: ['X', '10', '9', '8', '7', '6'],
    compoundInnerTen: true,
    ruleSummary: 'WA 18m Makaralı Salon: 20 seri × 3 ok (60 ok, maks 600 puan). WA kuralına göre sadece iç 10 (2 cm) halkası 10 puan, dış 10 halkası 9 puandır.',
  },
  compound_outdoor: {
    id: 'compound_outdoor',
    order: 4,
    name: 'Makaralı Yay — Açık Hava',
    shortName: 'Makaralı Açık',
    bowType: 'Makaralı Yay',
    bowCode: 'C',
    venue: 'Açık Hava',
    distance: '50m',
    targetFace: '80 cm 6-Halka (10-5)',
    arrowsPerEnd: 6,
    officialEnds: 12,
    halfEnds: 6,
    maxArrows: 72,
    maxScore: 720,
    validValues: ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'],
    primaryRange: ['X', '10', '9', '8', '7', '6', '5'],
    compoundInnerTen: false,
    ruleSummary: 'WA 50m Makaralı Açık Hava: 12 seri × 6 ok (72 ok, maks 720 puan). 80 cm 6-halka hedef yüzü. Eşitlikte 10+X ve X sayısına bakılır.',
  },
};

const DISCIPLINE_ORDER = ['recurve_indoor', 'recurve_outdoor', 'compound_indoor', 'compound_outdoor'];

const MODES = {
  competition: {
    id: 'competition',
    name: 'Müsabaka',
    description: 'Resmi World Archery seri limitli yarışma modu ve anlık kategori sıralaması',
  },
  training: {
    id: 'training',
    name: 'Antrenman',
    description: 'Esnek seri sayısı, ok ortalaması ve performans takibi',
  },
};

const ARROW_SCORE_MAP = {
  X: 10, '10': 10, '9': 9, '8': 8, '7': 7, '6': 6,
  '5': 5, '4': 4, '3': 3, '2': 2, '1': 1, M: 0,
};

const ARROW_SORT_WEIGHT = {
  X: 11, '10': 10, '9': 9, '8': 8, '7': 7, '6': 6,
  '5': 5, '4': 4, '3': 3, '2': 2, '1': 1, M: 0,
};

// ============================================================================
// PERSISTENT DATABASE STATE
// ============================================================================
function createDefaultState() {
  const today = new Date().toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const envJoinCode = String(process.env.JOIN_CODE || '').trim().toUpperCase().slice(0, 24);
  return {
    version: 1,
    settings: {
      sessionTitle: `MSÜ DAMYO Okçuluk — ${today}`,
      adminPin: process.env.ADMIN_PIN || '2026',
      joinCode: envJoinCode,
      requireJoinCode: Boolean(envJoinCode),
      publicUrl: normalizePublicUrl(process.env.PUBLIC_URL || ''),
      tokenSecret: crypto.randomBytes(24).toString('hex'),
      competitionLocked: false,
      driveWebhookUrl: process.env.GDRIVE_WEBHOOK_URL || '',
      driveAutoSync: true,
      driveFolderUrl: '',
      driveSheetUrl: '',
      lastDriveSyncAt: null,
      lastDriveSyncStatus: null,
    },
    athletes: {}, // athleteId -> AthleteRecord
    archives: [], // historical archived sessions
    syncLogs: [], // last 25 Google Drive sync logs
  };
}

let state = createDefaultState();

function loadDatabase() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const defaults = createDefaultState();
      state = {
        ...defaults,
        ...parsed,
        settings: {
          ...defaults.settings,
          ...(parsed.settings || {}),
        },
        athletes: parsed.athletes || {},
        archives: Array.isArray(parsed.archives) ? parsed.archives : [],
        syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs : [],
      };
      // Ensure persistent token secret exists
      if (!state.settings.tokenSecret) {
        state.settings.tokenSecret = crypto.randomBytes(24).toString('hex');
      }
      // Respect env vars if explicitly configured and state value empty
      if (process.env.ADMIN_PIN && !parsed.settings?.adminPin) {
        state.settings.adminPin = process.env.ADMIN_PIN;
      }
      if (process.env.GDRIVE_WEBHOOK_URL && !state.settings.driveWebhookUrl) {
        state.settings.driveWebhookUrl = process.env.GDRIVE_WEBHOOK_URL;
      }
      if (process.env.PUBLIC_URL && !state.settings.publicUrl) {
        state.settings.publicUrl = normalizePublicUrl(process.env.PUBLIC_URL);
      }
      // Recompute all athlete stats cleanly on boot
      for (const athlete of Object.values(state.athletes)) {
        recomputeAthleteStats(athlete);
      }
      console.log(`[DB] Loaded ${Object.keys(state.athletes).length} active athletes, ${state.archives.length} archived sessions.`);
    } else {
      saveDatabaseNow();
    }
  } catch (err) {
    console.error('[DB] Failed to load database, initializing fresh state:', err.message);
    state = createDefaultState();
    saveDatabaseNow();
  }
}

let saveTimer = null;
function saveDatabaseNow() {
  try {
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.error('[DB] Save error:', err.message);
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveDatabaseNow();
  }, 250);
}

// ============================================================================
// SCORING & WORLD ARCHERY RANKING ENGINE
// ============================================================================
function normalizeArrow(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim().toUpperCase();
  if (s === '0' || s === 'MISS') return 'M';
  if (Object.prototype.hasOwnProperty.call(ARROW_SCORE_MAP, s)) return s;
  return null;
}

function sortArrowsWA(arrows) {
  return [...arrows].sort((a, b) => (ARROW_SORT_WEIGHT[b] ?? 0) - (ARROW_SORT_WEIGHT[a] ?? 0));
}

function computeEndMetrics(arrows) {
  let total = 0;
  let tensAndXs = 0;
  let xs = 0;
  let nines = 0;
  let misses = 0;
  for (const a of arrows) {
    const pts = ARROW_SCORE_MAP[a] ?? 0;
    total += pts;
    if (a === 'X') {
      xs += 1;
      tensAndXs += 1;
    } else if (a === '10') {
      tensAndXs += 1;
    } else if (a === '9') {
      nines += 1;
    } else if (a === 'M') {
      misses += 1;
    }
  }
  return { total, tensAndXs, xs, nines, misses };
}

function recomputeAthleteStats(athlete) {
  const disc = DISCIPLINES[athlete.disciplineId] || DISCIPLINES.recurve_indoor;
  let totalScore = 0;
  let firstHalfScore = 0;
  let secondHalfScore = 0;
  let tensAndXs = 0;
  let xs = 0;
  let nines = 0;
  let misses = 0;
  let arrowsShot = 0;
  let bestEndScore = 0;
  let runningTotal = 0;

  const ends = Array.isArray(athlete.ends) ? athlete.ends : [];
  athlete.ends = ends.map((end, idx) => {
    const sorted = sortArrowsWA(end.arrows.map(normalizeArrow).filter(Boolean));
    const m = computeEndMetrics(sorted);
    runningTotal += m.total;
    totalScore += m.total;
    tensAndXs += m.tensAndXs;
    xs += m.xs;
    nines += m.nines;
    misses += m.misses;
    arrowsShot += sorted.length;
    if (m.total > bestEndScore) bestEndScore = m.total;
    if (idx < disc.halfEnds) {
      firstHalfScore += m.total;
    } else if (idx < disc.officialEnds) {
      secondHalfScore += m.total;
    }
    return {
      endNumber: idx + 1,
      arrows: sorted,
      endTotal: m.total,
      runningTotal,
      tensAndXs: m.tensAndXs,
      xs: m.xs,
      recordedAt: end.recordedAt || new Date().toISOString(),
      editedAt: end.editedAt || null,
    };
  });

  const endsCompleted = athlete.ends.length;
  const targetEnds =
    athlete.mode === 'competition'
      ? disc.officialEnds
      : athlete.trainingTargetEnds || 0; // 0 = sınırsız antrenman
  const isComplete =
    athlete.mode === 'competition'
      ? endsCompleted >= disc.officialEnds
      : targetEnds > 0 && endsCompleted >= targetEnds;

  athlete.totalScore = totalScore;
  athlete.firstHalfScore = firstHalfScore;
  athlete.secondHalfScore = secondHalfScore;
  athlete.tensAndXs = tensAndXs;
  athlete.xs = xs;
  athlete.nines = nines;
  athlete.misses = misses;
  athlete.arrowsShot = arrowsShot;
  athlete.endsCompleted = endsCompleted;
  athlete.bestEndScore = bestEndScore;
  athlete.averagePerArrow = arrowsShot > 0 ? Number((totalScore / arrowsShot).toFixed(2)) : 0;
  athlete.averagePerEnd = endsCompleted > 0 ? Number((totalScore / endsCompleted).toFixed(2)) : 0;
  athlete.isComplete = isComplete;
  return athlete;
}

function compareAthletesWA(a, b) {
  if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
  if (b.tensAndXs !== a.tensAndXs) return b.tensAndXs - a.tensAndXs;
  if (b.xs !== a.xs) return b.xs - a.xs;
  if (b.averagePerArrow !== a.averagePerArrow) return b.averagePerArrow - a.averagePerArrow;
  return a.name.localeCompare(b.name, 'tr');
}

function isExactWATie(a, b) {
  return (
    a.totalScore === b.totalScore &&
    a.tensAndXs === b.tensAndXs &&
    a.xs === b.xs &&
    a.arrowsShot === b.arrowsShot
  );
}

// Track live online socket presence per athleteId
const onlineAthletes = new Map(); // athleteId -> Set<socketId>

function isAthleteOnline(athleteId) {
  const set = onlineAthletes.get(athleteId);
  return Boolean(set && set.size > 0);
}

function buildRankedList(mode, disciplineId) {
  const list = Object.values(state.athletes).filter(
    (a) => a.mode === mode && a.disciplineId === disciplineId
  );
  list.sort(compareAthletesWA);

  let currentRank = 0;
  let prev = null;
  return list.map((athlete, idx) => {
    if (!prev || !isExactWATie(prev, athlete)) {
      currentRank = idx + 1;
    }
    prev = athlete;
    const disc = DISCIPLINES[athlete.disciplineId];
    const lastEnd = athlete.ends.length > 0 ? athlete.ends[athlete.ends.length - 1] : null;
    return {
      id: athlete.id,
      name: athlete.name,
      rankTitle: athlete.rankTitle || '',
      mode: athlete.mode,
      disciplineId: athlete.disciplineId,
      disciplineShort: disc.shortName,
      rank: currentRank,
      totalScore: athlete.totalScore,
      firstHalfScore: athlete.firstHalfScore,
      secondHalfScore: athlete.secondHalfScore,
      tensAndXs: athlete.tensAndXs,
      xs: athlete.xs,
      nines: athlete.nines,
      misses: athlete.misses,
      arrowsShot: athlete.arrowsShot,
      endsCompleted: athlete.endsCompleted,
      officialEnds: disc.officialEnds,
      trainingTargetEnds: athlete.trainingTargetEnds || 0,
      arrowsPerEnd: disc.arrowsPerEnd,
      maxScore: disc.maxScore,
      averagePerArrow: athlete.averagePerArrow,
      averagePerEnd: athlete.averagePerEnd,
      bestEndScore: athlete.bestEndScore,
      isComplete: athlete.isComplete,
      online: isAthleteOnline(athlete.id),
      lastEnd,
      updatedAt: athlete.updatedAt,
      createdAt: athlete.createdAt,
    };
  });
}

function buildAllLeaderboards() {
  const boards = {
    competition: {},
    training: {},
  };
  const counts = {
    totalAthletes: Object.keys(state.athletes).length,
    onlineCount: 0,
    competition: { total: 0 },
    training: { total: 0 },
  };

  for (const id of Object.keys(state.athletes)) {
    if (isAthleteOnline(id)) counts.onlineCount += 1;
  }

  for (const mode of ['competition', 'training']) {
    for (const discId of DISCIPLINE_ORDER) {
      const ranked = buildRankedList(mode, discId);
      boards[mode][discId] = ranked;
      counts[mode][discId] = ranked.length;
      counts[mode].total += ranked.length;
    }
  }

  return {
    sessionTitle: state.settings.sessionTitle,
    competitionLocked: state.settings.competitionLocked,
    updatedAt: new Date().toISOString(),
    counts,
    boards,
  };
}

function getAthleteRankInfo(athleteId) {
  const athlete = state.athletes[athleteId];
  if (!athlete) return null;
  const list = buildRankedList(athlete.mode, athlete.disciplineId);
  const found = list.find((item) => item.id === athleteId);
  return {
    rank: found ? found.rank : null,
    totalInDiscipline: list.length,
  };
}

// ============================================================================
// TURKEY DATE & TIME FORMATTERS (Europe/Istanbul)
// ============================================================================
function formatDateTR(iso) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleDateString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatTimeTR(iso) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleTimeString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatDateTimeTR(iso) {
  return `${formatDateTR(iso)} ${formatTimeTR(iso)}`;
}

// ============================================================================
// GOOGLE DRIVE CLOUD SYNC (APPS SCRIPT WEBHOOK)
// ============================================================================
let driveSyncDebounce = null;
let driveSyncInFlight = false;

function buildCloudSnapshot(triggerReason = 'auto') {
  const snapshot = buildAllLeaderboards();
  const rows = [];
  for (const mode of ['competition', 'training']) {
    for (const discId of DISCIPLINE_ORDER) {
      const disc = DISCIPLINES[discId];
      const ranked = snapshot.boards[mode][discId];
      for (const r of ranked) {
        const full = state.athletes[r.id];
        const tsRef = r.updatedAt || r.createdAt;
        const endsSummary = (full?.ends || [])
          .map((e) => `S${e.endNumber}:[${e.arrows.join(',')}]=(${e.endTotal}) [${formatDateTimeTR(e.recordedAt)}]`)
          .join(' | ');
        rows.push({
          sessionTitle: state.settings.sessionTitle,
          dateOnly: formatDateTR(tsRef),
          timeOnly: formatTimeTR(tsRef),
          date: formatDateTimeTR(tsRef),
          createdAtFormatted: formatDateTimeTR(r.createdAt),
          updatedAtFormatted: formatDateTimeTR(tsRef),
          mode: mode === 'competition' ? 'Müsabaka' : 'Antrenman',
          discipline: disc.name,
          distance: disc.distance,
          rank: r.rank,
          name: r.name,
          rankTitle: r.rankTitle || '',
          totalScore: r.totalScore,
          firstHalf: r.firstHalfScore,
          secondHalf: r.secondHalfScore,
          tensAndXs: r.tensAndXs,
          xs: r.xs,
          arrowsShot: r.arrowsShot,
          endsCompleted: r.endsCompleted,
          averagePerArrow: r.averagePerArrow,
          bestEnd: r.bestEndScore,
          endsSummary,
        });
      }
    }
  }

  return {
    app: 'MSU_DAMYO_OKCULUK_YG_APEX',
    designer: 'Dr. Yasin Gökşin (Y·G APEX)',
    triggerReason,
    syncedAt: new Date().toISOString(),
    syncedAtTR: formatDateTimeTR(new Date().toISOString()),
    sessionTitle: state.settings.sessionTitle,
    summaryCounts: snapshot.counts,
    rows,
    backupState: {
      version: state.version,
      settings: {
        sessionTitle: state.settings.sessionTitle,
        competitionLocked: state.settings.competitionLocked,
      },
      athletes: state.athletes,
      archives: state.archives,
    },
  };
}

function appendSyncLog(entry) {
  state.syncLogs.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    ...entry,
  });
  if (state.syncLogs.length > 25) {
    state.syncLogs = state.syncLogs.slice(0, 25);
  }
}

async function syncToGoogleDrive(triggerReason = 'manual') {
  const url = (state.settings.driveWebhookUrl || '').trim();
  if (!url) {
    return {
      ok: false,
      error: 'Google Drive Web App URL henüz tanımlanmadı.',
    };
  }
  if (!/^https:\/\/script\.google\.com\//i.test(url) && !/^https:\/\/script\.googleusercontent\.com\//i.test(url)) {
    return {
      ok: false,
      error: 'Geçerli bir Google Apps Script Web App URL (https://script.google.com/...) girilmelidir.',
    };
  }
  if (driveSyncInFlight) {
    return { ok: false, error: 'Önceki senkronizasyon devam ediyor, lütfen birkaç saniye bekleyin.' };
  }

  driveSyncInFlight = true;
  const payload = buildCloudSnapshot(triggerReason);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18000);
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const text = await resp.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text.slice(0, 300) };
    }

    if (!resp.ok || (parsed && parsed.ok === false)) {
      const errMsg = parsed?.error || `HTTP ${resp.status}`;
      state.settings.lastDriveSyncStatus = `Hata: ${errMsg}`;
      appendSyncLog({ trigger: triggerReason, ok: false, message: errMsg });
      scheduleSave();
      broadcastAdminMeta();
      return { ok: false, error: errMsg };
    }

    state.settings.lastDriveSyncAt = new Date().toISOString();
    state.settings.lastDriveSyncStatus = 'Başarılı';
    if (parsed?.folderUrl) state.settings.driveFolderUrl = parsed.folderUrl;
    if (parsed?.sheetUrl) state.settings.driveSheetUrl = parsed.sheetUrl;

    appendSyncLog({
      trigger: triggerReason,
      ok: true,
      message: `${payload.rows.length} sporcu kaydı Drive'a yedeklendi`,
      fileUrl: parsed?.sheetUrl || parsed?.fileUrl || '',
    });
    scheduleSave();
    broadcastAdminMeta();

    return {
      ok: true,
      syncedAt: state.settings.lastDriveSyncAt,
      rowsCount: payload.rows.length,
      folderUrl: state.settings.driveFolderUrl,
      sheetUrl: state.settings.driveSheetUrl,
      details: parsed,
    };
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'Bağlantı zaman aşımına uğradı (18sn).' : err.message;
    state.settings.lastDriveSyncStatus = `Hata: ${msg}`;
    appendSyncLog({ trigger: triggerReason, ok: false, message: msg });
    scheduleSave();
    broadcastAdminMeta();
    return { ok: false, error: msg };
  } finally {
    driveSyncInFlight = false;
  }
}

async function restoreFromGoogleDrive() {
  const url = (state.settings.driveWebhookUrl || '').trim();
  if (!url) {
    return { ok: false, error: 'Google Drive Web App URL tanımlı değil.' };
  }
  try {
    const sep = url.includes('?') ? '&' : '?';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18000);
    const resp = await fetch(`${url}${sep}action=restore`, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = await resp.json();
    if (!resp.ok || !data.ok || !data.backupState) {
      return { ok: false, error: data.error || 'Drive üzerinde geri yüklenecek yedek bulunamadı.' };
    }

    const b = data.backupState;
    if (b.settings?.sessionTitle) state.settings.sessionTitle = b.settings.sessionTitle;
    if (typeof b.settings?.competitionLocked === 'boolean') {
      state.settings.competitionLocked = b.settings.competitionLocked;
    }
    if (b.athletes && typeof b.athletes === 'object') {
      state.athletes = b.athletes;
      for (const ath of Object.values(state.athletes)) {
        recomputeAthleteStats(ath);
      }
    }
    if (Array.isArray(b.archives)) {
      state.archives = b.archives;
    }
    appendSyncLog({
      trigger: 'restore',
      ok: true,
      message: `Drive yedeğinden ${Object.keys(state.athletes).length} sporcu geri yüklendi`,
    });
    saveDatabaseNow();
    broadcastLeaderboards();
    broadcastAdminMeta();
    return {
      ok: true,
      restoredAthletes: Object.keys(state.athletes).length,
      restoredArchives: state.archives.length,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function scheduleDriveAutoSync(reason = 'score_update') {
  if (!state.settings.driveAutoSync || !state.settings.driveWebhookUrl) return;
  if (driveSyncDebounce) clearTimeout(driveSyncDebounce);
  driveSyncDebounce = setTimeout(() => {
    driveSyncDebounce = null;
    syncToGoogleDrive(reason).catch(() => {});
  }, 4000);
}

// ============================================================================
// EXPRESS + SOCKET.IO SERVER
// ============================================================================
const app = express();
app.set('trust proxy', true);
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  transports: ['polling', 'websocket'],
  pingInterval: 20000,
  pingTimeout: 30000,
  connectTimeout: 20000,
});

// Cross-device CORS & fresh API responses (prevents stale Safari/WebView caches)
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-admin-token');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  }
  return next();
});

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Persistent HMAC-signed Admin Auth Tokens (survive restarts & mobile reconnects; auto-invalidate on PIN change)
const revokedAdminTokens = new Set();
const ADMIN_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getAdminSigningKey() {
  return `${state.settings.tokenSecret || 'msu-damyo'}:${String(state.settings.adminPin)}`;
}

function createAdminToken() {
  const payload = Buffer.from(
    JSON.stringify({
      iat: Date.now(),
      exp: Date.now() + ADMIN_TOKEN_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getAdminSigningKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function isValidAdminToken(token) {
  if (!token || typeof token !== 'string' || revokedAdminTokens.has(token)) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', getAdminSigningKey()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

function isJoinCodeRequired() {
  return Boolean(state.settings.requireJoinCode && String(state.settings.joinCode || '').trim());
}

function normalizeJoinCode(code) {
  return String(code || '').trim().toUpperCase().replace(/\s+/g, '');
}

function matchesJoinCode(candidate) {
  if (!isJoinCodeRequired()) return true;
  return normalizeJoinCode(candidate) === normalizeJoinCode(state.settings.joinCode);
}

function resolveShareEndpoints(req, targetMode = 'auto') {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwardedProto || req.protocol || 'http';
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`).split(',')[0].trim();
  const requestBase = `${proto}://${host}`;
  const reqIsLocal = isLocalHostname(host);
  const reqIsPrivateIp = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host.replace(/:\d+$/, ''));

  const isCloudHost = Boolean(
    process.env.RENDER ||
      process.env.RENDER_EXTERNAL_URL ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.FLY_APP_NAME
  );
  const configuredPublic = normalizePublicUrl(runtimePublicUrl || state.settings.publicUrl || '');
  const requestOnline = !reqIsLocal && !reqIsPrivateIp ? requestBase : '';
  const onlineUrl = configuredPublic || requestOnline;
  const lanUrls = isCloudHost ? [] : getLocalLanIPs().map((ip) => `http://${ip}:${PORT}`);

  let activeBaseUrl = requestBase;
  let activeMode = 'local';

  if (targetMode === 'lan' && lanUrls.length > 0) {
    activeBaseUrl = lanUrls[0];
    activeMode = 'lan';
  } else if (targetMode === 'online' && onlineUrl) {
    activeBaseUrl = onlineUrl;
    activeMode = 'online';
  } else if (onlineUrl) {
    activeBaseUrl = onlineUrl;
    activeMode = 'online';
  } else if (!reqIsLocal) {
    activeBaseUrl = requestBase;
    activeMode = reqIsPrivateIp ? 'lan' : 'online';
  } else if (lanUrls.length > 0) {
    activeBaseUrl = lanUrls[0];
    activeMode = 'lan';
  } else {
    activeBaseUrl = requestBase;
    activeMode = 'localhost';
  }

  return {
    activeBaseUrl,
    activeMode,
    onlineUrl,
    lanUrls,
    isLocalhostOnly: activeMode === 'localhost',
  };
}

function extractAdminToken(req) {
  const header = req.headers['x-admin-token'] || req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return header.trim();
}

function requireAdmin(req, res, next) {
  const token = extractAdminToken(req);
  if (!isValidAdminToken(token)) {
    return res.status(401).json({ ok: false, error: 'Yönetici oturumu geçersiz veya süresi doldu.' });
  }
  return next();
}

function broadcastLeaderboards() {
  const data = buildAllLeaderboards();
  io.emit('leaderboards:update', data);
}

function broadcastAdminMeta() {
  io.to('admins').emit('admin:meta', getAdminMetaPayload());
}

function getAdminMetaPayload() {
  return {
    settings: {
      sessionTitle: state.settings.sessionTitle,
      competitionLocked: state.settings.competitionLocked,
      joinCode: state.settings.joinCode || '',
      requireJoinCode: isJoinCodeRequired(),
      publicUrl: state.settings.publicUrl || '',
      runtimePublicUrl: runtimePublicUrl || '',
      lanUrls: getLocalLanIPs().map((ip) => `http://${ip}:${PORT}`),
      driveWebhookUrl: state.settings.driveWebhookUrl,
      driveAutoSync: state.settings.driveAutoSync,
      driveFolderUrl: state.settings.driveFolderUrl,
      driveSheetUrl: state.settings.driveSheetUrl,
      lastDriveSyncAt: state.settings.lastDriveSyncAt,
      lastDriveSyncStatus: state.settings.lastDriveSyncStatus,
    },
    archives: state.archives.map((a) => ({
      id: a.id,
      title: a.title,
      archivedAt: a.archivedAt,
      athleteCount: Object.keys(a.athletes || {}).length,
      summary: a.summary,
    })),
    syncLogs: state.syncLogs,
  };
}

// ============================================================================
// PUBLIC ROUTES & API
// ============================================================================
app.get('/favicon.ico', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#071224" stroke="#D4AF37" stroke-width="4"/><circle cx="32" cy="32" r="16" fill="#C8102E"/><circle cx="32" cy="32" r="8" fill="#FACC15"/></svg>');
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'msu-damyo-okculuk',
    brand: 'Y·G APEX — Dr. Yasin Gökşin',
    athletes: Object.keys(state.athletes).length,
    requireJoinCode: isJoinCodeRequired(),
    publicUrl: runtimePublicUrl || state.settings.publicUrl || '',
    lanUrls: getLocalLanIPs().map((ip) => `http://${ip}:${PORT}`),
    uptime: Math.floor(process.uptime()),
  });
});

app.get('/api/config', (req, res) => {
  res.json({
    ok: true,
    disciplines: DISCIPLINES,
    disciplineOrder: DISCIPLINE_ORDER,
    modes: MODES,
    sessionTitle: state.settings.sessionTitle,
    competitionLocked: state.settings.competitionLocked,
    requireJoinCode: isJoinCodeRequired(),
  });
});

app.post('/api/verify-join-code', (req, res) => {
  if (!isJoinCodeRequired()) {
    return res.json({ ok: true, required: false });
  }
  const code = String(req.body?.code || '').trim();
  if (!matchesJoinCode(code)) {
    return res.status(401).json({ ok: false, required: true, error: 'Katılım şifresi hatalı. Lütfen yöneticiden güncel şifreyi veya QR kodu alın.' });
  }
  return res.json({ ok: true, required: true });
});

// Allows local launcher script (or admin) to register live Cloudflare Tunnel HTTPS URL dynamically
app.post('/api/system/public-url', (req, res) => {
  const token = extractAdminToken(req);
  if (!isLoopbackRequest(req) && !isValidAdminToken(token)) {
    return res.status(403).json({ ok: false, error: 'Yetkisiz istek.' });
  }
  const cleaned = normalizePublicUrl(req.body?.url || '');
  if (!cleaned) {
    return res.status(400).json({ ok: false, error: 'Geçerli bir http/https URL girin.' });
  }
  runtimePublicUrl = cleaned;
  console.log(`[NET] Active Public HTTPS URL registered for QR sharing: ${runtimePublicUrl}`);
  broadcastAdminMeta();
  return res.json({ ok: true, publicUrl: runtimePublicUrl });
});

app.get('/api/leaderboards', (req, res) => {
  res.json({
    ok: true,
    ...buildAllLeaderboards(),
  });
});

app.get('/api/athletes/:id', (req, res) => {
  const athlete = state.athletes[req.params.id];
  if (!athlete) {
    return res.status(404).json({ ok: false, error: 'Sporcu kaydı bulunamadı.' });
  }
  return res.json({
    ok: true,
    athlete,
    rankInfo: getAthleteRankInfo(athlete.id),
  });
});

app.get('/api/qr', async (req, res) => {
  try {
    const targetMode = String(req.query.target || 'auto').toLowerCase();
    const includeCode = req.query.includeCode !== 'false';
    const endpoints = resolveShareEndpoints(req, targetMode);
    const explicitUrl = normalizePublicUrl(req.query.url || '');
    const baseUrl = explicitUrl || endpoints.activeBaseUrl;

    let joinUrl = `${baseUrl}/`;
    if (includeCode && isJoinCodeRequired()) {
      joinUrl = `${baseUrl}/?code=${encodeURIComponent(state.settings.joinCode)}`;
    }
    const adminUrl = `${baseUrl}/admin`;

    const dataUrl = await QRCode.toDataURL(joinUrl, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#06101F', light: '#FFFFFF' },
    });

    res.json({
      ok: true,
      url: joinUrl,
      baseUrl,
      adminUrl,
      activeMode: explicitUrl ? 'custom' : endpoints.activeMode,
      onlineUrl: endpoints.onlineUrl,
      lanUrls: endpoints.lanUrls,
      isLocalhostOnly: !explicitUrl && endpoints.isLocalhostOnly,
      requireJoinCode: isJoinCodeRequired(),
      qrDataUrl: dataUrl,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Download Google Apps Script file directly from the app
app.get('/api/drive-script', (req, res) => {
  const scriptPath = path.join(__dirname, 'scripts', 'google-drive-sync.gs');
  if (!fs.existsSync(scriptPath)) {
    return res.status(404).json({ ok: false, error: 'Script dosyası bulunamadı.' });
  }
  const content = fs.readFileSync(scriptPath, 'utf8');
  res.json({ ok: true, filename: 'google-drive-sync.gs', content });
});

// ============================================================================
// ADMIN AUTH & MANAGEMENT API
// ============================================================================
app.post('/api/admin/login', (req, res) => {
  const pin = String(req.body?.pin || '').trim();
  if (!pin || pin !== String(state.settings.adminPin)) {
    return res.status(401).json({ ok: false, error: 'Hatalı yönetici PIN kodu.' });
  }
  const token = createAdminToken();
  res.json({
    ok: true,
    token,
    meta: getAdminMetaPayload(),
  });
});

app.post('/api/admin/logout', requireAdmin, (req, res) => {
  const token = extractAdminToken(req);
  revokedAdminTokens.add(token);
  res.json({ ok: true });
});

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  res.json({
    ok: true,
    leaderboards: buildAllLeaderboards(),
    athletes: state.athletes,
    meta: getAdminMetaPayload(),
  });
});

app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const {
    sessionTitle,
    competitionLocked,
    newPin,
    joinCode,
    requireJoinCode,
    publicUrl,
    driveWebhookUrl,
    driveAutoSync,
  } = req.body || {};

  let pinChanged = false;

  if (typeof sessionTitle === 'string' && sessionTitle.trim().length > 0) {
    state.settings.sessionTitle = sessionTitle.trim().slice(0, 120);
  }
  if (typeof competitionLocked === 'boolean') {
    state.settings.competitionLocked = competitionLocked;
  }
  if (typeof newPin === 'string' && newPin.trim().length >= 4 && newPin.trim().length <= 16) {
    if (newPin.trim() !== String(state.settings.adminPin)) {
      state.settings.adminPin = newPin.trim();
      pinChanged = true;
    }
  }
  if (typeof joinCode === 'string') {
    state.settings.joinCode = normalizeJoinCode(joinCode).slice(0, 24);
  }
  if (typeof requireJoinCode === 'boolean') {
    state.settings.requireJoinCode = requireJoinCode && Boolean(state.settings.joinCode);
  }
  if (typeof publicUrl === 'string') {
    state.settings.publicUrl = publicUrl.trim() ? normalizePublicUrl(publicUrl) : '';
  }
  if (typeof driveWebhookUrl === 'string') {
    state.settings.driveWebhookUrl = driveWebhookUrl.trim();
  }
  if (typeof driveAutoSync === 'boolean') {
    state.settings.driveAutoSync = driveAutoSync;
  }

  saveDatabaseNow();
  broadcastLeaderboards();
  broadcastAdminMeta();
  io.emit('config:update', {
    sessionTitle: state.settings.sessionTitle,
    competitionLocked: state.settings.competitionLocked,
    requireJoinCode: isJoinCodeRequired(),
  });

  const response = { ok: true, meta: getAdminMetaPayload() };
  if (pinChanged) {
    // Issue fresh token so the admin who changed the PIN stays logged in seamlessly
    response.token = createAdminToken();
  }
  res.json(response);
});

app.delete('/api/admin/athletes/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  if (!state.athletes[id]) {
    return res.status(404).json({ ok: false, error: 'Sporcu bulunamadı.' });
  }
  delete state.athletes[id];
  saveDatabaseNow();
  io.emit('athlete:removed', { athleteId: id });
  broadcastLeaderboards();
  scheduleDriveAutoSync('athlete_removed');
  res.json({ ok: true });
});

app.post('/api/admin/archive-and-reset', requireAdmin, async (req, res) => {
  const modeFilter = req.body?.mode || 'all'; // 'all' | 'competition' | 'training'
  const newTitle = typeof req.body?.newTitle === 'string' ? req.body.newTitle.trim() : '';

  const matchingEntries = Object.entries(state.athletes).filter(
    ([, a]) => modeFilter === 'all' || a.mode === modeFilter
  );

  if (matchingEntries.length > 0) {
    const archivedAthletes = Object.fromEntries(matchingEntries);
    const summary = {};
    for (const discId of DISCIPLINE_ORDER) {
      summary[discId] = matchingEntries.filter(([, a]) => a.disciplineId === discId).length;
    }
    state.archives.unshift({
      id: crypto.randomUUID(),
      title: `${state.settings.sessionTitle}${modeFilter !== 'all' ? ` (${modeFilter === 'competition' ? 'Müsabaka' : 'Antrenman'})` : ''}`,
      archivedAt: new Date().toISOString(),
      modeFilter,
      athletes: archivedAthletes,
      summary,
    });
    if (state.archives.length > 40) {
      state.archives = state.archives.slice(0, 40);
    }

    for (const [id] of matchingEntries) {
      delete state.athletes[id];
      io.emit('athlete:removed', { athleteId: id });
    }
  }

  if (newTitle) {
    state.settings.sessionTitle = newTitle.slice(0, 120);
  }
  saveDatabaseNow();
  broadcastLeaderboards();
  broadcastAdminMeta();

  let driveResult = null;
  if (state.settings.driveWebhookUrl && state.settings.driveAutoSync) {
    driveResult = await syncToGoogleDrive('archive_reset');
  }

  res.json({
    ok: true,
    archivedCount: matchingEntries.length,
    driveResult,
    meta: getAdminMetaPayload(),
  });
});

app.get('/api/admin/archives/:id', requireAdmin, (req, res) => {
  const archive = state.archives.find((a) => a.id === req.params.id);
  if (!archive) return res.status(404).json({ ok: false, error: 'Arşiv bulunamadı.' });
  res.json({ ok: true, archive });
});

app.post('/api/admin/drive/sync', requireAdmin, async (req, res) => {
  const result = await syncToGoogleDrive(req.body?.reason || 'manual');
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/drive/restore', requireAdmin, async (req, res) => {
  const result = await restoreFromGoogleDrive();
  res.status(result.ok ? 200 : 400).json(result);
});

// Excel-ready UTF-8 BOM CSV export
app.get('/api/admin/export/csv', requireAdmin, (req, res) => {
  const modeFilter = req.query.mode || 'all';
  const discFilter = req.query.discipline || 'all';
  const snapshot = buildAllLeaderboards();

  const headers = [
    'Oturum',
    'Tarih',
    'Saat',
    'Kayıt Tarihi/Saati',
    'Son Atış Tarihi/Saati',
    'Mod',
    'Kategori',
    'Mesafe',
    'Sıra',
    'Ad Soyad',
    'Rütbe/Sınıf',
    'Toplam Puan',
    '1. Yarı',
    '2. Yarı',
    '10+X',
    'X',
    'Atılan Ok',
    'Tamamlanan Seri',
    'Ok Ortalaması',
    'En İyi Seri',
    'Seri Detayları (Tarih/Saatli)',
  ];

  const escapeCsv = (val) => {
    const str = String(val ?? '');
    if (/[",;\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [headers.map(escapeCsv).join(';')];
  const modes = modeFilter === 'all' ? ['competition', 'training'] : [modeFilter];

  for (const mode of modes) {
    if (!snapshot.boards[mode]) continue;
    for (const discId of DISCIPLINE_ORDER) {
      if (discFilter !== 'all' && discFilter !== discId) continue;
      const disc = DISCIPLINES[discId];
      for (const r of snapshot.boards[mode][discId]) {
        const full = state.athletes[r.id];
        const tsRef = r.updatedAt || r.createdAt;
        const endsStr = (full?.ends || [])
          .map((e) => `S${e.endNumber}(${e.arrows.join('-')}):${e.endTotal} @${formatDateTimeTR(e.recordedAt)}`)
          .join(' | ');
        const row = [
          state.settings.sessionTitle,
          formatDateTR(tsRef),
          formatTimeTR(tsRef),
          formatDateTimeTR(r.createdAt),
          formatDateTimeTR(tsRef),
          mode === 'competition' ? 'Müsabaka' : 'Antrenman',
          disc.name,
          disc.distance,
          r.rank,
          r.name,
          r.rankTitle || '',
          r.totalScore,
          r.firstHalfScore,
          r.secondHalfScore,
          r.tensAndXs,
          r.xs,
          r.arrowsShot,
          r.endsCompleted,
          r.averagePerArrow,
          r.bestEndScore,
          endsStr,
        ];
        lines.push(row.map(escapeCsv).join(';'));
      }
    }
  }

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const stamp = formatDateTimeTR().replace(/\./g, '-').replace(/\s+/g, '_').replace(/:/g, '-');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="MSU_DAMYO_Okculuk_${stamp}.csv"`);
  res.send(csvContent);
});

// Full JSON backup export
app.get('/api/admin/export/json', requireAdmin, (req, res) => {
  const payload = buildCloudSnapshot('json_download');
  const safeDate = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="MSU_DAMYO_Okculuk_Yedek_${safeDate}.json"`);
  res.send(JSON.stringify(payload, null, 2));
});

// JSON backup import
app.post('/api/admin/import/json', requireAdmin, (req, res) => {
  const backup = req.body?.backupState || req.body;
  if (!backup || typeof backup.athletes !== 'object') {
    return res.status(400).json({ ok: false, error: 'Geçersiz yedek JSON formatı.' });
  }
  state.athletes = backup.athletes;
  for (const ath of Object.values(state.athletes)) {
    recomputeAthleteStats(ath);
  }
  if (Array.isArray(backup.archives)) {
    state.archives = backup.archives;
  }
  if (backup.settings?.sessionTitle) {
    state.settings.sessionTitle = backup.settings.sessionTitle;
  }
  saveDatabaseNow();
  broadcastLeaderboards();
  broadcastAdminMeta();
  res.json({ ok: true, count: Object.keys(state.athletes).length });
});

// Serve Admin Page
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// ============================================================================
// REAL-TIME SOCKET.IO EVENTS
// ============================================================================
io.on('connection', (socket) => {
  let boundAthleteId = null;

  // Send immediate live snapshot to any new connection
  socket.emit('leaderboards:update', buildAllLeaderboards());

  socket.on('admin:subscribe', ({ token } = {}, ack) => {
    if (!isValidAdminToken(token)) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Yetkisiz yönetici bağlantısı.' });
      return;
    }
    socket.join('admins');
    socket.emit('leaderboards:update', buildAllLeaderboards());
    socket.emit('admin:meta', getAdminMetaPayload());
    if (typeof ack === 'function') ack({ ok: true });
  });

  // Athlete joins or resumes
  socket.on('athlete:join', (payload = {}, ack) => {
    try {
      const rawName = String(payload.name || '').trim().replace(/\s+/g, ' ');
      const rankTitle = String(payload.rankTitle || '').trim().slice(0, 40);
      const mode = payload.mode === 'training' ? 'training' : 'competition';
      const disciplineId = DISCIPLINES[payload.disciplineId] ? payload.disciplineId : null;
      const requestedId = typeof payload.athleteId === 'string' ? payload.athleteId.trim() : '';
      const providedJoinCode = String(payload.joinCode || '').trim();
      const trainingTargetEnds =
        mode === 'training'
          ? Math.max(0, Math.min(40, Number(payload.trainingTargetEnds) || 0))
          : 0;

      if (!rawName || rawName.length < 2) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: 'Lütfen geçerli bir Ad Soyad girin (en az 2 karakter).' });
        }
        return;
      }
      if (!disciplineId) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: 'Lütfen bir okçuluk kategorisi seçin.' });
        }
        return;
      }

      // Enforce session join code on new joins (allow existing athleteId resume seamlessly)
      const isResumingExistingId = Boolean(
        requestedId &&
          state.athletes[requestedId] &&
          state.athletes[requestedId].mode === mode &&
          state.athletes[requestedId].disciplineId === disciplineId
      );
      if (isJoinCodeRequired() && !isResumingExistingId && !matchesJoinCode(providedJoinCode)) {
        if (typeof ack === 'function') {
          ack({
            ok: false,
            codeRequired: true,
            error: 'Geçerli katılım şifresi gereklidir. Yöneticinin paylaştığı QR kodu okutun veya şifreyi girin.',
          });
        }
        return;
      }

      let athlete = null;

      // 1. Resume by existing athleteId if same mode & discipline
      if (requestedId && state.athletes[requestedId]) {
        const existing = state.athletes[requestedId];
        if (existing.mode === mode && existing.disciplineId === disciplineId) {
          athlete = existing;
          athlete.name = rawName.slice(0, 60);
          if (rankTitle) athlete.rankTitle = rankTitle;
          athlete.updatedAt = new Date().toISOString();
        }
      }

      // 2. Or match same name (case-insensitive TR) in same mode & discipline
      if (!athlete) {
        const normalizedTarget = rawName.toLocaleLowerCase('tr-TR');
        athlete = Object.values(state.athletes).find(
          (a) =>
            a.mode === mode &&
            a.disciplineId === disciplineId &&
            a.name.toLocaleLowerCase('tr-TR') === normalizedTarget
        );
      }

      // 3. Create new athlete record
      if (!athlete) {
        const id = crypto.randomUUID();
        athlete = {
          id,
          name: rawName.slice(0, 60),
          rankTitle,
          mode,
          disciplineId,
          trainingTargetEnds,
          ends: [],
          totalScore: 0,
          firstHalfScore: 0,
          secondHalfScore: 0,
          tensAndXs: 0,
          xs: 0,
          nines: 0,
          misses: 0,
          arrowsShot: 0,
          endsCompleted: 0,
          bestEndScore: 0,
          averagePerArrow: 0,
          averagePerEnd: 0,
          isComplete: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        state.athletes[id] = athlete;
      }

      // Bind socket presence
      if (boundAthleteId && boundAthleteId !== athlete.id) {
        const prevSet = onlineAthletes.get(boundAthleteId);
        if (prevSet) {
          prevSet.delete(socket.id);
          if (prevSet.size === 0) onlineAthletes.delete(boundAthleteId);
        }
      }
      boundAthleteId = athlete.id;
      if (!onlineAthletes.has(athlete.id)) onlineAthletes.set(athlete.id, new Set());
      onlineAthletes.get(athlete.id).add(socket.id);

      scheduleSave();
      broadcastLeaderboards();
      scheduleDriveAutoSync('athlete_joined');

      if (typeof ack === 'function') {
        ack({
          ok: true,
          athlete,
          rankInfo: getAthleteRankInfo(athlete.id),
          discipline: DISCIPLINES[athlete.disciplineId],
        });
      }
    } catch (err) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: 'Katılım sırasında bir hata oluştu.' });
      }
    }
  });

  // Submit a new end (series)
  socket.on('score:submitEnd', (payload = {}, ack) => {
    try {
      const athleteId = payload.athleteId || boundAthleteId;
      const athlete = state.athletes[athleteId];
      if (!athlete) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Sporcu oturumu bulunamadı. Lütfen yeniden katılın.' });
        return;
      }

      if (athlete.mode === 'competition' && state.settings.competitionLocked) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Müsabaka puan girişi yönetici tarafından kilitlendi.' });
        return;
      }

      const disc = DISCIPLINES[athlete.disciplineId];
      const rawArrows = Array.isArray(payload.arrows) ? payload.arrows : [];
      if (rawArrows.length !== disc.arrowsPerEnd) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: `Bu kategori için her seride tam ${disc.arrowsPerEnd} ok girilmelidir.` });
        }
        return;
      }

      const normalized = rawArrows.map(normalizeArrow);
      if (normalized.some((a) => !a || !disc.validValues.includes(a))) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: 'Geçersiz ok puanı tespit edildi.' });
        }
        return;
      }

      // Check end limit for competition or fixed training
      if (athlete.mode === 'competition' && athlete.ends.length >= disc.officialEnds) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: `Resmi müsabaka (${disc.officialEnds} seri) tamamlandı. Önceki serileri düzenleyebilirsiniz.` });
        }
        return;
      }
      if (
        athlete.mode === 'training' &&
        athlete.trainingTargetEnds > 0 &&
        athlete.ends.length >= athlete.trainingTargetEnds
      ) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: `Seçilen antrenman hedefi (${athlete.trainingTargetEnds} seri) tamamlandı.` });
        }
        return;
      }

      const prevRank = getAthleteRankInfo(athlete.id)?.rank || null;

      athlete.ends.push({
        arrows: sortArrowsWA(normalized),
        recordedAt: new Date().toISOString(),
        editedAt: null,
      });
      athlete.updatedAt = new Date().toISOString();
      recomputeAthleteStats(athlete);

      const newRankInfo = getAthleteRankInfo(athlete.id);
      const lastEnd = athlete.ends[athlete.ends.length - 1];
      const isPerfectEnd = lastEnd.endTotal === disc.arrowsPerEnd * 10;

      scheduleSave();
      broadcastLeaderboards();
      io.to('admins').emit('admin:scorePulse', {
        athleteId: athlete.id,
        name: athlete.name,
        mode: athlete.mode,
        disciplineId: athlete.disciplineId,
        disciplineShort: disc.shortName,
        endNumber: lastEnd.endNumber,
        arrows: lastEnd.arrows,
        endTotal: lastEnd.endTotal,
        totalScore: athlete.totalScore,
        isPerfectEnd,
        at: athlete.updatedAt,
      });
      scheduleDriveAutoSync('end_submitted');

      if (typeof ack === 'function') {
        ack({
          ok: true,
          athlete,
          rankInfo: newRankInfo,
          rankImproved: prevRank !== null && newRankInfo.rank !== null && newRankInfo.rank < prevRank,
          lastEnd,
          isPerfectEnd,
        });
      }
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Seri kaydedilirken hata oluştu.' });
    }
  });

  // Update an existing end (typo correction)
  socket.on('score:updateEnd', (payload = {}, ack) => {
    try {
      const athleteId = payload.athleteId || boundAthleteId;
      const endNumber = Number(payload.endNumber);
      const athlete = state.athletes[athleteId];

      if (!athlete) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Sporcu bulunamadı.' });
        return;
      }
      if (athlete.mode === 'competition' && state.settings.competitionLocked && !isValidAdminToken(payload.adminToken)) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Müsabaka kilitli olduğu için düzenleme yapılamaz.' });
        return;
      }

      const idx = endNumber - 1;
      if (idx < 0 || idx >= athlete.ends.length) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Düzenlenecek seri bulunamadı.' });
        return;
      }

      const disc = DISCIPLINES[athlete.disciplineId];
      const rawArrows = Array.isArray(payload.arrows) ? payload.arrows : [];
      if (rawArrows.length !== disc.arrowsPerEnd) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: `Her seride tam ${disc.arrowsPerEnd} ok bulunmalıdır.` });
        }
        return;
      }
      const normalized = rawArrows.map(normalizeArrow);
      if (normalized.some((a) => !a || !disc.validValues.includes(a))) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Geçersiz ok puanı.' });
        return;
      }

      athlete.ends[idx] = {
        ...athlete.ends[idx],
        arrows: sortArrowsWA(normalized),
        editedAt: new Date().toISOString(),
      };
      athlete.updatedAt = new Date().toISOString();
      recomputeAthleteStats(athlete);

      scheduleSave();
      broadcastLeaderboards();
      scheduleDriveAutoSync('end_updated');

      if (typeof ack === 'function') {
        ack({
          ok: true,
          athlete,
          rankInfo: getAthleteRankInfo(athlete.id),
        });
      }
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Seri güncellenirken hata oluştu.' });
    }
  });

  // Delete last end (quick undo)
  socket.on('score:deleteLastEnd', (payload = {}, ack) => {
    try {
      const athleteId = payload.athleteId || boundAthleteId;
      const athlete = state.athletes[athleteId];
      if (!athlete) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Sporcu bulunamadı.' });
        return;
      }
      if (athlete.mode === 'competition' && state.settings.competitionLocked) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Müsabaka kilitli.' });
        return;
      }
      if (athlete.ends.length === 0) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Silinecek seri yok.' });
        return;
      }
      athlete.ends.pop();
      athlete.updatedAt = new Date().toISOString();
      recomputeAthleteStats(athlete);
      scheduleSave();
      broadcastLeaderboards();
      scheduleDriveAutoSync('end_deleted');

      if (typeof ack === 'function') {
        ack({ ok: true, athlete, rankInfo: getAthleteRankInfo(athlete.id) });
      }
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Seri silinemedi.' });
    }
  });

  socket.on('disconnect', () => {
    if (boundAthleteId) {
      const set = onlineAthletes.get(boundAthleteId);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) onlineAthletes.delete(boundAthleteId);
      }
      broadcastLeaderboards();
    }
  });
});

// Boot
loadDatabase();

server.listen(PORT, '0.0.0.0', () => {
  const lanIps = getLocalLanIPs();
  console.log(`====================================================================`);
  console.log(` MSÜ Deniz Astsubay MYO Okçuluk Skor Sistemi — Y·G APEX™`);
  console.log(` Designed by Dr. Yasin Gökşin`);
  console.log(` Yerel Bilgisayar:   http://localhost:${PORT}`);
  if (lanIps.length > 0) {
    console.log(` Wi-Fi / Yerel Ağ:   http://${lanIps[0]}:${PORT}`);
  }
  if (runtimePublicUrl || state.settings.publicUrl) {
    console.log(` Online HTTPS Link:  ${runtimePublicUrl || state.settings.publicUrl}`);
  }
  console.log(` Yönetici Paneli:    http://localhost:${PORT}/admin (PIN: ${state.settings.adminPin})`);
  if (isJoinCodeRequired()) {
    console.log(` Katılım Şifresi:    ${state.settings.joinCode} (Zorunlu)`);
  }
  console.log(`====================================================================`);
});
