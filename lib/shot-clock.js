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

   Otomatik ilerleme (kuralda süresi yok, bizim kararımız): atıştan sonra ok
   toplama süresi (1,5 dk, ayarlanabilir) sayar, sonra sıradaki seri başlar.
   Puanı eksik biri varsa hedefte olabileceği için seri kendiliğinden
   başlamaz; son puandan sonra çizgiye dönecek kadar süre her zaman kalır.
   Sıralamada ilk yarıdan sonra isteğe bağlı 10 dk ara verilir.

   Bir sayaç, başlangıç anları belli bölümlerin listesidir. Ekranlar listeyi
   kendileri oynatır; bağlantı kopsa da süre doğru akar.
   ========================================================================== */

const crypto = require('crypto');

const PREPARE_MS = 10 * 1000;
const ALTERNATE_ARROW_MS = 20 * 1000;
const WARNING_MS = 30 * 1000;
const FINISHED_SHOWN_MS = 15 * 1000; // sporcu ve saat ekranı sonra puan girişine döner
const COLLECT_SEC = { min: 30, max: 30 * 60, standard: 90 };
const BREAK_MS = 10 * 60 * 1000;
const RETURN_MS = { indoor: 30 * 1000, outdoor: 60 * 1000 }; // son puandan sonra çizgiye dönüş için en az
const MATCH_ARROWS = 3;
const SIDES = ['a', 'b'];
const VENUES = { indoor: 'Kapalı Salon', outdoor: 'Açık Hava' };

const other = (side) => (side === 'a' ? 'b' : 'a');

/** Ok toplama süresi yarım dakikalık adımlarla seçilir. */
function collectSeconds(value, fallback = COLLECT_SEC.standard) {
  const sec = Math.round(Number(value) / 30) * 30;
  return sec ? Math.min(COLLECT_SEC.max, Math.max(COLLECT_SEC.min, sec)) : fallback;
}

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

/** Seri başlarken puanı beklenenlerin durumu */
const marksOf = (flow) => new Map((flow?.scorers() || []).filter((s) => !s.done).map((s) => [s.id, s.mark]));

const scoreSegment = (flow) => ({ phase: 'score', ms: flow ? flow.collectSec() * 1000 : null, sounds: 3 });

/**
 * @param {object|null} flow otomatik ilerleyen sayaçta sıradaki seriyi kuran taraf:
 *   { collectSec, scorers, hasNext, next, notify, breakAfter, wantsBreak }
 */
function createClock(program, now, flow = null) {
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
  segments.push(scoreSegment(flow));
  retime(segments, 0, now);
  return { id: crypto.randomUUID(), program, segments, halted: null, timer: null, flow, collecting: null, skipped: new Map(), before: marksOf(flow) };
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
  clock.segments = [...clock.segments.slice(0, index + 1), { ...scoreSegment(clock.flow), startsAt: now }];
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
  Object.assign(clock.segments.at(-1), scoreSegment(clock.flow));
  retime(clock.segments, 0, now);
}

function clockView(clock) {
  if (!clock) return null;
  const { id, program, segments, collecting } = clock;
  return { id, ...program, segments, collecting };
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
 * @param {() => number} deps.getCollectSec ok toplama süresi
 * @param {() => boolean} deps.getBreak ilk yarıdan sonra 10 dk ara verilsin mi
 * @param {(program: object) => Array<{ id: string, name: string, mark: string, done?: boolean, shootOff?: boolean, outdoor?: boolean }>} deps.getScorers
 *   ortak sayaçta puanı beklenenler; mark puan girilince değişir
 * @param {() => void} deps.onRangeChanged
 * @param {(athleteIds: string[]) => void} deps.onAthletesChanged
 * @param {() => void} deps.onTick süre içinde aşama değişti (saat uygulaması için)
 */
function createShotClock(deps) {
  let range = null; // yöneticinin yürüttüğü ortak sayaç
  const starters = new Map(); // "tablo/maç" -> ilk sete başlayan taraf
  const duels = new Map(); // duelId -> { alternate, ready, done, clock, step, players }
  const training = new Map(); // athleteId -> clock
  const trainingCollect = new Map(); // athleteId -> saniye
  const practiceSince = new Map(); // venue -> ortak antrenmanın 1. serisinin başladığı an

  /** Aşama sınırlarında saat uygulamasına haber verir. */
  function schedule(clock) {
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
      if (currentSegment(clock, now).phase === 'score' && !clock.collecting) clock.onEnd?.();
      return;
    }
    clock.timer = setTimeout(() => {
      schedule(clock);
      if (step(clock)) clock.flow.notify();
      deps.onTick();
    }, next - now);
    clock.timer.unref();
  }

  const stop = (clock) => clock && clearTimeout(clock.timer);

  // ---- Otomatik ilerleme ---------------------------------------------------
  /** Bu seride puanı beklenip henüz girilmeyenler; beklemeden geçilen kişi puan girene kadar sayılmaz. */
  const missingScorers = ({ flow, before, skipped }) =>
    flow.scorers().filter((s) => before.get(s.id) === s.mark && skipped.get(s.id) !== s.mark);

  const skipMissing = (clock) => missingScorers(clock).forEach((s) => clock.skipped.set(s.id, s.mark));

  const collectEnd = ({ segments }) => segments.at(-1).startsAt + segments.at(-1).ms;

  function setCollectEnd(clock, at) {
    const seg = clock.segments.at(-1);
    seg.ms = at === null ? null : at - seg.startsAt;
    schedule(clock);
  }

  function startNext(clock) {
    skipMissing(clock);
    stop(clock);
    clock.flow.next(clock.skipped);
  }

  function startBreak(clock) {
    const now = Date.now();
    Object.assign(clock.segments.at(-1), { startsAt: now, sounds: 0 });
    Object.assign(clock.collecting, { onBreak: true, canBreak: false, hold: null });
    setCollectEnd(clock, now + BREAK_MS);
  }

  /** Ok toplamayı güncel puanlara göre yürütür; ekranlara gönderilecek bir değişiklik varsa true döner. */
  function step(clock) {
    const now = Date.now();
    if (!clock?.flow || currentSegment(clock, now).phase !== 'score') return false;
    if (!clock.flow.hasNext()) {
      const { flow } = clock;
      Object.assign(clock, { flow: null, collecting: null });
      setCollectEnd(clock, null);
      flow.notify();
      return false;
    }
    const seg = clock.segments.at(-1);
    const seen = JSON.stringify([clock.collecting, seg.ms]);
    clock.collecting = clock.collecting || { hold: null, missing: [], allIn: false, onBreak: false, canBreak: Boolean(clock.flow.breakAfter) };
    const { collecting } = clock;
    const missing = missingScorers(clock);
    collecting.missing = missing.map((s) => s.name);
    if (missing.length || !clock.before.size) collecting.allIn = false;
    else if (!collecting.allIn && collecting.hold !== 'judge') {
      const back = now + RETURN_MS[clock.program.venue || 'indoor'];
      Object.assign(collecting, { allIn: true, hold: null });
      setCollectEnd(clock, seg.ms === null ? back : Math.max(back, collectEnd(clock)));
    }
    if (seg.ms !== null && now >= collectEnd(clock)) {
      if (collecting.canBreak && clock.flow.wantsBreak()) startBreak(clock);
      else if (!missing.length) {
        const { flow } = clock;
        startNext(clock);
        flow.notify();
        return false;
      } else {
        collecting.hold = 'scores';
        setCollectEnd(clock, null);
      }
    }
    return JSON.stringify([collecting, seg.ms]) !== seen;
  }

  /** Bir puan girildi veya düzeltildi. */
  function scoresChanged() {
    let changed = false;
    for (const clock of [range, ...training.values()]) {
      if (!step(clock)) continue;
      clock.flow.notify();
      changed = true;
    }
    if (changed) deps.onTick();
  }

  /** Ok toplama süresi değişti: süren geri sayım da yeni süreye uyar. */
  function applyCollect(clock) {
    if (!clock?.flow) return;
    const now = Date.now();
    const seg = clock.segments.at(-1);
    if (seg.phase !== 'score') return; // durdurulmuş atış: süre devam edince
    const { collecting } = clock;
    if (collecting && (collecting.hold || collecting.onBreak)) return;
    const end = seg.startsAt + clock.flow.collectSec() * 1000;
    setCollectEnd(clock, collecting ? Math.max(end, now + (collecting.allIn ? RETURN_MS[clock.program.venue || 'indoor'] : 5000)) : end);
  }

  const COLLECT_ACTIONS = ['next', 'more', 'wait', 'break'];

  function collectAction(clock, action) {
    if (!clock?.collecting) throw clockError('Şu an ok toplama süresi yok.');
    const { collecting } = clock;
    if (action === 'next') startNext(clock);
    else if (action === 'break') {
      if (!collecting.canBreak) throw clockError('Ara yalnızca ilk yarı bitince verilir.');
      startBreak(clock);
    } else if (action === 'more') {
      const now = Date.now();
      if (collecting.hold === 'scores') skipMissing(clock);
      setCollectEnd(clock, Math.max(now, clock.segments.at(-1).ms === null ? now : collectEnd(clock)) + 60 * 1000);
      collecting.hold = null;
    } else {
      collecting.hold = 'judge';
      setCollectEnd(clock, null);
    }
  }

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
    if (data.kind === 'qualification' || data.kind === 'practice') {
      const venue = data.venue === 'outdoor' ? 'outdoor' : 'indoor';
      const pair = end % 2 ? ['AB', 'CD'] : ['CD', 'AB'];
      return {
        kind: data.kind,
        venue,
        end,
        title: data.kind === 'practice' ? `Ortak Antrenman, ${VENUES[venue]}` : `Sıralama Atışı, ${VENUES[venue]}`,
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
    const auto = data.auto === true && data.shootOff !== true && !(program.kind === 'alternate' && program.arrows === 1);
    const clock = createClock(program, Date.now(), auto ? rangeFlow(program, data) : null);
    clock.skipped = skipped;
    stop(range);
    range = clock;
    schedule(range);
  }

  function rangeFlow(program, data) {
    const { kind, venue, end } = program;
    const discipline = Object.entries(deps.disciplines).find(([id]) => id.endsWith(`_${venue}`))?.[1];
    const ids = new Set(deps.getScorers(program).map((s) => s.id));
    return {
      collectSec: deps.getCollectSec,
      scorers: () => deps.getScorers(program),
      hasNext() {
        if (kind === 'practice') {
          const list = deps.getScorers(program);
          return end < 99 && !(list.length && list.every((s) => s.done));
        }
        if (kind === 'qualification') return end < (discipline?.officialEnds || 99);
        // Yeni turun maçlarını hakem başlatır
        const scorers = deps.getScorers(program).filter((s) => ids.has(s.id));
        return scorers.length > 0 && !scorers.some((s) => s.shootOff);
      },
      next: (skipped) => startRange({ ...data, first: undefined, end: end + 1 }, skipped),
      notify: deps.onRangeChanged,
      breakAfter: ['qualification', 'practice'].includes(kind) && end === discipline?.halfEnds,
      wantsBreak: deps.getBreak,
    };
  }

  function admin(action, data) {
    if (action === 'start') {
      if (isRunning(range, Date.now())) throw clockError('Önce süren atışı bitirin.');
      const { kind, venue, end } = rangeProgram(data);
      if (kind === 'practice' && end === 1) practiceSince.set(venue, Date.now());
      startRange(data);
    } else if (action === 'clear') {
      stop(range);
      range = null;
    } else if (COLLECT_ACTIONS.includes(action)) {
      collectAction(range, action);
    } else {
      control(range, action, data);
    }
    if (range) schedule(range);
    step(range);
    deps.onRangeChanged();
    deps.onTick();
  }

  // ---- Düello --------------------------------------------------------------
  const stepOf = (match) => `${match.status.phase}/${match.status.setIndex}`;

  function duelEntry(duel) {
    if (!duels.has(duel.id)) {
      duels.set(duel.id, {
        alternate: false,
        collectSec: null, // seçilmezse salonun süresi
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
    const venue = String(duel.disciplineId).endsWith('_outdoor') ? 'outdoor' : 'indoor';
    const base = { kind: 'duel', duelId: duel.id, venue, end: duel.match.status.setIndex + 1, title: 'Düello', ...fields };
    return entry.alternate ? base : { ...base, alternate: false, first: null, perArrowMs: deps.getPerArrowSec() * 1000 };
  }

  const duelCollectSec = (entry) => entry.collectSec || deps.getCollectSec();

  function startDuel(live, entry) {
    entry.ready.clear();
    entry.done.clear();
    stop(entry.clock);
    const current = () => {
      const now = deps.getDuel(entry.players[0]);
      return now?.id === live.id ? now : null;
    };
    entry.clock = createClock(duelProgram(live, entry), Date.now(), {
      collectSec: () => duelCollectSec(entry),
      scorers: () => (current() ? [{ id: live.id, name: 'Set puanları', mark: stepOf(current().match) }] : []),
      hasNext: () => Boolean(current()),
      next: () => startDuel(current(), entry),
      notify: () => deps.onAthletesChanged(entry.players),
      wantsBreak: () => false,
    });
    schedule(entry.clock);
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
      if (entry.ready.size === 2) startDuel(live, entry);
    } else if (action === 'collect') {
      entry.collectSec = collectSeconds(data.seconds);
      applyCollect(entry.clock);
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
    step(entry.clock);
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

  /** Set bitince ok toplama sıradaki sete bağlanır; düello kapanınca süre kalkar. */
  function duelChanged(athleteIds) {
    for (const [id, entry] of duels) {
      if (!entry.players.some((p) => athleteIds.includes(p))) continue;
      const live = deps.getDuel(entry.players[0]);
      const ended = live?.id !== id;
      if (!ended && stepOf(live.match) === entry.step) continue;
      if (ended) {
        stop(entry.clock);
        duels.delete(id);
      } else {
        Object.assign(entry, { step: stepOf(live.match), ready: new Set(), done: new Set() });
        if (entry.clock) {
          finish(entry.clock, Date.now()); // puanlar girildiyse atış bitmiştir
          schedule(entry.clock);
          step(entry.clock);
        }
      }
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
      collectSec: duelCollectSec(entry),
      done: { me: entry.done.has(live.side), opponent: entry.done.has(other(live.side)) },
      clock: clockView(entry.clock),
    };
  }

  // ---- Antrenman (isteğe bağlı, kişisel) -----------------------------------
  const venueOf = (athlete) => (athlete.disciplineId.endsWith('_outdoor') ? 'outdoor' : 'indoor');
  const rangeActive = () => isRunning(range, Date.now()) || Boolean(range?.collecting);
  const practiceVenue = () => (rangeActive() && range.program.kind === 'practice' ? range.program.venue : null);

  function startTraining(me) {
    const discipline = deps.disciplines[me.disciplineId];
    const target = me.trainingTargetEnds || 0;
    const end = me.ends.length + 1;
    const program = {
      kind: 'training',
      venue: me.disciplineId.endsWith('_outdoor') ? 'outdoor' : 'indoor',
      end,
      title: 'Antrenman',
      round: `Seri ${end}`,
      arrows: discipline.arrowsPerEnd,
      perArrowMs: deps.getPerArrowSec() * 1000,
      groups: null,
      alternate: false,
    };
    stop(training.get(me.id));
    const clock = createClock(program, Date.now(), {
      collectSec: () => trainingCollect.get(me.id) || deps.getCollectSec(),
      scorers: () => [{ id: me.id, name: me.name, mark: String(me.ends.length) }],
      hasNext: () => me.mode === 'training' && (!target || me.ends.length < target),
      next: () => startTraining(me),
      notify: () => deps.onAthletesChanged([me.id]),
      breakAfter: end === discipline.halfEnds,
      wantsBreak: () => false, // antrenmanda arayı sporcu isterse verir
    });
    clock.owner = me.name;
    clock.onEnd = () => training.get(me.id) === clock && training.delete(me.id);
    training.set(me.id, clock);
    schedule(clock);
  }

  function train(me, action, data) {
    if (me.mode !== 'training') throw clockError('Kişisel süre yalnızca antrenmanda kullanılır.');
    const mine = training.get(me.id);
    if (action === 'start') {
      if (isRunning(mine, Date.now())) throw clockError('Süre zaten çalışıyor.');
      if (practiceVenue() === venueOf(me)) throw clockError('Antrenörün başlattığı ortak süre sürüyor.');
      if (data.collectSec) trainingCollect.set(me.id, collectSeconds(data.collectSec));
      startTraining(me);
    } else if (action === 'collect') {
      trainingCollect.set(me.id, collectSeconds(data.seconds));
      applyCollect(mine);
    } else if (COLLECT_ACTIONS.includes(action)) {
      collectAction(mine, action);
    } else if (action === 'cancel') {
      stop(mine);
      training.delete(me.id);
    } else {
      control(mine, action === 'shot' ? 'advance' : action, data);
    }
    const clock = training.get(me.id);
    if (clock) schedule(clock);
    step(clock);
    deps.onAthletesChanged([me.id]);
    deps.onTick();
  }

  // ---- Sporcunun gözünden --------------------------------------------------
  /** Ortak sayaç bu sporcuyu ilgilendiriyorsa tarafıyla döner. */
  function rangeRole(athlete) {
    if (!range) return null;
    const { program } = range;
    if (program.kind === 'practice') {
      const fits = athlete.mode === 'training' && venueOf(athlete) === program.venue;
      // Ortak antrenman bitince sporcu kendi süresine döner
      return fits && (rangeActive() || !training.has(athlete.id)) ? { side: null } : null;
    }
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
    // Müsabakada telefon atıştan sonra puan girişine döner, ok toplamayı perde gösterir
    const main = role ? { ...clockView(range), collecting: null, side: role.side } : own ? { ...clockView(own), side: null } : null;
    return { main, duel: duelView(athlete.id), collectSec: trainingCollect.get(athlete.id) || deps.getCollectSec() };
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
      range: clockView(range),
      duels: [...duels.values()].filter((d) => isRunning(d.clock, now)).map((d) => clockView(d.clock)),
      training: [...training].map(([athleteId, clock]) => ({ ...clockView(clock), athleteId, title: `Antrenman, ${clock.owner}` })),
      perArrowSec: deps.getPerArrowSec(),
      collectSec: deps.getCollectSec(),
      breakOn: deps.getBreak(),
    };
  }

  /** Ortak sayaç atışta, ok toplamada veya durdurulmuşsa programı */
  const activeRange = () => (rangeActive() ? range.program : null);

  /** Yönetici ortak ok toplama süresini değiştirdi. */
  const collectChanged = () => [range, ...training.values(), ...[...duels.values()].map((d) => d.clock)].forEach(applyCollect);

  return { admin, scoresChanged, collectChanged, duel, duelChanged, train, viewFor, clockFor, clockShot, publicView, activeRange, practiceVenue, practiceSince: (venue) => practiceSince.get(venue) || 0 };
}

module.exports = { createShotClock, collectSeconds };
