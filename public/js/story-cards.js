/* ==========================================================================
   Paylaşım kartları: 1080x1920 dikey kartın çizimi. draw() yalnızca zamana
   bağlıdır; ekrandaki oynatma, paylaşılan görsel ve video aynı çizimdir.
   Kart bilgisi sunucudan gelir (lib/story-cards.js), burada sayı hesaplanmaz.
   ========================================================================== */

(function () {
  'use strict';

  const W = 1080;
  const H = 1920;
  const CX = W / 2;
  const ART_Y = 590; // kartın görselinin ortası
  const ART_R = 350;
  const LEFT = 84;
  const TEXT_W = W - 2 * LEFT;
  const T = { release: 1.1, hit: 1.5, count: 1.9, landed: 3.5, head: 3.6, name: 4.2, fact: 4.8, frame: 5.3, tier: 6.1, sign: 6.6, sheen: 7.6, end: 11 };
  const NAVY = '#050914';
  const GOLD = '#ffc928';
  const MAX_DOTS = 2400;
  const BOWS = { R: 'Klasik Yay', C: 'Makaralı Yay' };
  const AWARDS = { bestEnd: 'En iyi seri', improved: 'En çok gelişen', duels: 'En çok düello kazanan' };

  const TIERS = {
    silver: { name: 'Gümüş', stops: ['#8d9cb6', '#f4f8ff', '#9aa8c0', '#dfe7f5', '#73829d'] },
    gold: { name: 'Altın', stops: ['#a87400', '#ffe58a', '#ffc928', '#fff3c0', '#b98200'] },
    diamond: { name: 'Elmas', stops: ['#5ad1ff', '#ffffff', '#b59bff', '#e6fbff', '#38a8ff'] },
  };

  /** Unvanlar: adı, gerekçesi, nasıl kazanıldığı, rengi ve 100x100 amblemi */
  const TITLES = {
    ice: { name: 'Buz Gibi', color: '#6fdcff', why: ([a, b]) => `Baskı anlarında başarı %${a}, beklenen %${b}`, how: 'Baskı Antrenmanı karnende normal atışını geç', path: 'M50 6V94M12 28L88 72M12 72L88 28M38 12L50 24L62 12M38 88L50 76L62 88M12 44L27 37L25 20M88 56L73 63L75 80M12 56L27 63L25 80M88 44L73 37L75 20' },
    last: { name: 'Son Ok Ustası', color: '#ffc928', why: ([a, b]) => `${a} son ok anında ${b} başarı`, how: 'Baskı Antrenmanında 10 son ok anından 7 başarı çıkar', path: 'M16 84L88 12M62 14L88 12L86 38M16 84L4 80M16 84L20 96M28 72L16 68M28 72L32 84M40 60L28 56M40 60L44 72' },
    hunter: { name: 'Düello Avcısı', color: '#ff5a6c', why: ([a, b]) => `${a} düelloda ${b} galibiyet`, how: 'En az 5 düello kazan, galibiyet oranın %60 olsun', path: 'M12 12L82 82M88 12L18 82M12 34V12H34M66 12H88V34M70 92L92 70M30 92L8 70' },
    riser: { name: 'Yükselen Yıldız', color: '#7dffb0', why: ([a, b]) => `Ok ortalaması ${a.toFixed(2)} → ${b.toFixed(2)}`, how: 'Sezon içinde ok ortalamanı 0.30 yükselt', path: 'M50 6L61 36L93 37L68 57L77 88L50 70L23 88L32 57L7 37L39 36Z' },
    finisher: { name: 'Son Düzlük Ustası', color: '#ff9d3c', why: ([a]) => `Turun son çeyreğinde ok ortalaması +${a.toFixed(2)}`, how: 'En az 2 tam turda son çeyreği daha iyi at', path: 'M8 18L40 50L8 82M34 18L66 50L34 82M60 18L92 50L60 82' },
    golden: { name: 'Altın Göz', color: '#ffc928', why: ([a]) => `Sarı isabet oranı %${a}`, how: 'Sarı isabet oranını %80 üstüne çıkar', path: 'M4 50Q50 2 96 50Q50 98 4 50ZM50 32A18 18 0 1 0 50 68A18 18 0 1 0 50 32ZM50 45A5 5 0 1 0 50 55A5 5 0 1 0 50 45' },
    steady: { name: 'Metronom', color: '#8fb8ff', why: ([a]) => `Ortalamasına çok yakın seri oranı %${a}`, how: 'En az 20 seride hep aynı puanı tuttur', path: 'M34 8H66L86 92H14ZM22 66H78M50 66L78 18' },
    tireless: { name: 'Yorulmaz', color: '#ff7a3c', why: ([a, b]) => `${a} ayrı günde ${number(b)} ok attı`, how: 'Sezonda 20 gün atış yap ya da 1.000 ok at', path: 'M50 6Q60 28 76 42Q88 56 80 74Q70 94 50 94Q30 94 20 74Q14 56 30 42Q34 52 42 52Q38 26 50 6ZM50 94Q36 84 42 70Q50 64 52 56Q68 72 60 86' },
  };
  const LAUREL = 'M50 92Q14 84 10 40M50 92Q86 84 90 40M10 40Q2 28 12 16Q20 28 10 40M14 58Q0 52 2 38Q14 44 14 58M22 74Q6 74 2 60Q18 60 22 74M90 40Q98 28 88 16Q80 28 90 40M86 58Q100 52 98 38Q86 44 86 58M78 74Q94 74 98 60Q82 60 78 74';

  const number = (n) => n.toLocaleString('tr-TR');
  const translate = (s) => window.I18n.t(String(s));
  /** Sözlük küçük harfle yazılıdır; önce çevrilir, sonra büyütülür. */
  const upper = (s) => translate(s).toLocaleUpperCase(window.I18n.lang === 'en' ? 'en-GB' : 'tr-TR');

  const clamp = (v) => Math.min(1, Math.max(0, v));
  const at = (t, start, length) => clamp((t - start) / length);
  const out = (p, power = 3) => 1 - (1 - p) ** power;
  const mix = (a, b, p) => a + (b - a) * p;
  /** Hedefini biraz aşıp yerine oturan hareket */
  const back = (p) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;

  function seeded(seed) {
    return () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
  }
  const random = seeded(41);
  const DUST = Array.from({ length: 46 }, () => ({ x: random() * W, y: random() * H, r: 1 + random() * 3, speed: 12 + random() * 34, glow: 0.15 + random() * 0.5 }));
  const EMBERS = Array.from({ length: 90 }, () => ({ angle: random() * Math.PI * 2, far: 260 + random() * 900, size: 3 + random() * 9, life: 0.7 + random() * 1.3 }));
  const SPARKLES = Array.from({ length: 12 }, (_, i) => ({ side: i % 4, along: 0.06 + random() * 0.88, phase: random() * 3, size: 16 + random() * 26 }));

  // ==========================================================================
  // KARTIN YAZILARI
  // ==========================================================================
  /** @returns {{ label: string, big: string|((p: number) => string), head: string, fact: string, color: string }} */
  function contentOf(card, disciplineName) {
    const make = {
      record: () => ({
        label: 'Rekor',
        big: (p) => String(Math.round(mix(card.previous, card.score, p))),
        after: `/ ${card.maxScore}`,
        head: `Rekorunu ${card.gain} puan geçti`,
        fact: `${disciplineName(card.disciplineId)}, önceki en iyisi ${card.previous}`,
        color: GOLD,
      }),
      belt: () => ({
        label: 'Altın Kemer',
        big: 'Altın Kemer',
        head: !card.holds ? `Bu sezon ${card.won} kez kazandı` : card.defences ? `Kemerini ${card.defences} kez korudu` : 'Kemerin sahibi',
        fact: BOWS[card.bow],
        color: GOLD,
      }),
      title: () => ({ label: 'Unvan', big: TITLES[card.id].name, head: 'Okçu kimliği', fact: TITLES[card.id].why(card.values), color: TITLES[card.id].color }),
      award: () => ({
        label: 'Haftanın Okçusu',
        big: (p) => String(Math.round(card.count * p)),
        after: 'kez',
        head: 'Haftanın Okçusu',
        fact: card.awards.map((a) => translate(AWARDS[a.kind])).join(', '),
        color: GOLD,
      }),
      trend: () => ({
        label: 'Gelişim',
        big: (p) => `+${(card.gain * p).toFixed(2)}`,
        head: 'Ok ortalamasını yükseltti',
        fact: `${disciplineName(card.disciplineId)}, ${card.before.toFixed(2)} → ${card.after.toFixed(2)}`,
        color: '#7dffb0',
      }),
      duels: () => ({
        label: 'Düello',
        big: (p) => `${Math.round(card.wins * p)} - ${Math.round(card.losses * p)}`,
        head: `${card.wins} düello kazandı`,
        fact: `${card.wins + card.losses} düellodan %${Math.round((card.wins / (card.wins + card.losses)) * 100)} galibiyet`,
        color: '#ff5a6c',
      }),
      arrows: () => ({
        label: 'Emek',
        big: (p) => number(Math.round(card.arrows * p)),
        head: 'ok attı',
        fact: card.arrows <= MAX_DOTS ? `${card.days} ayrı günde, her nokta bir ok` : `${card.days} ayrı günde`,
        color: '#8fb8ff',
      }),
    };
    return make[card.kind]();
  }

  // ==========================================================================
  // ÇİZİM PARÇALARI
  // ==========================================================================
  const font = (style, px) => `${style} ${px}px "Barlow Condensed"`;

  /** Yazıyı genişliğe sığdırıp yazar. @returns {number} genişliği */
  function write(g, value, x, y, style, size, color, { max = TEXT_W, align = 'left' } = {}) {
    let px = size;
    g.font = font(style, px);
    const wide = g.measureText(value).width;
    if (wide > max) g.font = font(style, (px = Math.floor((px * max) / wide)));
    g.textAlign = align;
    g.fillStyle = color;
    g.fillText(value, x, y);
    return g.measureText(value).width;
  }

  function circle(g, x, y, r) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
  }

  function glow(g, x, y, r, color, alpha) {
    const light = g.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, color);
    light.addColorStop(1, 'rgba(5,9,20,0)');
    g.globalAlpha = alpha;
    g.fillStyle = light;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
    g.globalAlpha = 1;
  }

  function rays(g, t, color, alpha) {
    g.save();
    g.translate(CX, ART_Y);
    g.rotate(t * 0.06);
    const light = g.createRadialGradient(0, 0, 60, 0, 0, 900);
    light.addColorStop(0, color);
    light.addColorStop(1, 'rgba(5,9,20,0)');
    g.fillStyle = light;
    g.globalAlpha = alpha;
    g.beginPath();
    for (let i = 0; i < 14; i += 1) {
      const a = (i * Math.PI) / 7;
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a) * 1000, Math.sin(a) * 1000);
      g.lineTo(Math.cos(a + 0.17) * 1000, Math.sin(a + 0.17) * 1000);
    }
    g.fill();
    g.restore();
  }

  function metal(g, tier, x0, y0, x1, y1, shift = 0) {
    const paint = g.createLinearGradient(x0, y0, x1, y1);
    const { stops } = TIERS[tier];
    const list = stops.map((color, i) => [(i / stops.length + shift) % 1, color]).sort((a, b) => a[0] - b[0]);
    for (const [pos, color] of list) paint.addColorStop(pos, color);
    return paint;
  }

  /** 100x100 amblemi ortalayarak çizer */
  function emblem(g, path, x, y, size, color) {
    g.save();
    g.translate(x - size / 2, y - size / 2);
    g.scale(size / 100, size / 100);
    g.lineWidth = 5;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = color;
    g.shadowColor = color;
    g.shadowBlur = size / 12;
    g.stroke(new Path2D(path));
    g.restore();
  }

  // ==========================================================================
  // KARTLARIN GÖRSELLERİ (p: 0-1 beliriş, count: 0-1 sayma)
  // ==========================================================================
  const HIT_ORDER = ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M'];
  const HIT_COLORS = { X: '#fff1a8', 10: GOLD, 9: '#ffb300', 8: '#ff3b55', 7: '#d9193a', 6: '#3f8cff', 5: '#1b63d6', 4: '#7c8aa8', 3: '#64718d', 2: '#e6ecf8', 1: '#c4d0e4', M: '#3a4560' };

  /** Sporcunun isabet dağılımından ona özel desen: merkezde X'ler, dışa doğru düşük puanlar */
  function dotsOf(hits) {
    const all = HIT_ORDER.map((key) => [key, hits[key] || 0]);
    const total = all.reduce((n, [, count]) => n + count, 0);
    const share = Math.min(1, MAX_DOTS / total);
    const colors = all.flatMap(([key, count]) => Array(Math.round(count * share)).fill(HIT_COLORS[key]));
    const gap = ART_R / Math.sqrt(colors.length);
    return colors.map((color, i) => {
      const r = gap * Math.sqrt(i + 0.5);
      const a = i * 2.399963;
      return { x: Math.cos(a) * r, y: Math.sin(a) * r, r: gap * 0.78, color, order: r / ART_R };
    });
  }

  function drawDots(g, { dots }, p, count, alpha = 1) {
    g.save();
    g.translate(CX, ART_Y);
    g.globalAlpha = alpha;
    for (const d of dots) {
      const q = out(clamp(count * 1.5 - d.order * 0.5), 4);
      if (!q) continue;
      g.fillStyle = d.color;
      circle(g, d.x * mix(2.2, 1, q), d.y * mix(2.2, 1, q), d.r * q);
      g.fill();
    }
    g.restore();
  }

  const BELT = {
    strap: 'M4 40Q80 26 160 26T316 40V76Q240 90 160 90T4 76Z',
    stitch: 'M8 46Q82 32 160 32T312 46M8 70Q82 84 160 84T312 70',
    side: 'M44 38 82 30V86L44 78ZM276 38 238 30V86L276 78Z',
    inset: 'M52 44 74 39V77L52 72ZM268 44 246 39V77L268 72Z',
    plate: 'M160 2 188 12 216 14 222 44 216 78 190 96 160 110 130 96 104 78 98 44 104 14 132 12Z',
  };

  function drawBelt(g, { card }, p, count, t) {
    const scale = 3.05 * mix(1.9, 1, back(p));
    g.save();
    g.globalAlpha = clamp(p * 3);
    g.translate(CX, ART_Y);
    g.rotate(mix(-0.25, -0.05, out(p)));
    g.scale(scale, scale);
    g.translate(-160, -56);
    g.shadowColor = 'rgba(0,0,0,0.7)';
    g.shadowBlur = 40;
    g.shadowOffsetY = 24;
    const leather = g.createLinearGradient(0, 26, 0, 90);
    const [light, dark] = card.bow === 'C' ? ['#2f74d8', '#0b2b66'] : ['#c4142f', '#4f0310'];
    leather.addColorStop(0, light);
    leather.addColorStop(1, dark);
    g.fillStyle = leather;
    g.fill(new Path2D(BELT.strap));
    g.shadowColor = 'transparent';
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.lineWidth = 1.2;
    g.setLineDash([5, 4]);
    g.stroke(new Path2D(BELT.stitch));
    g.setLineDash([]);
    const gold = metal(g, 'gold', 40, 0, 280, 110, (t * 0.05) % 1);
    g.strokeStyle = '#7a5600';
    g.lineWidth = 1.6;
    for (const part of [BELT.side, BELT.plate]) {
      g.fillStyle = gold;
      g.fill(new Path2D(part));
      g.stroke(new Path2D(part));
      g.fillStyle = '#0b0f18';
      if (part === BELT.side) g.fill(new Path2D(BELT.inset));
    }
    [['#0b0f18', 39], ['#f4f8ff', 35], ['#1b63d6', 28], ['#e01b36', 20], [GOLD, 11], ['#0b0f18', 2]].forEach(([color, r]) => {
      g.fillStyle = color;
      circle(g, 160, 55, r);
      g.fill();
    });
    g.restore();
  }

  function drawTitle(g, scene, p, count, t) {
    drawDots(g, scene, p, count, 0.5);
    const { path, color } = TITLES[scene.card.id];
    const size = mix(1.8, 1, back(p));
    g.save();
    g.globalAlpha = clamp(p * 2);
    g.fillStyle = 'rgba(5,9,20,0.86)';
    circle(g, CX, ART_Y, 208 * size);
    g.fill();
    g.strokeStyle = color;
    g.lineWidth = 6;
    g.stroke();
    g.globalAlpha *= 0.4 + 0.2 * Math.sin(t * 2.4);
    circle(g, CX, ART_Y, 228 * size);
    g.stroke();
    g.restore();
    if (p > 0.05) emblem(g, path, CX, ART_Y, 230 * size, color);
  }

  function drawAward(g, { card }, p, count, t) {
    const size = mix(1.8, 1, back(p));
    g.save();
    g.globalAlpha = clamp(p * 2);
    emblem(g, LAUREL, CX, ART_Y, 640 * size, metal(g, 'gold', 0, 0, 100, 100, (t * 0.05) % 1));
    [['#f4f8ff', 190], ['#1b63d6', 152], ['#e01b36', 112], [GOLD, 70], ['#fff1a8', 24]].forEach(([color, r]) => {
      g.fillStyle = color;
      circle(g, CX, ART_Y - 40, r * size * 0.92);
      g.fill();
    });
    g.restore();
  }

  function drawTrend(g, { card }, p, count) {
    const { weeks } = card;
    const values = weeks.map((w) => w.average);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const x = (i) => 130 + (i * 820) / (weeks.length - 1);
    const y = (v) => ART_Y + 220 - ((v - low) / (high - low || 1)) * 440;
    g.save();
    g.strokeStyle = 'rgba(143,184,255,0.16)';
    g.lineWidth = 2;
    for (let i = 0; i < 6; i += 1) {
      g.beginPath();
      g.moveTo(LEFT, ART_Y - 250 + i * 110);
      g.lineTo(W - LEFT, ART_Y - 250 + i * 110);
      g.stroke();
    }
    // Çizgi soldan sağa açılır; uçtaki nokta onu izler
    const reach = count * (weeks.length - 1);
    const points = values.slice(0, Math.floor(reach) + 1).map((v, i) => [x(i), y(v)]);
    const from = Math.floor(reach);
    if (from < weeks.length - 1) points.push([x(reach), y(mix(values[from], values[from + 1], reach - from))]);
    const [endX, endY] = points[points.length - 1];
    const line = new Path2D(`M${points.map((q) => q.join(',')).join('L')}`);
    const area = new Path2D(`M${points.map((q) => q.join(',')).join('L')}L${endX},${ART_Y + 330}L${x(0)},${ART_Y + 330}Z`);
    const fill = g.createLinearGradient(0, ART_Y - 220, 0, ART_Y + 330);
    fill.addColorStop(0, 'rgba(125,255,176,0.42)');
    fill.addColorStop(1, 'rgba(125,255,176,0)');
    g.globalAlpha = p;
    g.fillStyle = fill;
    g.fill(area);
    g.strokeStyle = '#7dffb0';
    g.lineWidth = 14;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.shadowColor = '#7dffb0';
    g.shadowBlur = 34;
    g.stroke(line);
    g.fillStyle = '#fff';
    circle(g, endX, endY, 20);
    g.fill();
    g.restore();
  }

  function drawDuels(g, { card }, p, count) {
    const slide = (1 - out(p, 4)) * 900;
    const arrow = (dir) => {
      g.save();
      g.translate(CX + dir * slide, ART_Y - 60 - slide * 0.6);
      g.scale(dir * 0.86, 0.86);
      g.rotate(0.72);
      g.shadowColor = 'rgba(0,0,0,0.6)';
      g.shadowBlur = 30;
      g.fillStyle = dir > 0 ? '#e6ecf8' : metal(g, 'gold', -400, 0, 400, 0);
      g.fill(new Path2D('M-400 -9H330V-34L420 0L330 34V9H-400Z'));
      g.fillStyle = dir > 0 ? '#1b63d6' : '#e01b36';
      g.fill(new Path2D('M-420 -8L-452 -74H-300L-250 -8ZM-420 8L-452 74H-300L-250 8Z'));
      g.restore();
    };
    arrow(-1);
    arrow(1);
    // Her düello bir çentik: kazanılan dolu, kaybedilen boş
    const total = Math.min(24, card.wins + card.losses);
    const wins = Math.round((card.wins / (card.wins + card.losses)) * total);
    const step = Math.min(64, 860 / total);
    for (let i = 0; i < Math.round(total * count); i += 1) {
      g.fillStyle = i < wins ? GOLD : 'rgba(196,208,228,0.28)';
      g.save();
      g.translate(CX - (total * step) / 2 + i * step, ART_Y + 212);
      g.transform(1, 0, -0.3, 1, 0, 0);
      g.fillRect(0, 0, step - 10, 44);
      g.restore();
    }
  }

  const ART = { belt: drawBelt, title: drawTitle, award: drawAward, trend: drawTrend, duels: drawDuels, arrows: (g, scene, p, count) => drawDots(g, scene, p, count) };

  // ==========================================================================
  // SAHNE
  // ==========================================================================
  /** Rekorda hedefin kendisi, diğer kartlarda aynı fotoğrafın bulanık ışığı */
  function drawBackdrop(g, scene, t) {
    const p = out(at(t, T.hit, 1.2));
    const { keyart, haze } = scene.assets;
    const isRecord = scene.card.kind === 'record';
    const zoom = mix(1.5, 1, p) + 0.012 * Math.max(0, t - T.hit);
    const w = (isRecord ? 1400 : 1700) * zoom;
    const h = w * 1.25;
    g.globalAlpha = p * (isRecord ? 1 : 0.5);
    if (isRecord) g.drawImage(keyart, CX - w * 0.44, ART_Y - h * 0.37, w, h);
    else g.drawImage(haze, CX - w / 2, H / 2 - h / 2, w, h);
    g.globalAlpha = 1;
    if (!isRecord) glow(g, CX, ART_Y, 760, scene.text.color, 0.34 * p);
    const shade = g.createLinearGradient(0, 0, 0, H);
    for (const [pos, alpha] of isRecord ? [[0, 0.72], [0.16, 0.12], [0.36, 0.1], [0.56, 0.93], [0.7, 1], [1, 1]] : [[0, 0.55], [0.3, 0.2], [0.62, 0.86], [1, 0.97]]) shade.addColorStop(pos, `rgba(5,9,20,${alpha})`);
    g.fillStyle = shade;
    g.fillRect(0, 0, W, H);
  }

  /** İlk saniye: hedef belirir, ok bırakılır ve altına saplanır */
  function drawShot(g, t) {
    const fade = 1 - at(t, T.hit, 0.2);
    if (!fade) return;
    const flight = at(t, T.release, T.hit - T.release);
    const punch = at(t, T.hit, 0.2);
    const size = 330 * (1 + 0.12 * at(t, 0, T.release) + 0.5 * flight ** 3 + 4 * punch);
    g.globalAlpha = fade;
    [['#f4f8ff', 1], ['#1b63d6', 0.78], ['#e01b36', 0.56], [GOLD, 0.32], ['#fff1a8', 0.1]].forEach(([color, r], i) => {
      const p = out(at(t, 0.08 + i * 0.13, 0.3), 4);
      g.globalAlpha = fade * p * mix(1, i > 2 ? 1 : 0.45, at(t, 0.8, 0.3));
      g.fillStyle = color;
      circle(g, CX, ART_Y, size * r * mix(1.5, 1, p));
      g.fill();
    });
    if (flight && !punch) {
      const near = 1 / (1 + 8 * flight);
      const x = mix(W * 0.72, CX, out(flight, 2));
      const y = mix(H * 0.98, ART_Y, out(flight, 2));
      g.globalAlpha = 1;
      g.strokeStyle = '#141b2d';
      g.lineCap = 'round';
      g.lineWidth = 74 * near + 4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(mix(x, CX, 0.7), mix(y, ART_Y, 0.7));
      g.stroke();
      g.save();
      g.translate(x, y);
      g.rotate(flight * 3);
      for (let i = 0; i < 3; i += 1) {
        g.rotate((Math.PI * 2) / 3);
        g.fillStyle = i ? '#e01b36' : '#fff';
        g.fill(new Path2D(`M${30 * near} ${-24 * near}L${270 * near} ${-130 * near}L${380 * near} ${-10 * near}L${30 * near} ${26 * near}Z`));
      }
      g.restore();
    }
    g.globalAlpha = 1;
  }

  function drawImpact(g, t, color) {
    const p = at(t, T.hit, 0.8);
    if (p && p < 1) {
      g.strokeStyle = color;
      for (const [far, width] of [[1500, 60], [1000, 26]]) {
        g.globalAlpha = (1 - p) * 0.8;
        g.lineWidth = width * (1 - p) + 1;
        circle(g, CX, ART_Y, 60 + far * out(p, 2));
        g.stroke();
      }
    }
    for (const [start, amount] of [[T.hit, 1], [T.landed, 0.45]]) {
      const age = t - start;
      if (age <= 0 || age > 2) continue;
      const y0 = start === T.hit ? ART_Y : 1060;
      g.fillStyle = color;
      for (const e of EMBERS) {
        const q = age / e.life;
        if (q >= 1) continue;
        g.globalAlpha = (1 - q) * amount;
        const far = e.far * out(q, 3);
        circle(g, CX + Math.cos(e.angle) * far, y0 + Math.sin(e.angle) * far + 160 * q * q, e.size * (1 - q * 0.6));
        g.fill();
      }
    }
    const flash = t >= T.hit ? 1 - at(t, T.hit, 0.28) : 0;
    g.globalAlpha = flash * 0.7;
    g.fillStyle = '#fff';
    g.fillRect(-40, -40, W + 80, H + 80);
    g.globalAlpha = 1;
  }

  /** Köşeleri kesik çerçeve; ışık çizgisi dolaşarak kapanır */
  function drawFrame(g, tier, t) {
    const p = out(at(t, T.frame, 1), 2);
    if (!p) return;
    const [a, b, c, d, cut] = [30, 30, W - 30, H - 30, 64];
    const path = new Path2D(`M${a + cut} ${b}H${c}V${d - cut}L${c - cut} ${d}H${a}V${b + cut}Z`);
    const length = 2 * (c - a + d - b) - 2 * cut * (2 - Math.SQRT2);
    const paint = metal(g, tier, 0, 0, W, H, (0.2 + t * 0.045) % 1);
    g.save();
    if (p < 1) g.setLineDash([length * p, length]);
    g.strokeStyle = paint;
    g.lineWidth = tier === 'silver' ? 10 : 16;
    g.shadowColor = TIERS[tier].stops[2];
    g.shadowBlur = tier === 'diamond' ? 46 : tier === 'gold' ? 26 : 0;
    g.stroke(path);
    g.restore();
    if (tier === 'silver') return;
    g.save();
    g.globalAlpha = 0.7 * p;
    g.strokeStyle = paint;
    g.lineWidth = 3;
    g.stroke(new Path2D(`M${a + cut + 14} ${b + 24}H${c - 24}V${d - cut - 14}L${c - cut - 14} ${d - 24}H${a + 24}V${b + cut + 14}Z`));
    g.restore();
    if (tier !== 'diamond' || p < 1) return;
    g.fillStyle = '#fff';
    for (const s of SPARKLES) {
      const bright = Math.max(0, Math.sin(t * 1.9 + s.phase * 2)) ** 2;
      const x = s.side === 0 ? a : s.side === 1 ? c : mix(a, c, s.along);
      const y = s.side === 2 ? b : s.side === 3 ? d : mix(b, d, s.along);
      const r = s.size * bright;
      g.globalAlpha = bright;
      g.beginPath();
      for (let i = 0; i < 8; i += 1) g.lineTo(x + Math.cos((i * Math.PI) / 4) * r * (i % 2 ? 0.16 : 1), y + Math.sin((i * Math.PI) / 4) * r * (i % 2 ? 0.16 : 1));
      g.fill();
    }
    g.globalAlpha = 1;
  }

  function drawTop(g, { card, assets }, t) {
    const p = out(at(t, T.hit + 0.3, 0.5));
    g.globalAlpha = p;
    g.drawImage(assets.logo, LEFT, 96, 300, 59);
    const q = back(at(t, T.tier, 0.45));
    if (t < T.tier) return void (g.globalAlpha = 1);
    const label = upper(TIERS[card.tier].name);
    g.font = font('italic 800', 50);
    const w = g.measureText(label).width + 76;
    g.save();
    g.translate(W - LEFT - w / 2, 126);
    g.scale(q, q);
    g.fillStyle = metal(g, card.tier, -w / 2, 0, w / 2, 0, (t * 0.06) % 1);
    g.fill(new Path2D(`M${-w / 2 + 18} -38H${w / 2}L${w / 2 - 18} 38H${-w / 2}Z`));
    write(g, label, 0, 18, 'italic 800', 50, '#0b0f18', { align: 'center' });
    g.restore();
    g.globalAlpha = 1;
  }

  function drawWords(g, scene, t) {
    const { text, name, kicker } = scene;
    const rise = (start) => {
      const p = out(at(t, start, 0.45), 4);
      g.globalAlpha = p;
      return (1 - p) * 70;
    };
    if (t > T.count) {
      const count = out(at(t, T.count, T.landed - T.count), 2.4);
      const isWord = typeof text.big === 'string';
      const bump = isWord ? mix(1.7, 1, out(at(t, T.count, 0.35), 4)) : 1 + 0.16 * (1 - at(t, T.landed, 0.3)) * (t >= T.landed ? 1 : 0);
      const paint = g.createLinearGradient(0, 860, 0, 1120);
      paint.addColorStop(0, '#fff');
      paint.addColorStop(1, text.color);
      g.save();
      g.globalAlpha = at(t, T.count, 0.2);
      g.translate(LEFT, 1090);
      g.scale(bump, bump);
      g.shadowColor = 'rgba(0,0,0,0.65)';
      g.shadowBlur = 34;
      const after = text.after ? 250 : 0;
      const width = write(g, isWord ? upper(text.big) : text.big(count), -6, 0, 'italic 800', isWord ? 250 : 330, paint, { max: TEXT_W - after });
      if (after) write(g, text.after, width + 20, 0, '700', 92, '#c4d0e4', { max: after });
      g.restore();
    }
    let y = rise(T.head);
    write(g, upper(text.head), LEFT, 1188 + y, 'italic 800', 88, text.color);
    y = rise(T.name);
    write(g, upperName(name), LEFT - 4, 1328 + y, 'italic 800', 132, '#fff');
    y = rise(T.fact);
    write(g, text.fact, LEFT, 1396 + y, '600', 46, '#dbe4f3');
    write(g, kicker, LEFT, 1454 + y, '600', 40, '#8d9cb6');
    g.globalAlpha = 1;
  }
  const upperName = (name) => name.toLocaleUpperCase('tr-TR'); // kişi adı çevrilmez

  /** Kulübün imzası ve karekod: okutan kulübün sayfasına gelir */
  function drawSignature(g, { assets, club }, t) {
    const p = out(at(t, T.sign, 0.6), 4);
    if (!p) return;
    g.save();
    g.globalAlpha = p;
    g.translate(0, (1 - p) * 60);
    g.fillStyle = 'rgba(143,184,255,0.3)';
    g.fillRect(LEFT, 1506, TEXT_W, 2);
    const max = assets.qr ? TEXT_W - 250 : TEXT_W;
    write(g, upper('Sen kaç atarsın?'), LEFT, 1618, 'italic 800', 84, '#fff', { max });
    write(g, club, LEFT, 1680, '700', 50, GOLD, { max });
    if (assets.qr) {
      write(g, 'Karekodu okut, hedefe geç', LEFT, 1738, '600', 40, '#c4d0e4', { max });
      g.fillStyle = '#fff';
      g.fillRect(W - LEFT - 216, 1534, 216, 216);
      g.imageSmoothingEnabled = false;
      g.drawImage(assets.qr, W - LEFT - 212, 1538, 208, 208);
      g.imageSmoothingEnabled = true;
    }
    g.restore();
  }

  /** @param {CanvasRenderingContext2D} g 1080x1920 ölçüsünde */
  function draw(g, scene, t) {
    const color = scene.text.color;
    g.globalAlpha = 1;
    g.fillStyle = NAVY;
    g.fillRect(0, 0, W, H);
    const p = at(t, T.hit, 0.7);
    const shakeAge = t - T.hit;
    g.save();
    if (shakeAge > 0 && shakeAge < 0.5) g.translate(Math.sin(t * 95) * 22 * (1 - shakeAge * 2), Math.cos(t * 80) * 16 * (1 - shakeAge * 2));
    if (p) {
      drawBackdrop(g, scene, t);
      rays(g, t, color, 0.15 * p);
      ART[scene.card.kind]?.(g, scene, p, out(at(t, T.count, T.landed - T.count), 2.4), t);
    }
    if (t < T.hit + 0.2) {
      glow(g, CX, ART_Y, 900, '#16305c', 0.9 * at(t, 0, 0.5) * (1 - p));
      drawShot(g, t);
    }
    g.fillStyle = color;
    for (const d of DUST) {
      g.globalAlpha = d.glow * at(t, 0.3, 1);
      circle(g, d.x, (d.y - t * d.speed + H * 2) % H, d.r);
      g.fill();
    }
    g.globalAlpha = 1;
    if (p) {
      drawTop(g, scene, t);
      drawWords(g, scene, t);
      drawSignature(g, scene, t);
      drawFrame(g, scene.card.tier, t);
    }
    // Kart tamamlanınca üstünden bir kez ışık geçer
    const sheen = at(t, T.sheen, 1.1);
    if (sheen && sheen < 1) {
      const x = mix(-700, W + 700, sheen);
      const light = g.createLinearGradient(x - 260, 0, x + 260, 180);
      light.addColorStop(0, 'rgba(255,255,255,0)');
      light.addColorStop(0.5, 'rgba(255,255,255,0.2)');
      light.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = light;
      g.fillRect(0, 0, W, H);
    }
    drawImpact(g, t, color);
    g.restore();
  }

  // ==========================================================================
  // HAZIRLIK
  // ==========================================================================
  let shared = null;

  async function loadQr() {
    const data = await (await fetch(window.Club.api('/api/qr?includeCode=false'))).json();
    return window.Poster.loadImage(data.qrDataUrl);
  }

  /** Bütün kartların ortak parçaları bir kez yüklenir; karekod gelmezse kart onsuz çizilir. */
  async function loadAssets() {
    const [keyart, logo, qr] = await Promise.all([
      window.Poster.loadImage('/img/keyart-portrait.webp'),
      window.Poster.loadImage('/img/okzar-logo.svg'),
      loadQr().catch(() => null),
      ...['italic 800', '700', '600'].map((s) => document.fonts.load(font(s, 40), 'ĞÜŞİÖÇğüşıöç')),
    ]);
    const haze = document.createElement('canvas');
    haze.width = 24;
    haze.height = 30;
    haze.getContext('2d').drawImage(keyart, 0, 0, 24, 30);
    return { keyart, haze, logo, qr };
  }

  function assets() {
    shared = shared || loadAssets();
    shared.then((a) => !a.qr && (shared = null), () => (shared = null));
    return shared;
  }

  /** @param {{ card, totals, name, kicker, club, disciplineName: (id: string) => string }} data */
  async function scene(data) {
    return { ...data, assets: await assets(), text: contentOf(data.card, data.disciplineName), dots: ['title', 'arrows'].includes(data.card.kind) ? dotsOf(data.totals.hits) : [] };
  }

  /** @returns {{ canvas: HTMLCanvasElement, paint: (scene: object, t: number) => void }} */
  function surface(width, canvas = document.createElement('canvas')) {
    canvas.width = width;
    canvas.height = (width * H) / W;
    const g = canvas.getContext('2d', { alpha: false });
    g.scale(width / W, width / W);
    return { canvas, paint: (s, t) => draw(g, s, t) };
  }

  async function still(s) {
    const { canvas, paint } = surface(W);
    paint(s, T.end);
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Görsel oluşturulamadı'))), 'image/jpeg', 0.93));
  }

  window.StoryCards = { T, TIERS, TITLES, contentOf, scene, surface, still };
})();
