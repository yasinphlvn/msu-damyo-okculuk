'use strict';

/* ==========================================================================
   Resmî atış süresi (World Archery Kitap 3, 27.01.2026 sürümü)
   - Hazırlık 10 sn (11.2.3): 2 sinyal, kırmızı ışık, sporcular çizgiye geçer.
   - Atış: 1 sinyal, yeşil ışık. Birlikte atışta ok başına 30 sn (dünya
     sıralaması ve milletlerarası yarışmalar, TOF salon reglamanı: 3 ok 90 sn)
     veya diğer yarışmalarda 40 sn (11.2.1.2). Son 30 sn sarı ışık.
   - Sıralı atış (11.2.3.2): ok başına 20 sn, sarı ışık yok. Ok atılınca sıra
     sinyalsiz geçer; süre dolarsa 1 sinyalle geçer.
   - Grup değişimi 2, puanlama 3, tehlikede durdurma en az 5 sinyal (11.3).
   - Durdurulan atış, atılmamış ok sayısı kadar süreyle sürer (11.2.4).

   Otomatik ilerleme (kuralda süresi yok, bizim kararımız): puanlama 3 dk geri
   sayar, sonra sıradaki seri başlar. Herkesin puanı girilince okları çekip
   dönecek kadar süre kalır; puanı eksik biri varsa hedefte olabileceği için
   seri kendiliğinden başlamaz.

   Bir sayaç, başlangıç anları belli bölümlerin listesidir. Ekranlar listeyi
   kendileri oynatır; bağlantı kopsa da süre doğru akar.
   ========================================================================== */

const crypto = require('crypto');

const PREPARE_MS = 10 * 1000;
const ALTERNATE_ARROW_MS = 20 * 1000;
const WARNING_MS = 30 * 1000;
const FINISHED_SHOWN_MS = 15 * 1000; // sporcu ve saat ekranı sonra puan girişine döner
const COLLECT_MS = 3 * 60 * 1000;
const RETURN_MS = { indoor: 60 * 1000, outdoor: 120 * 1000 }; // son puandan sonra ok çekme ve dönüş
const MATCH_ARROWS = 3;
const SIDES = ['a', 'b'];
const VENUES = { indoor: 'Kapalı Salon', outdoor: 'Açık Hava' };

const other = (side) => (side === 'a' ? 'b' : 'a');

function clockError(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// ---- Tek sayaç -------------------------------------------------------------

function retime(segments, from, at) {
  let startsAt = at;
  for (let i = from; i < segments.length; i += 1) {
    segments[i].startsAt = startsAt;
    startsAt += segments[i].ms || 0;
  }
}

const scoreSegment = (program) => ({ phase: 'score', ms: program.auto ? COLLECT_MS : null, sounds: 3 });

function createClock(program, now) {
  const segments = [];
  if (program.alternate) {
    segments.push({ phase: 'prepare', turn: program.first, ms: PREPARE_MS, sounds: 2 });
    for (let i = 0; i < program.arrows * 2; i += 1) {
      const turn = i % 2 ? other(program.first) : program.first;
      segments.push({ phase: 'shoot', turn, arrow: Math.floor(i / 2) + 1, ms: ALTERNATE_ARROW_MS, sounds: 1 });
    }
  } else {
    for (const group of program.groups || [null]) {
      segments.push({ phase: 'prepare', group, ms: PREPARE_MS, sounds: 2 });
      segments.push({ phase: 'shoot', group, ms: program.arrows * program.perArrowMs, sounds: 1 });
    }
  }
  segments.push(scoreSegment(program));
  retime(segments, 0, now);
  return { id: crypto.randomUUID(), program, segments, halted: null, timer: null };
}

function currentIndex(clock, now) {
  let index = 0;
  while (index + 1 < clock.segments.length && clock.segments[index + 1].startsAt <= now) index += 1;
  return index;
}

const currentSegment = (clock, now) => clock.segments[currentIndex(clock, now)];
const isRunning = (clock, now) => Boolean(clock) && currentSegment(clock, now).phase !== 'score';
const hasWarning = (clock, seg) => seg.phase === 'shoot' && !clock.program.alternate && seg.ms > WARNING_MS;

/** Süren atışı erken bitirir: çizgi boşaldı veya sıradaki ok atıldı. */
function advance(clock, now) {
  const index = currentIndex(clock, now);
  const seg = clock.segments[index];
  if (seg.phase !== 'shoot') throw clockError('Şu an süren bir atış yok.');
  seg.ms = now - seg.startsAt;
  const next = clock.segments[index + 1];
  if (next.phase === 'shoot') next.sounds = 0;
  retime(clock.segments, index + 1, now);
}

function finish(clock, now) {
  const index = currentIndex(clock, now);
  if (clock.segments[index].phase === 'score') return;
  clock.segments = [...clock.segments.slice(0, index + 1), { ...scoreSegment(clock.program), startsAt: now }];
  clock.halted = null;
}

function halt(clock, now) {
  const index = currentIndex(clock, now);
  const seg = clock.segments[index];
  if (!['prepare', 'shoot'].includes(seg.phase)) throw clockError('Durdurulacak bir atış yok.');
  clock.halted = { seg, rest: clock.segments.slice(index + 1) };
  clock.segments = [
    ...clock.segments.slice(0, index + 1),
    { phase: 'halt', group: seg.group, turn: seg.turn, ms: null, sounds: 5, startsAt: now },
  ];
}

function resume(clock, arrowsLeft, now) {
  if (!clock.halted) throw clockError('Durdurulmuş bir atış yok.');
  const { seg, rest } = clock.halted;
  const again = [{ phase: 'prepare', group: seg.group, turn: seg.turn, ms: PREPARE_MS, sounds: 2 }];
  if (seg.phase === 'shoot') {
    const { alternate, arrows, perArrowMs } = clock.program;
    const left = Math.min(arrows, Math.max(1, Math.round(Number(arrowsLeft)) || arrows));
    again.push({ ...seg, sounds: 1, ms: alternate ? ALTERNATE_ARROW_MS : left * perArrowMs });
  }
  clock.segments = [...again, ...rest];
  clock.halted = null;
  retime(clock.segments, 0, now);
}

function clockView(clock) {
  if (!clock) return null;
  const { id, program, segments } = clock;
  return { id, ...program, segments };
}

/** Sıradaki sporcu: ilk sette başlayan bellidir, sonra puanı düşük olan başlar (11.1.4.1). */
function firstShooter(match, starter) {
  const { score } = match.status;
  if (!match.sets.length || score.a === score.b) return starter;
  return score.a < score.b ? 'a' : 'b';
}

// ---- Bütün sayaçlar --------------------------------------------------------

/**
 * @param {object} deps
 * @param {Record<string, object>} deps.disciplines
 * @param {() => number} deps.getPerArrowSec 30 veya 40
 * @param {(bracketId: string, matchId: string) => object|null} deps.getMatch eleme maçı: { bracket, match }
 * @param {(athleteId: string) => object|null} deps.getLiveMatch sporcunun süren eleme maçı: { bracket, match }
 * @param {(athleteId: string) => object|null} deps.getDuel sporcunun süren düellosu: { id, side, match, setSystem, disciplineId }
 * @param {(program: object) => Array<{ id: string, name: string, mark: string, done?: boolean, shootOff?: boolean, outdoor?: boolean }>} deps.getScorers
 *   ortak sayaçta puanı beklenenler; mark puan girilince değişir
 * @param {() => void} deps.onRangeChanged
 * @param {(athleteIds: string[]) => void} deps.onAthletesChanged
 * @param {() => void} deps.onTick süre içinde aşama değişti (saat uygulaması için)
 */
function createShotClock(deps) {
  let range = null; // yöneticinin yürüttüğü ortak sayaç
  let collecting = null; // otomatik ilerlemede ok toplama: { hold: null|'scores'|'judge', missing: string[], allIn }
  const starters = new Map(); // "tablo/maç" -> ilk sete başlayan taraf
  const duels = new Map(); // duelId -> { alternate, ready, done, clock, step, players }
  const training = new Map(); // athleteId -> clock

  /** Aşama sınırlarında saat uygulamasına haber verir. */
  function schedule(clock, onEnd) {
    clearTimeout(clock.timer);
    const now = Date.now();
    const marks = clock.segments.flatMap((seg) => [
      seg.startsAt,
      ...(hasWarning(clock, seg) ? [seg.startsAt + seg.ms - WARNING_MS] : []),
      ...(seg.phase === 'score' ? [seg.startsAt + FINISHED_SHOWN_MS] : []),
      ...(seg.phase === 'score' && seg.ms ? [seg.startsAt + seg.ms] : []),
    ]);
    const next = marks.filter((at) => at > now).sort((x, y) => x - y)[0];
    if (!next) {
      if (currentSegment(clock, now).phase === 'score') onEnd?.();
      return;
    }
    clock.timer = setTimeout(() => {
      schedule(clock, onEnd);
      if (clock === range && stepRange()) deps.onRangeChanged();
      deps.onTick();
    }, next - now);
    clock.timer.unref();
  }

  const stop = (clock) => clock && clearTimeout(clock.timer);

  function control(clock, action, data) {
    const now = Date.now();
    if (!clock) throw clockError('Çalışan bir süre yok.');
    if (action === 'advance') advance(clock, now);
    else if (action === 'finish') finish(clock, now);
    else if (action === 'halt') halt(clock, now);
    else if (action === 'resume') resume(clock, data.arrowsLeft, now);
    else throw clockError('Geçersiz süre işlemi.');
  }

  // ---- Ortak sayaç (yönetici) ----------------------------------------------
  function rangeProgram(data) {
    const perArrowMs = deps.getPerArrowSec() * 1000;
    const end = Math.min(99, Math.max(1, Math.round(Number(data.end)) || 1));
    if (data.kind === 'qualification') {
      const venue = data.venue === 'outdoor' ? 'outdoor' : 'indoor';
      const pair = end % 2 ? ['AB', 'CD'] : ['CD', 'AB'];
      return {
        kind: 'qualification',
        venue,
        end,
        title: `Sıralama Atışı, ${VENUES[venue]}`,
        round: `Seri ${end}`,
        arrows: venue === 'outdoor' ? 6 : 3,
        perArrowMs,
        groups: data.twoGroups ? pair : null,
        alternate: false,
      };
    }
    if (data.kind === 'match') {
      const shootOff = data.shootOff === true;
      return {
        kind: 'match',
        venue: deps.getScorers({ kind: 'match' }).some((s) => s.outdoor) ? 'outdoor' : 'indoor',
        end,
        title: 'Eleme Maçları',
        round: shootOff ? 'Tek Ok' : `Set ${end}`,
        arrows: shootOff ? 1 : MATCH_ARROWS,
        perArrowMs,
        groups: null,
        alternate: false,
      };
    }
    if (data.kind === 'alternate') {
      const found = deps.getMatch(String(data.bracketId || ''), String(data.matchId || ''));
      const phase = found?.match.status.phase;
      if (!found || found.match.winner || !['set', 'shootoff'].includes(phase)) throw clockError('Süre için süren bir eleme maçı seçin.');
      const { bracket, match } = found;
      const key = `${bracket.id}/${match.id}`;
      const seeded = match.a.seed < match.b.seed ? 'a' : 'b';
      if (!match.sets.length && SIDES.includes(data.first)) starters.set(key, data.first);
      const first = SIDES.includes(data.first) ? data.first : firstShooter(match, starters.get(key) || seeded);
      return {
        kind: 'alternate',
        venue: String(bracket.disciplineId).endsWith('_outdoor') ? 'outdoor' : 'indoor',
        end: match.status.setIndex + 1,
        bracketId: bracket.id,
        matchId: match.id,
        title: 'Eleme Maçı, Sıralı Atış',
        ...matchFields(match, bracket.setSystem, first),
      };
    }
    throw clockError('Geçersiz atış türü.');
  }

  function matchFields(match, setSystem, first) {
    const shootOff = match.status.phase === 'shootoff';
    return {
      round: shootOff ? 'Tek Ok' : `${match.status.setIndex + 1}. ${setSystem ? 'Set' : 'Seri'}`,
      arrows: shootOff ? 1 : MATCH_ARROWS,
      perArrowMs: ALTERNATE_ARROW_MS,
      groups: null,
      alternate: true,
      first,
      names: { a: match.a.name, b: match.b.name },
      score: match.status.score,
    };
  }

  function startRange(data, skipped = new Map()) {
    const program = rangeProgram(data);
    // Tek ok kararını hakem verir, sonrası kendiliğinden ilerlemez
    program.auto = data.auto === true && data.shootOff !== true && !(program.kind === 'alternate' && program.arrows === 1);
    const clock = createClock(program, Date.now());
    stop(range);
    range = Object.assign(clock, { data, skipped, before: new Map(deps.getScorers(program).filter((s) => !s.done).map((s) => [s.id, s.mark])) });
    collecting = null;
  }

  // ---- Otomatik ilerleme ---------------------------------------------------
  /** Bu seride puanı beklenip henüz girilmeyenler; hakemin beklemeden geçtiği kişi puan girene kadar sayılmaz. */
  const missingScorers = () =>
    deps.getScorers(range.program).filter((s) => range.before.get(s.id) === s.mark && range.skipped.get(s.id) !== s.mark);

  function hasNext() {
    const { kind, venue, end } = range.program;
    if (kind === 'qualification') {
      const discipline = Object.entries(deps.disciplines).find(([id]) => id.endsWith(`_${venue}`))?.[1];
      return end < (discipline?.officialEnds || 99);
    }
    // Yeni turun maçlarını hakem başlatır
    const scorers = deps.getScorers(range.program).filter((s) => range.before.has(s.id));
    return scorers.length > 0 && !scorers.some((s) => s.shootOff);
  }

  function setCollectEnd(at) {
    const seg = range.segments.at(-1);
    seg.ms = at === null ? null : at - seg.startsAt;
    schedule(range);
  }

  const skipMissing = () => missingScorers().forEach((s) => range.skipped.set(s.id, s.mark));

  function startNext() {
    skipMissing();
    startRange({ ...range.data, first: undefined, end: range.program.end + 1 }, range.skipped);
    schedule(range);
  }

  /** Ok toplamayı güncel puanlara göre yürütür; ekranlara gönderilecek bir değişiklik varsa true döner. */
  function stepRange() {
    const now = Date.now();
    if (!range?.program.auto || currentSegment(range, now).phase !== 'score') return false;
    const seg = range.segments.at(-1);
    if (!hasNext()) {
      range.program.auto = false;
      collecting = null;
      setCollectEnd(null);
      return true;
    }
    const before = JSON.stringify([collecting, seg.ms]);
    collecting = collecting || { hold: null, missing: [], allIn: false };
    const missing = missingScorers();
    collecting.missing = missing.map((s) => s.name);
    const allIn = missing.length === 0 && range.before.size > 0;
    if (!allIn) collecting.allIn = false;
    else if (!collecting.allIn && collecting.hold !== 'judge') {
      Object.assign(collecting, { allIn: true, hold: null });
      setCollectEnd(now + RETURN_MS[range.program.venue]);
    }
    if (seg.ms !== null && now >= seg.startsAt + seg.ms) {
      if (!missing.length) {
        startNext();
        return true;
      }
      collecting.hold = 'scores';
      setCollectEnd(null);
    }
    return JSON.stringify([collecting, seg.ms]) !== before;
  }

  /** Bir puan girildi veya düzeltildi. */
  function scoresChanged() {
    if (!stepRange()) return;
    deps.onRangeChanged();
    deps.onTick();
  }

  function collectAction(action) {
    if (!collecting) throw clockError('Şu an ok toplama süresi yok.');
    const seg = range.segments.at(-1);
    if (action === 'next') startNext();
    else if (action === 'more') {
      if (collecting.hold === 'scores') skipMissing();
      const now = Date.now();
      setCollectEnd(Math.max(now, seg.ms === null ? now : seg.startsAt + seg.ms) + 60 * 1000);
      collecting.hold = null;
    } else {
      collecting.hold = 'judge';
      setCollectEnd(null);
    }
  }

  function admin(action, data) {
    if (action === 'start') {
      if (isRunning(range, Date.now())) throw clockError('Önce süren atışı bitirin.');
      startRange(data);
    } else if (action === 'clear') {
      stop(range);
      range = null;
      collecting = null;
    } else if (['next', 'more', 'wait'].includes(action)) {
      collectAction(action);
    } else {
      control(range, action, data);
    }
    if (range) schedule(range);
    stepRange();
    deps.onRangeChanged();
    deps.onTick();
  }

  // ---- Düello --------------------------------------------------------------
  const stepOf = (match) => `${match.status.phase}/${match.status.setIndex}`;

  function duelEntry(duel) {
    if (!duels.has(duel.id)) {
      duels.set(duel.id, {
        alternate: false,
        ready: new Set(),
        done: new Set(),
        clock: null,
        step: stepOf(duel.match),
        players: SIDES.map((s) => duel.match[s].athleteId),
      });
    }
    return duels.get(duel.id);
  }

  function duelProgram(duel, entry) {
    // Hakemsiz maçta ilk seti daveti gönderen (a) başlatır
    const fields = matchFields(duel.match, duel.setSystem, firstShooter(duel.match, 'a'));
    const base = { kind: 'duel', duelId: duel.id, title: 'Düello', ...fields };
    return entry.alternate ? base : { ...base, alternate: false, first: null, perArrowMs: deps.getPerArrowSec() * 1000 };
  }

  function duel(me, action, data) {
    const live = deps.getDuel(me.id);
    if (!live) throw clockError('Süren bir düellon yok.');
    const entry = duelEntry(live);
    const running = isRunning(entry.clock, Date.now());
    if (action === 'ready' || action === 'order') {
      if (running) throw clockError('Süre zaten çalışıyor.');
      if (action === 'order') {
        entry.alternate = data.alternate === true;
        entry.ready.clear(); // yeni düzeni iki taraf da onaylasın
      } else if (data.ready === false) entry.ready.delete(live.side);
      else entry.ready.add(live.side);
      if (entry.ready.size === 2) {
        entry.ready.clear();
        entry.done.clear();
        stop(entry.clock);
        entry.clock = createClock(duelProgram(live, entry), Date.now());
      }
    } else if (action === 'cancel') {
      stop(entry.clock);
      entry.clock = null;
      entry.ready.clear();
    } else if (action === 'shot') {
      shotInDuel(live, entry);
    } else if (action === 'halt' || action === 'resume') {
      control(entry.clock, action, data);
    } else {
      throw clockError('Geçersiz süre işlemi.');
    }
    if (entry.clock) schedule(entry.clock);
    deps.onAthletesChanged(entry.players);
    deps.onTick();
  }

  /** Sıralı atışta sırayı geçirir; birlikte atışta iki taraf da bitirince süre biter. */
  function shotInDuel(live, entry) {
    const now = Date.now();
    const seg = entry.clock && currentSegment(entry.clock, now);
    if (seg?.phase !== 'shoot') throw clockError('Şu an süren bir atış yok.');
    if (entry.alternate) {
      if (seg.turn !== live.side) throw clockError('Sıra rakibinde.');
      advance(entry.clock, now);
      return;
    }
    entry.done.add(live.side);
    if (entry.done.size === 2) advance(entry.clock, now);
  }

  /** Set bitince veya düello kapanınca eski süre kalkar. */
  function duelChanged(athleteIds) {
    for (const [id, entry] of duels) {
      if (!entry.players.some((p) => athleteIds.includes(p))) continue;
      const live = deps.getDuel(entry.players[0]);
      const ended = live?.id !== id;
      if (!ended && stepOf(live.match) === entry.step) continue;
      stop(entry.clock);
      if (ended) duels.delete(id);
      else Object.assign(entry, { clock: null, step: stepOf(live.match), ready: new Set(), done: new Set() });
      deps.onAthletesChanged(entry.players);
      deps.onTick();
    }
  }

  function duelView(athleteId) {
    const live = deps.getDuel(athleteId);
    if (!live) return null;
    const entry = duelEntry(live);
    return {
      duelId: live.id,
      side: live.side,
      alternate: entry.alternate,
      seconds: { together: deps.getPerArrowSec(), alternate: ALTERNATE_ARROW_MS / 1000 },
      ready: { me: entry.ready.has(live.side), opponent: entry.ready.has(other(live.side)) },
      done: { me: entry.done.has(live.side), opponent: entry.done.has(other(live.side)) },
      clock: clockView(entry.clock),
    };
  }

  // ---- Antrenman (isteğe bağlı, kişisel) -----------------------------------
  function train(me, action, data) {
    if (me.mode !== 'training') throw clockError('Kişisel süre yalnızca antrenmanda kullanılır.');
    const mine = training.get(me.id);
    if (action === 'start') {
      if (isRunning(mine, Date.now())) throw clockError('Süre zaten çalışıyor.');
      stop(mine);
      training.set(me.id, createClock(
        {
          kind: 'training',
          title: 'Antrenman',
          round: `Seri ${me.ends.length + 1}`,
          arrows: deps.disciplines[me.disciplineId].arrowsPerEnd,
          perArrowMs: deps.getPerArrowSec() * 1000,
          groups: null,
          alternate: false,
        },
        Date.now()
      ));
    } else if (action === 'cancel') {
      stop(mine);
      training.delete(me.id);
    } else {
      control(mine, action === 'shot' ? 'advance' : action, data);
    }
    const clock = training.get(me.id);
    if (clock) schedule(clock, () => training.get(me.id) === clock && training.delete(me.id));
    deps.onAthletesChanged([me.id]);
    deps.onTick();
  }

  // ---- Sporcunun gözünden --------------------------------------------------
  /** Ortak sayaç bu sporcuyu ilgilendiriyorsa tarafıyla döner. */
  function rangeRole(athlete) {
    if (!range) return null;
    const { program } = range;
    if (program.kind === 'qualification') {
      const fits = athlete.mode === 'competition' && athlete.disciplineId.endsWith(`_${program.venue}`);
      return fits ? { side: null } : null;
    }
    if (program.kind === 'alternate') {
      const found = deps.getMatch(program.bracketId, program.matchId);
      const side = found && SIDES.find((s) => found.match[s]?.athleteId === athlete.id);
      return side ? { side } : null;
    }
    return deps.getLiveMatch(athlete.id) ? { side: null } : null;
  }

  function viewFor(athlete) {
    const role = rangeRole(athlete);
    const own = training.get(athlete.id);
    const main = role ? { ...clockView(range), side: role.side } : own ? { ...clockView(own), side: null } : null;
    return { main, duel: duelView(athlete.id) };
  }

  // Saat ekranına sığsın diye en çok 16 karakter
  const LABELS = { prepare: 'Hatta geç', shoot: 'Atış serbest', warning: 'Son 30 sn', wait: 'Sıra rakipte', stop: 'Atış bitti' };

  /** Saat uygulamasının sözleşmesi: sporcunun o anki süresi ya da null. */
  function clockFor(athlete) {
    const now = Date.now();
    const live = deps.getDuel(athlete.id);
    const role = rangeRole(athlete);
    const candidates = [
      live && { clock: duels.get(live.id)?.clock, side: live.side },
      role && { clock: range, side: role.side },
      { clock: training.get(athlete.id), side: null },
    ];
    for (const item of candidates) {
      if (!item?.clock) continue;
      const seg = currentSegment(item.clock, now);
      if (seg.phase === 'score' && now - seg.startsAt >= FINISHED_SHOWN_MS) continue;
      const halted = seg.phase === 'halt';
      const running = seg.ms !== null && seg.phase !== 'score';
      const remainingMs = running ? Math.max(0, seg.startsAt + seg.ms - now) : 0;
      let phase = running ? seg.phase : 'stop';
      if (item.side && item.clock.program.alternate && seg.phase === 'shoot' && seg.turn !== item.side) phase = 'wait';
      else if (hasWarning(item.clock, seg) && remainingMs <= WARNING_MS) phase = 'warning';
      const label = halted ? 'Atışı durdur' : seg.group && running ? `${seg.group}: ${LABELS[phase]}` : LABELS[phase];
      return { id: item.clock.id, phase, label, remainingMs, totalMs: seg.ms || 0, running, halted };
    }
    return null;
  }

  /** Saatte ATTIM'a basıldı: sıralı atışta sıra sporcudaysa rakibe geçer. */
  function clockShot(athlete) {
    const now = Date.now();
    const live = deps.getDuel(athlete.id);
    const entry = live && duels.get(live.id);
    if (entry?.alternate && entry.clock) {
      const seg = currentSegment(entry.clock, now);
      if (seg.phase !== 'shoot' || seg.turn !== live.side) return false;
      duel(athlete, 'shot', {});
      return true;
    }
    const role = rangeRole(athlete);
    const seg = role?.side && currentSegment(range, now);
    if (!seg || seg.phase !== 'shoot' || seg.turn !== role.side) return false;
    admin('advance', {});
    return true;
  }

  /** Projeksiyon: ortak sayaç ve çalışan düellolar. */
  function publicView() {
    const now = Date.now();
    return {
      range: range && { ...clockView(range), collecting },
      duels: [...duels.values()].filter((d) => isRunning(d.clock, now)).map((d) => clockView(d.clock)),
      perArrowSec: deps.getPerArrowSec(),
    };
  }

  return { admin, scoresChanged, duel, duelChanged, train, viewFor, clockFor, clockShot, publicView };
}

module.exports = { createShotClock };
