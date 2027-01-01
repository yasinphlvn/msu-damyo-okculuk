/* ==========================================================================
   Gelişim analizi: birden çok oturuma bakar, puanın nerede kaybedildiğini ve
   hangi değişikliğin en çok puan getireceğini hesaplar.
   Sunucu, tarayıcı ve testler aynı dosyayı kullanır.

   İlke: rastgele dalgalanma bulgu diye gösterilmez. Karşılaştırmalar oturum
   başına yapılır ve %1 yanılma düzeyinde t sınırını geçmelidir.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./tuning'));
  else root.Insights = factory(root.Tuning);
})(typeof self !== 'undefined' ? self : this, function (T) {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;
  const WINDOW_DAYS = 120;
  const MIN_SESSION_ARROWS = 18;
  const MIN_SESSIONS = 4;
  const MIN_PLOTTED = 18;
  const FAR = 6; // Bu puan ve altı "uzak ok"
  const TIGHTEN = 0.8;
  // İki yanlı %1 t değerleri, serbestlik derecesi 1'den başlar
  const T99 = [63.66, 9.92, 5.84, 4.6, 4.03, 3.71, 3.5, 3.36, 3.25, 3.17, 3.11, 3.05, 3.01, 2.98, 2.95];

  const points = (a) => (a === 'X' ? 10 : a === 'M' ? 0 : Number(a));
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const variance = (list) => {
    const m = mean(list);
    return list.reduce((s, v) => s + (v - m) ** 2, 0) / (list.length - 1);
  };
  const critical = (dof) => (dof < 1 ? Infinity : T99[Math.floor(dof) - 1] || (dof < 30 ? 2.95 : 2.75));
  const text = (v, digits = 1) => T.trNumber(v, digits);
  const timeOf = (s) => Date.parse(s.updatedAt);

  /** Oturum başına bir fark verildiğinde ortalaması sıfırdan gerçekten farklı mı? */
  function clearMean(diffs) {
    if (diffs.length < MIN_SESSIONS) return null;
    const m = mean(diffs);
    const error = Math.sqrt(variance(diffs) / diffs.length);
    return Math.abs(m) > critical(diffs.length - 1) * Math.max(error, 1e-9) ? m : null;
  }

  // ---- Zaman içindeki eğilim ---------------------------------------------------
  function trendOf(sessions) {
    if (sessions.length < 5) return { kind: 'waiting', needed: 5 - sessions.length };
    const xs = sessions.map((s) => timeOf(s) / (30 * DAY_MS));
    const ys = sessions.map((s) => s.totalScore / s.arrowsShot);
    const mx = mean(xs);
    const my = mean(ys);
    const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    const spanDays = (Math.max(...xs) - Math.min(...xs)) * 30;
    if (spanDays < 14) return { kind: 'waiting', needed: 0 };
    const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx;
    const rest = xs.reduce((s, x, i) => s + (ys[i] - my - slope * (x - mx)) ** 2, 0);
    const error = Math.sqrt(rest / (xs.length - 2) / sxx);
    const clear = Math.abs(slope) > critical(xs.length - 2) * Math.max(error, 1e-9) && Math.abs(slope) >= 0.02;
    return { kind: !clear ? 'flat' : slope > 0 ? 'up' : 'down', change: slope, spanDays: Math.round(spanDays) };
  }

  // ---- Seri düzeni ----------------------------------------------------------------
  /** Oturumların ok ortalamasına çevrilmiş serileri: en az 10 serilik oturumlar */
  function endSeries(sessions, discipline) {
    return sessions.filter((s) => (s.endTotals || []).length >= 10).map((s) => s.endTotals.map((t) => t / discipline.arrowsPerEnd));
  }

  function shapeOf(series) {
    const split = series.map((ends) => {
      const tail = Math.max(2, Math.floor(ends.length / 4));
      const middle = mean(ends.slice(2, -tail));
      return { warm: middle - mean(ends.slice(0, 2)), fade: middle - mean(ends.slice(-tail)), tail: tail / ends.length };
    });
    return { warm: clearMean(split.map((s) => s.warm)), fade: clearMean(split.map((s) => s.fade)), tail: split.length ? mean(split.map((s) => s.tail)) : 0 };
  }

  /** Belirgin kötü seriden sonraki seri, oturumun geri kalanına göre nasıl? */
  function reboundOf(series) {
    const after = [];
    let events = 0;
    for (const ends of series) {
      const sd = Math.sqrt(variance(ends));
      const m = mean(ends);
      const next = [];
      for (let i = 0; i < ends.length - 1; i += 1) {
        if (sd === 0 || ends[i] >= m - sd) continue;
        // Kötü serinin kendisi ortalamayı düşürür; karşılaştırma iki seri dışındakilerle yapılır
        const others = ends.filter((_, k) => k !== i && k !== i + 1);
        next.push(ends[i + 1] - mean(others));
      }
      events += next.length;
      if (next.length) after.push(mean(next));
    }
    return { events, change: events >= 8 ? clearMean(after) : null };
  }

  // ---- Puan kazancı ----------------------------------------------------------------
  /** Aynı oklar başka yere düşseydi: nişangâh düzeltmesi ve daha küçük grup */
  function plotGains(session, discipline, bow) {
    const hits = session.plot.flatMap((e) => (e.hits || []).filter(Boolean));
    if (hits.length < MIN_PLOTTED) return null;
    const score = (list) => mean(list.map((h) => points(T.scoreAt(h, discipline))));
    const { action, stats } = T.evaluate({ ends: session.plot, discipline, bow });
    const now = score(hits);
    const [cx, cy] = stats.center;
    const shift = action.kind === 'sight' ? [0, 1].map((axis) => (stats.steady[axis] ? stats.center[axis] : 0)) : [0, 0];
    return {
      arrows: hits.length,
      sightTitle: action.title,
      sight: action.kind === 'sight' ? Math.max(0, score(hits.map(([x, y]) => [x - shift[0], y - shift[1]])) - now) : 0,
      tighter: Math.max(0, score(hits.map(([x, y]) => [cx + (x - cx) * TIGHTEN, cy + (y - cy) * TIGHTEN])) - now),
    };
  }

  /** Kaybedilen puanın ne kadarı az sayıdaki uzak oktan geliyor? */
  function farArrows(sessions) {
    let arrows = 0;
    let lost = 0;
    let far = 0;
    let farLost = 0;
    for (const s of sessions) {
      for (const [arrow, n] of Object.entries(s.hits || {})) {
        const p = points(arrow);
        arrows += n;
        lost += n * (10 - p);
        if (p <= FAR) {
          far += n;
          farLost += n * (10 - p);
        }
      }
    }
    if (arrows < 90 || lost === 0) return null;
    const usual = (lost - farLost) / Math.max(1, arrows - far); // diğer okların ortalama kaybı
    return { share: far / arrows, lossShare: farLost / lost, halvedGain: ((farLost / Math.max(1, far) - usual) * far) / 2 / arrows };
  }

  /** Kanıtlanmış antrenman ve müsabaka farkı (artı: müsabakada düşük); yoksa null */
  function pressureOf(sessions) {
    const of = (mode) => sessions.filter((s) => s.mode === mode).map((s) => s.totalScore / s.arrowsShot);
    const training = of('training');
    const competition = of('competition');
    if (training.length < 3 || competition.length < 3) return null;
    const a = variance(training) / training.length;
    const b = variance(competition) / competition.length;
    const gap = mean(training) - mean(competition);
    const dof = a + b === 0 ? 1 : (a + b) ** 2 / (a ** 2 / (training.length - 1) + b ** 2 / (competition.length - 1));
    return Math.abs(gap) >= 0.1 && Math.abs(gap) > critical(dof) * Math.max(1e-9, Math.sqrt(a + b)) ? gap : null;
  }

  const usable = (sessions, discipline, now) =>
    sessions.filter((s) => s.disciplineId === discipline.id && s.arrowsShot >= MIN_SESSION_ARROWS && now - timeOf(s) <= WINDOW_DAYS * DAY_MS);
  const modeGap = (sessions, discipline, now) => pressureOf(usable(sessions, discipline, now));

  /**
   * Bir kategorinin gelişim analizi.
   * @param {{ sessions: object[], discipline: object, bow?: object|null, now: number }} input
   *   sessions: profil oturum özetleri (sıra önemsiz)
   * @returns {{ sessions: object[], average: number|null, trend: object, steps: object[], strengths: object[], tighter: number|null, missing: string[] }}
   *   steps puan kazancına göre sıralıdır; gain resmî tam tur puanıdır, bilinmiyorsa null
   */
  function analyze({ sessions, discipline, bow = null, now }) {
    const used = usable(sessions, discipline, now).sort((a, b) => timeOf(a) - timeOf(b));
    const recent = used.slice(-10);
    const steps = [];
    const strengths = [];
    const missing = [];
    const round = (perArrow) => perArrow * discipline.maxArrows;
    const step = (kind, gain, title, body, drill) => steps.push({ kind, gain: gain === null ? null : Math.max(1, Math.round(round(gain))), title, body, drill });

    const plotted = used.filter((s) => s.plot).slice(-1)[0];
    const gains = plotted ? plotGains(plotted, discipline, bow) : null;
    if (gains?.sight && round(gains.sight) >= 1) {
      step('sight', gains.sight, gains.sightTitle, `Son işaretlediğin ${gains.arrows} ok aynı dağılımla ama ortalanmış olarak vursaydı kazancın bu olurdu. Ayrıntısı Atış Değerlendirme ekranında.`, null);
    }
    if (!gains) missing.push(`Nişangâh ve grup hesabı için bir oturumda en az ${MIN_PLOTTED} okun yerini hedefte işaretle.`);

    const far = farArrows(recent);
    if (far && far.share <= 0.2 && far.lossShare >= 0.35 && round(far.halvedGain) >= 1) {
      step('far', far.halvedGain, 'Uzak okları azalt', `Oklarının yalnızca %${Math.round(far.share * 100)} kadarı ${FAR} ve altında, ama kaybettiğin puanın %${Math.round(far.lossShare * 100)} kadarı bunlardan geliyor. Atış sıran bozulduğunda oku atma, yayı indir ve yeniden başla. Bu okları yarıya indirmek yeter.`, 'rhythm');
    }

    const series = endSeries(recent, discipline);
    if (series.length < MIN_SESSIONS) {
      missing.push(`Isınma, yorulma ve toparlanma için en az 10 serilik ${MIN_SESSIONS - series.length} oturum daha gerekir.`);
    } else {
      const shape = shapeOf(series);
      if (shape.warm !== null && shape.warm >= 0.1) {
        step('warm', (shape.warm * 2) / discipline.officialEnds, 'İlk iki seriye daha hazır başla', `Son ${series.length} uzun oturumunda ilk iki serin, sonraki serilerinden ok başına ${text(shape.warm, 2)} puan düşük. Puanlı atıştan önce lastikle ısın ve yakın mesafeden 12-18 ok at.`, 'closeTarget');
      }
      if (shape.fade !== null && shape.fade >= 0.1) {
        step('fade', shape.fade * shape.tail, 'Son serilerde gücünü koru', `Son ${series.length} uzun oturumunda son serilerin, ortadakilerden ok başına ${text(shape.fade, 2)} puan düşük. Dayanıklılığı kademeli artır, oturumun sonunda ok sayısı yerine kaliteyi koru.`, 'pyramid');
      } else if (shape.fade === null || shape.fade < 0.1) {
        strengths.push({ kind: 'endurance', title: 'Son serilerde düşüş yok', body: `Son ${series.length} uzun oturumunda son serilerin ortadakilerden belirgin biçimde düşük değil.` });
      }
      const rebound = reboundOf(series);
      if (rebound.change !== null && rebound.change <= -0.1) {
        step('rebound', null, 'Kötü seriden sonra yeniden başla', `Kötü bir seriden sonraki serin de ok başına ${text(-rebound.change, 2)} puan düşük geliyor (${rebound.events} örnek). Seriler arasında hep aynı kısa düzeni uygula: nefes, tek bir teknik söz, sonra yeni seri.`, 'deck');
      } else if (rebound.events >= 8 && rebound.change === null) {
        strengths.push({ kind: 'rebound', title: 'Kötü seri bir sonrakini etkilemiyor', body: `İncelenen ${rebound.events} kötü serinin ardından belirgin bir düşüş görülmedi.` });
      }
    }

    const pressure = pressureOf(used);
    if (pressure > 0) {
      step('pressure', pressure, 'Antrenman puanını müsabakaya taşı', `Müsabakada ok başına antrenmandan ${text(pressure, 2)} puan düşük atıyorsun. Antrenmanda haftada bir resmî süreyle puanlı atış ve karşılıklı maç yap.`, 'simulation');
    } else if (pressure < 0) {
      strengths.push({ kind: 'pressure', title: 'Müsabakada yükseliyorsun', body: `Müsabakada ok başına antrenmandan ${text(-pressure, 2)} puan yüksek atıyorsun.` });
    }

    return {
      sessions: used,
      average: used.length ? used.reduce((s, x) => s + x.totalScore, 0) / used.reduce((s, x) => s + x.arrowsShot, 0) : null,
      trend: trendOf(used),
      steps: steps.sort((a, b) => (b.gain ?? 0) - (a.gain ?? 0)).slice(0, 3),
      strengths,
      tighter: gains && round(gains.tighter) >= 1 ? Math.round(round(gains.tighter)) : null,
      missing,
    };
  }

  return { WINDOW_DAYS, MIN_SESSION_ARROWS, MIN_SESSIONS, Tuning: T, points, critical, clearMean, endSeries, modeGap, analyze };
});
