'use strict';

/* ==========================================================================
   Düello: iki çevrimiçi sporcunun kendi aralarında yaptığı maç
   - Maç kuralları lib/matches.js'ten gelir (2 kişilik tablo). Hakem yoktur:
     tek okta X, 10'u geçer; tam eşitlikte yeniden atılır.
   - Davetler bellekte durur. Düellolar son hareketten 24 saat sonra silinir.
   - Set tamamlanmadan rakibin okları gönderilmez; iki taraf aynı anda görür.
   - Düello puanları skor kartını ve sıralamayı etkilemez.
   ========================================================================== */

const crypto = require('crypto');

const INVITE_TTL_MS = 60 * 1000;
const LINK_INVITE_TTL_MS = 10 * 60 * 1000; // bağlantıyı gönderen kişi o sırada başka uygulamada olabilir
const DECLINE_COOLDOWN_MS = 30 * 1000;
const ABANDONED_MS = 10 * 60 * 1000;
const KEEP_MS = 24 * 60 * 60 * 1000;
const MATCH_ID = 'r2-1';
const SIDES = ['a', 'b'];

function duelError(message) {
  return Object.assign(new Error(message), { status: 400 });
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./matches').createMatchEngine>} deps.engine
 * @param {() => Record<string, object>} deps.getDuels kalıcı düello kayıtları
 * @param {(id: string) => object|undefined} deps.getAthlete
 * @param {(id: string) => boolean} deps.isOnline
 * @param {(athleteIds: string[]) => void} deps.onInvitesChanged
 * @param {(from: object, to: object) => void} deps.onInvited yeni davet: uygulaması kapalı telefona bildirim
 * @param {(athleteIds: string[]) => void} deps.onDuelChanged
 * @param {(athleteId: string, message: string) => void} deps.notify
 * @param {(first: object, second: object, disciplineId: string) => 'title'|'vacant'|null} deps.stakeOf kemer bu düelloda mı
 * @param {(first: object, second: object) => boolean} deps.isBlocked biri diğerini engellemiş mi
 * @param {(athlete: object) => string} deps.refOf
 * @param {(result: object) => 'won'|'kept'|null} deps.onFinished sonuçlanan düellonun kemere etkisi
 */
function createDuelManager({ engine, getDuels, getAthlete, isOnline, onInvitesChanged, onInvited, onDuelChanged, notify, stakeOf, onFinished, isBlocked, refOf }) {
  const invites = new Map(); // inviteId -> { id, from, to, expiresAt, timer }
  const declined = new Map(); // "davet eden>davet edilen" -> yeniden davet edilebileceği an

  const matchOf = (duel) => duel.matches[0];
  const sideOf = (duel, athleteId) => SIDES.find((s) => matchOf(duel)[s].athleteId === athleteId);
  const playersOf = (duel) => SIDES.map((s) => matchOf(duel)[s].athleteId);

  function prune() {
    const duels = getDuels();
    for (const duel of Object.values(duels)) {
      if (Date.now() - new Date(duel.updatedAt).getTime() >= KEEP_MS) delete duels[duel.id];
    }
  }

  function duelsOf(athleteId) {
    prune();
    return Object.values(getDuels())
      .filter((d) => sideOf(d, athleteId))
      .sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
  }

  const activeDuelOf = (athleteId) => duelsOf(athleteId).find((d) => !matchOf(d).winner) || null;

  function dropInvite(invite) {
    clearTimeout(invite.timer);
    invites.delete(invite.id);
  }

  function requireOpponent(me, opponentId) {
    const opponent = getAthlete(opponentId);
    if (!opponent) throw duelError('Rakip bulunamadı. Oturumu kapanmış olabilir.');
    if (opponent.id === me.id) throw duelError('Kendini düelloya davet edemezsin.');
    if (opponent.disciplineId !== me.disciplineId) throw duelError('Düello için iki sporcu da aynı kategoride olmalı.');
    // Engelleyenin kim olduğu söylenmez
    if (isBlocked(me, opponent)) throw duelError('Bu sporcuyla düello yapılamıyor.');
    if (activeDuelOf(me.id)) throw duelError('Önce süren düellonu bitir.');
    if (activeDuelOf(opponent.id)) throw duelError(`${opponent.name} şu an başka bir düelloda.`);
    return opponent;
  }

  function start(first, second) {
    const duel = engine.create({ disciplineId: first.disciplineId, ranked: [first, second], size: 2, firstTarget: 1, title: 'Düello' });
    duel.selfJudged = true;
    getDuels()[duel.id] = duel;
    const ids = [first.id, second.id];
    const affected = new Set(ids);
    for (const invite of [...invites.values()]) {
      if (!ids.includes(invite.from) && !ids.includes(invite.to)) continue;
      affected.add(invite.from);
      affected.add(invite.to);
      dropInvite(invite);
    }
    onDuelChanged([...affected]);
  }

  /** Karşılıklı davet doğrudan düelloyu başlatır. Yeni davet, bekleyen eski davetin yerine geçer. */
  function invite(me, opponentId, { viaLink = false } = {}) {
    const opponent = requireOpponent(me, opponentId);
    if ([...invites.values()].some((i) => i.from === opponent.id && i.to === me.id)) return start(opponent, me);
    if (!viaLink && !isOnline(opponent.id)) throw duelError(`${opponent.name} şu an çevrimdışı.`);
    const wait = (declined.get(`${me.id}>${opponent.id}`) || 0) - Date.now();
    if (wait > 0) throw duelError(`${opponent.name} az önce reddetti. ${Math.ceil(wait / 1000)} saniye sonra yeniden deneyebilirsin.`);

    const affected = [me.id, opponent.id];
    for (const old of [...invites.values()].filter((i) => i.from === me.id)) {
      affected.push(old.to);
      dropInvite(old);
    }
    const ttl = viaLink ? LINK_INVITE_TTL_MS : INVITE_TTL_MS;
    const created = { id: crypto.randomUUID(), from: me.id, to: opponent.id, ttl, expiresAt: Date.now() + ttl };
    created.timer = setTimeout(() => {
      invites.delete(created.id);
      notify(me.id, `${opponent.name} davete yanıt vermedi.`);
      onInvitesChanged([me.id, opponent.id]);
    }, ttl);
    created.timer.unref();
    invites.set(created.id, created);
    onInvited(me, opponent);
    return onInvitesChanged(affected);
  }

  function respond(me, inviteId, accept) {
    const found = invites.get(inviteId);
    if (!found || found.to !== me.id) throw duelError('Bu davetin süresi doldu.');
    if (accept) return start(requireOpponent(me, found.from), me);
    dropInvite(found);
    declined.set(`${found.from}>${me.id}`, Date.now() + DECLINE_COOLDOWN_MS);
    setTimeout(() => declined.delete(`${found.from}>${me.id}`), DECLINE_COOLDOWN_MS).unref();
    notify(found.from, `${me.name} bu kez düelloyu kabul etmedi.`);
    return onInvitesChanged([found.from, me.id]);
  }

  function cancelInvite(me) {
    const mine = [...invites.values()].filter((i) => i.from === me.id);
    mine.forEach(dropInvite);
    onInvitesChanged([me.id, ...mine.map((i) => i.to)]);
  }

  /** Engellemeden sonra aralarında bekleyen davet kalmaz. */
  function dropBlocked() {
    for (const i of [...invites.values()]) {
      const [from, to] = [getAthlete(i.from), getAthlete(i.to)];
      if (!from || !to || !isBlocked(from, to)) continue;
      dropInvite(i);
      onInvitesChanged([i.from, i.to]);
    }
  }

  function requireDuel(me, duelId) {
    const duel = getDuels()[duelId];
    if (!duel || !sideOf(duel, me.id)) throw duelError('Düello bulunamadı.');
    return duel;
  }

  function submit(me, duelId, entry) {
    const duel = requireDuel(me, duelId);
    const wasOver = Boolean(matchOf(duel).winner); // yanıtı kaybolan son ok yeniden gelebilir
    engine.submit(duel, MATCH_ID, sideOf(duel, me.id), entry);
    if (!wasOver && matchOf(duel).winner) finish(duel);
    onDuelChanged(playersOf(duel));
  }

  function finish(duel) {
    const match = matchOf(duel);
    duel.belt = onFinished({
      id: duel.id,
      disciplineId: duel.disciplineId,
      winner: getAthlete(match[match.winner].athleteId),
      loser: getAthlete(match[match.winner === 'a' ? 'b' : 'a'].athleteId),
      forfeit: match.decidedBy === 'forfeit',
    });
  }

  /** Rakip düelloyu bırakıp gittiyse ayrılmak yenilgi sayılmaz. */
  function isAbandoned(duel, athleteId) {
    const opponentId = playersOf(duel).find((id) => id !== athleteId);
    if (!getAthlete(opponentId)) return true;
    return !isOnline(opponentId) && Date.now() - new Date(duel.updatedAt).getTime() >= ABANDONED_MS;
  }

  function leave(me, duelId) {
    const duel = requireDuel(me, duelId);
    if (matchOf(duel).winner) return;
    const players = playersOf(duel);
    if (isAbandoned(duel, me.id)) delete getDuels()[duel.id];
    else {
      engine.forfeit(duel, MATCH_ID, sideOf(duel, me.id));
      finish(duel);
    }
    onDuelChanged(players);
  }

  /** Düelloyu izleyen sporcunun gözünden verir; tamamlanmamış sette rakibin okları gizlidir. */
  function duelView(duel, athleteId) {
    const side = sideOf(duel, athleteId);
    const other = side === 'a' ? 'b' : 'a';
    const match = engine.view(duel).matches[0];
    const rows = (list) =>
      list.map((row) => ({ me: row[side], opponent: row[side] ? row[other] : null, opponentReady: Boolean(row[other]) }));
    const { phase, setIndex, score } = match.status;
    const opponentId = match[other].athleteId;
    return {
      id: duel.id,
      disciplineId: duel.disciplineId,
      setSystem: duel.setSystem,
      createdAt: duel.createdAt,
      updatedAt: duel.updatedAt,
      me: match[side].name,
      opponent: { id: opponentId, ref: getAthlete(opponentId) ? refOf(getAthlete(opponentId)) : '', name: match[other].name, online: isOnline(opponentId) },
      sets: rows(match.sets),
      shootOffs: rows(match.shootOffs),
      phase,
      setIndex,
      score: { me: score[side], opponent: score[other] },
      result: match.winner ? (match.winner === side ? 'win' : 'loss') : null,
      forfeit: match.decidedBy === 'forfeit',
      belt: match.winner ? duel.belt || null : stakeOf(getAthlete(athleteId), getAthlete(opponentId), duel.disciplineId),
      canLeaveFreely: !match.winner && isAbandoned(duel, athleteId),
    };
  }

  function snapshotFor(athleteId) {
    const inviteView = (i, otherId) => {
      const person = getAthlete(otherId);
      return {
        id: i.id,
        athleteId: otherId,
        ref: person ? refOf(person) : '',
        name: person?.name || '',
        rankTitle: person?.rankTitle || '',
        ttlMs: i.ttl,
        leftMs: Math.max(0, i.expiresAt - Date.now()),
      };
    };
    const all = [...invites.values()];
    const outgoing = all.find((i) => i.from === athleteId);
    return {
      athleteId,
      incoming: all.filter((i) => i.to === athleteId).map((i) => inviteView(i, i.from)),
      outgoing: outgoing ? inviteView(outgoing, outgoing.to) : null,
      duels: duelsOf(athleteId).map((d) => duelView(d, athleteId)),
    };
  }

  /** Saatin davet ekranı için kısa özet; sürekli değişen kalan süre yoktur. */
  function invitesOf(athleteId) {
    const all = [...invites.values()];
    const short = (i, otherId) => (i ? { id: i.id, name: getAthlete(otherId)?.name || '' } : null);
    const incoming = all.find((i) => i.to === athleteId);
    const outgoing = all.find((i) => i.from === athleteId);
    return { incoming: short(incoming, incoming?.from), outgoing: short(outgoing, outgoing?.to) };
  }

  /** Davetlerindeki ve son düellolarındaki kişiler */
  function contactsOf(athleteId) {
    const invited = [...invites.values()].filter((i) => i.from === athleteId || i.to === athleteId).flatMap((i) => [i.from, i.to]);
    return [...new Set([...invited, ...duelsOf(athleteId).flatMap(playersOf)])].filter((id) => id !== athleteId);
  }

  return {
    changed: onDuelChanged,
    contactsOf,
    invite,
    respond,
    cancelInvite,
    dropBlocked,
    submit,
    leave,
    prune,
    snapshotFor,
    invitesOf,
    /** Atış süresi için süren düellonun maçı ve sporcunun tarafı */
    liveMatchOf(athleteId) {
      const duel = activeDuelOf(athleteId);
      if (!duel) return null;
      return { id: duel.id, side: sideOf(duel, athleteId), setSystem: duel.setSystem, match: engine.view(duel).matches[0] };
    },
    isDueling: (athleteId) => Boolean(activeDuelOf(athleteId)),
    /** Süren düellonun rakibi: bağlantı durumu değişince haber verilir */
    opponentOf(athleteId) {
      const duel = activeDuelOf(athleteId);
      return duel ? playersOf(duel).find((id) => id !== athleteId) : null;
    },
  };
}

module.exports = { createDuelManager };
