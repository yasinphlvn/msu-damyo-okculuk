/* ==========================================================================
   OKZAR açılışı: tasarımcı imzası, nişan, bırakış, altına saplanma, logo. Ses imzası üç notadır
   (Re, Mi, La); her nota yay kirişi gibi çalınır ve slogandan bir kelimeyi getirir.
   draw() ve score() yalnızca zamana bağlıdır, bu yüzden görüntü ve ses kaymaz.
   ========================================================================== */
(function () {
  'use strict';

  const T = { rings: [0.12, 0.38, 0.64, 0.9], hush: 1.12, release: 1.3, hit: 1.62, reveal: 1.76, letters: [2.0, 2.08, 2.16, 2.24], words: [2.6, 2.94, 3.3], end: 5.2 };
  // Önce tasarımcının imzası: isim ikiye kesik gelir, kapanır, sonra yeniden açılıp OKZAR'a geçer
  const CREDIT = { streak: 0.1, slam: 0.42, first: 0.62, role: 0.95, sheen: 1.1, open: 1.95, end: 2.35 };
  const TOTAL = CREDIT.end + T.end;
  const GATE_MS = 3500; // dokunulmazsa sessiz başlar
  const NAVY = '#070d1c';
  const GOLD = '#ffc928';
  const RINGS = [['#ffffff', 1], ['#1b63d6', 0.78], ['#e01b36', 0.58], [GOLD, 0.34]];
  const WORDS = ['Aim.', 'Release.', 'Rule.'];

  // Harf ve ok çizimleri okzar-logo.svg ile aynıdır
  const LETTERS = [
    [112, 'M0 0H26V36L54 0H86L50 47L88 100H56L26 60V100H0Z'],
    [206, 'M0 0H82V24L36 76H82V100H0V76L46 24H0Z'],
    [292, 'M34 0H62L96 100H68L62 80H34L28 100H0ZM40 60H56L48 32Z'],
    [396, 'M0 0H54Q86 0 86 32Q86 54 66 61L90 100H60L40 64H26V100H0ZM26 22V43H50Q58 43 58 32.5Q58 22 50 22Z'],
  ].map(([x, d]) => [x, new Path2D(d)]);
  const ARROW = new Path2D('M54 50L72 41V47.5H488L500 36H530L518 50L530 64H500L488 52.5H72V59Z');
  const GAP = new Path2D('M46 50L77 34.5V43H130V57H77V65.5Z');
  const SKEW = -Math.tan((12 * Math.PI) / 180);

  const clamp = (v) => Math.min(1, Math.max(0, v));
  const at = (t, start, length) => clamp((t - start) / length);
  const out = (p, power = 3) => 1 - (1 - p) ** power;
  const mix = (a, b, p) => a + (b - a) * p;

  function seeded(seed) {
    return () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
  }
  const random = seeded(77);
  const STREAKS = Array.from({ length: 54 }, () => [random() * Math.PI * 2, 0.25 + random() * 0.7, 0.5 + random()]);
  const EMBERS = Array.from({ length: 70 }, () => [random() * Math.PI * 2, 0.15 + random() ** 2, 0.8 + random() * 1.7, 0.7 + random() * 1.7]);

  function circle(g, x, y, r) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
  }

  function drawArrowFromBehind(g, W, H, cx, cy, p) {
    const depth = 1 / (1 + 9 * p);
    const near = out(p, 2);
    const x = mix(W * 0.6, cx, near);
    const y = mix(H * 0.95, cy, near);
    const size = Math.min(W, H) * 0.7 * depth;
    g.strokeStyle = '#1a2133';
    g.lineCap = 'round';
    g.lineWidth = Math.max(3, size * 0.09);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(mix(x, cx, 0.75), mix(y, cy, 0.75));
    g.stroke();
    g.save();
    g.translate(x, y);
    g.rotate(p * 2.4);
    for (let i = 0; i < 3; i++) {
      g.rotate((Math.PI * 2) / 3);
      g.fillStyle = i ? '#e01b36' : '#ffffff';
      g.beginPath();
      g.moveTo(size * 0.06, -size * 0.05);
      g.lineTo(size * 0.5, -size * 0.24);
      g.lineTo(size * 0.72, -size * 0.02);
      g.lineTo(size * 0.06, size * 0.05);
      g.fill();
    }
    g.fillStyle = GOLD;
    circle(g, 0, 0, size * 0.1);
    g.fill();
    g.restore();
  }

  function drawShot(g, W, H, t) {
    const cx = W / 2;
    const cy = H * 0.44;
    const diag = Math.hypot(W, H);
    const flight = at(t, T.release, T.hit - T.release);
    const punch = at(t, T.hit, T.reveal - T.hit);
    const base = Math.min(W * 0.36, H * 0.27) * (1 + 0.16 * at(t, 0, T.release));
    const fill = (diag * 0.62) / (base * 0.34);
    const R = base * (1 + 0.7 * flight ** 3) * (fill / 1.7) ** (punch ** 1.6);
    const calm = 1 - at(t, 0, T.hush);
    const swayX = Math.sin(t * 5.1) * 9 * calm;
    const swayY = Math.cos(t * 3.7) * 7 * calm;
    const shake = punch ? Math.sin(t * 190) * 9 * (1 - punch) : 0;
    const x = cx + swayX + shake;
    const y = cy + swayY;

    // Uzaktaki ışık
    const back = g.createRadialGradient(x, y, 0, x, y, diag * 0.55);
    back.addColorStop(0, '#16305c');
    back.addColorStop(1, NAVY);
    g.globalAlpha = 0.9 * at(t, 0, 0.6);
    g.fillStyle = back;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;

    // Hedef halka halka kurulur
    RINGS.forEach(([color, r], i) => {
      const p = at(t, T.rings[i], 0.26);
      if (!p) return;
      g.globalAlpha = p;
      g.fillStyle = color;
      circle(g, x, y, R * r * mix(1.5, 1, out(p, 4)));
      g.fill();
      if (p === 1) {
        g.globalAlpha = 0.22;
        g.strokeStyle = '#050914';
        g.lineWidth = Math.max(1, R * 0.007);
        circle(g, x, y, R * (r + (RINGS[i + 1]?.[1] ?? 0)) * 0.5);
        g.stroke();
      }
      const ping = at(t, T.rings[i] + 0.12, 0.4);
      if (ping && ping < 1) {
        g.globalAlpha = 0.7 * (1 - ping);
        g.strokeStyle = color;
        g.lineWidth = 2;
        circle(g, x, y, R * r * (1 + ping * 0.5));
        g.stroke();
      }
    });
    g.globalAlpha = 1;
    const light = g.createRadialGradient(x - R * 0.4, y - R * 0.5, 0, x, y, R * 1.05);
    light.addColorStop(0, 'rgba(255,255,255,0.22)');
    light.addColorStop(0.5, 'rgba(5,9,20,0.05)');
    light.addColorStop(1, 'rgba(5,9,20,0.6)');
    g.fillStyle = light;
    circle(g, x, y, R * at(t, T.rings[0], 0.26) * 1.01);
    g.fill();

    // Nefes tutulur: altın dışında her şey kararır
    const focus = out(at(t, 0.75, T.hush - 0.75), 2) * (1 - flight * 0.75) * (1 - punch);
    if (focus) {
      const dark = g.createRadialGradient(x, y, R * 0.3, x, y, R * 1.05);
      dark.addColorStop(0, 'rgba(4,7,16,0)');
      dark.addColorStop(1, `rgba(4,7,16,${0.86 * focus})`);
      g.fillStyle = dark;
      g.fillRect(0, 0, W, H);
    }

    // Nişangâh
    const aim = at(t, 0.2, T.hush - 0.2);
    if (aim && !flight) {
      const r = R * mix(1.75, 0.42, out(aim, 3));
      g.save();
      g.translate(x - swayX * 2.2, y - swayY * 2.2);
      g.globalAlpha = Math.min(1, aim * 4);
      g.strokeStyle = GOLD;
      g.lineWidth = 2;
      circle(g, 0, 0, r);
      g.stroke();
      for (let i = 0; i < 4; i++) {
        g.beginPath();
        g.moveTo(r * 0.82, 0);
        g.lineTo(r * 1.28, 0);
        g.stroke();
        g.rotate(Math.PI / 2);
      }
      g.restore();
    }

    if (flight) {
      g.strokeStyle = '#ffffff';
      g.lineCap = 'round';
      for (const [angle, start, speed] of STREAKS) {
        const r0 = diag * (0.05 + start * 0.4) * (1 + flight * speed);
        g.globalAlpha = 0.8 * flight * (1 - punch);
        g.lineWidth = 1 + speed;
        g.beginPath();
        g.moveTo(x + Math.cos(angle) * r0, y + Math.sin(angle) * r0);
        g.lineTo(x + Math.cos(angle) * r0 * (1 + 0.35 * flight), y + Math.sin(angle) * r0 * (1 + 0.35 * flight));
        g.stroke();
      }
      g.globalAlpha = 1;
      if (!punch) drawArrowFromBehind(g, W, H, x, y, flight);
    }
    if (punch) {
      g.globalAlpha = Math.max(0.85 * (1 - punch * 2.5), punch ** 3);
      g.fillStyle = punch < 0.4 ? '#fff6d8' : GOLD;
      g.fillRect(0, 0, W, H);
      g.globalAlpha = 1;
    }
  }

  function drawLogo(g, scratch, W, H, t, dpr, art) {
    const diag = Math.hypot(W, H);
    const width = Math.min(W * 0.88, H * 1.1, 760);
    const u = width / 535;
    const beat = WORDS.reduce((sum, _, i) => sum + (t > T.words[i] ? Math.exp((T.words[i] - t) * 9) * (i === 2 ? 0.03 : 0.014) : 0), 0);
    const e = out(at(t, T.reveal, 0.66), 4);
    const zoom = ((diag * 0.62) / (17 * u)) ** (1 - e) * (1 + 0.012 * Math.max(0, t - 2.4)) * (1 + beat);
    const cy = H * 0.46;
    const jolt = Math.exp((T.reveal - t) * 7) * 10;
    const ax = mix(W / 2, W / 2 - 215 * u, e) + Math.sin(t * 150) * jolt;
    const ay = mix(H * 0.44, cy, e) + Math.cos(t * 130) * jolt * 0.6;

    g.fillStyle = NAVY;
    g.fillRect(0, 0, W, H);
    if (art?.naturalWidth) {
      const k = Math.max(W / art.naturalWidth, H / art.naturalHeight) * (1.25 - 0.04 * (t - T.reveal));
      g.globalAlpha = 0.3 * at(t, 1.9, 0.9);
      g.drawImage(art, (W - art.naturalWidth * k) / 2, (H - art.naturalHeight * k) / 2, art.naturalWidth * k, art.naturalHeight * k);
      g.globalAlpha = 1;
      const shade = g.createLinearGradient(0, 0, 0, H);
      shade.addColorStop(0, 'rgba(7,13,28,0.2)');
      shade.addColorStop(0.42, 'rgba(7,13,28,0.88)');
      shade.addColorStop(0.6, NAVY);
      g.fillStyle = shade;
      g.fillRect(0, 0, W, H);
    }
    const glow = g.createRadialGradient(ax, ay, 0, ax, ay, width * 0.75);
    glow.addColorStop(0, `rgba(255,201,40,${Math.min(0.6, 0.16 + beat * 9)})`);
    glow.addColorStop(0.35, 'rgba(27,99,214,0.16)');
    glow.addColorStop(1, 'rgba(27,99,214,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);

    // Şok dalgaları: isabet ve üç nota
    [[T.reveal + 0.05, 1.4], [T.words[0], 0.5], [T.words[1], 0.5], [T.words[2], 1.1]].forEach(([start, reach]) => {
      const p = at(t, start, 0.9);
      if (!p || p === 1) return;
      g.globalAlpha = 0.55 * (1 - p) ** 2;
      g.strokeStyle = GOLD;
      g.lineWidth = 1 + 7 * (1 - p);
      circle(g, ax, ay, 50 * u + out(p) * width * reach);
      g.stroke();
    });
    g.globalAlpha = 1;

    const logoSpace = (c, tilt = 0) => {
      c.translate(ax, ay);
      c.rotate(tilt);
      c.scale(u * zoom, u * zoom);
      c.transform(1, 0, SKEW, 1, 0, 0);
      c.translate(-50, -50);
    };
    const s = scratch.getContext('2d');
    s.setTransform(dpr, 0, 0, dpr, 0, 0);
    s.clearRect(0, 0, W, H);
    s.save();
    logoSpace(s);
    for (const [color, r] of RINGS) {
      s.fillStyle = color;
      circle(s, 50, 50, r * 50);
      s.fill();
    }
    LETTERS.forEach(([x, path], i) => {
      const p = at(t, T.letters[i], 0.17);
      if (!p) return;
      const k = mix(1.7, 1, out(p, 3));
      s.save();
      s.globalAlpha = p;
      s.translate(x + 44, 50);
      s.scale(k, k);
      s.translate(-44, -50);
      s.fillStyle = '#ffffff';
      s.fill(path, 'evenodd');
      s.globalAlpha = p * (1 - at(t, T.letters[i] + 0.1, 0.35));
      s.fillStyle = GOLD;
      s.fill(path, 'evenodd');
      s.restore();
    });
    const sheen = at(t, 2.42, 0.6);
    if (sheen && sheen < 1) {
      const sx = mix(-60, 560, sheen);
      const band = s.createLinearGradient(sx - 45, 0, sx + 45, 0);
      band.addColorStop(0, 'rgba(255,214,90,0)');
      band.addColorStop(0.5, 'rgba(255,214,90,0.95)');
      band.addColorStop(1, 'rgba(255,214,90,0)');
      s.globalCompositeOperation = 'source-atop';
      s.fillStyle = band;
      s.fillRect(sx - 45, 0, 90, 100);
    }
    s.globalCompositeOperation = 'destination-out';
    s.fillStyle = '#000';
    s.fill(GAP);
    s.fillRect(100, 43, 450, 14);
    s.restore();
    g.drawImage(scratch, 0, 0, W, H);

    g.save();
    logoSpace(g, 0.007 * Math.sin(t * 75) * Math.exp((T.reveal - t) * 4));
    g.fillStyle = GOLD;
    g.fill(ARROW);
    g.restore();

    const life = t - T.reveal;
    for (const [angle, speed, size, span] of EMBERS) {
      const p = life / span;
      if (p >= 1) continue;
      const reach = out(p, 3) * speed * diag * 0.42;
      g.globalAlpha = (1 - p) ** 1.5;
      g.fillStyle = size > 1.8 ? '#fff3c4' : GOLD;
      circle(g, ax + Math.cos(angle) * reach, ay + Math.sin(angle) * reach + 60 * p * p, size);
      g.fill();
    }

    const px = Math.min(width * 0.115, 60);
    g.font = `italic 700 ${px}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    g.textAlign = 'left';
    const space = px * 0.32;
    const widths = WORDS.map((word) => g.measureText(word).width);
    let wx = W / 2 - (widths.reduce((a, b) => a + b, 0) + space * 2) / 2;
    WORDS.forEach((word, i) => {
      const p = at(t, T.words[i], 0.16);
      if (p) {
        const k = mix(1.6, 1, out(p, 3));
        g.save();
        g.globalAlpha = p;
        g.translate(wx + widths[i] / 2, cy + 50 * u + px * 1.45);
        g.scale(k, k);
        g.fillStyle = i === 2 ? GOLD : '#ffffff';
        g.fillText(word, -widths[i] / 2, 0);
        g.restore();
      }
      wx += widths[i] + space;
    });

    const flash = (1 - at(t, T.reveal, 0.22)) ** 2.5;
    if (flash) {
      g.globalAlpha = flash;
      g.fillStyle = GOLD;
      g.fillRect(0, 0, W, H);
    }
    g.globalAlpha = 1;
  }

  /** Kesik çizgisinin üstünü veya altını çizilebilir alan yapar. */
  function clipHalf(g, W, H, cy, isTop) {
    const lean = W * 0.045;
    g.beginPath();
    g.moveTo(-W, cy + lean * 3);
    g.lineTo(W * 2, cy - lean * 3);
    g.lineTo(W * 2, isTop ? -H : H * 2);
    g.lineTo(-W, isTop ? -H : H * 2);
    g.clip();
  }

  function drawCredit(g, W, H, t) {
    const cy = H * 0.46;
    const px = Math.min(W * 0.3, H * 0.34, 290);
    const hit = at(t, CREDIT.slam, 0.12);
    const jolt = t > CREDIT.slam ? Math.exp((CREDIT.slam - t) * 11) * px * 0.09 : 0;
    const open = at(t, CREDIT.open, CREDIT.end - CREDIT.open) ** 2.2;
    const drift = 1 + 0.045 * at(t, CREDIT.slam, CREDIT.open - CREDIT.slam);
    const zoom = drift + open * 1.6;
    g.fillStyle = '#04060c';
    g.fillRect(0, 0, W, H);

    // Arkadaki kırmızı levha kesik çizgisiyle aynı eğimde gelir
    const slab = out(at(t, CREDIT.slam - 0.14, 0.34), 4);
    if (slab) {
      g.save();
      g.translate(W / 2, cy);
      g.scale(zoom, zoom);
      g.rotate(-Math.atan(0.09));
      const paint = g.createLinearGradient(-W, 0, W, 0);
      paint.addColorStop(0, '#6d0618');
      paint.addColorStop(0.55, '#e01b36');
      paint.addColorStop(1, '#8d0a20');
      g.fillStyle = paint;
      g.fillRect(-W * 1.6 + W * 3.2 * (1 - slab), 0, W * 3.2, px * 0.62);
      g.fillStyle = GOLD;
      g.fillRect(-W * 1.6 - W * 3.2 * (1 - slab), px * 0.62, W * 3.2, Math.max(2, px * 0.022));
      g.restore();
    }

    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    for (const isTop of [true, false]) {
      const side = isTop ? -1 : 1;
      g.save();
      g.translate(0, side * open * H * 0.75);
      clipHalf(g, W, H, cy, isTop);
      g.translate(W / 2 + side * (1 - hit) ** 2 * W * 1.3 + Math.sin(t * 170) * jolt, cy + Math.cos(t * 140) * jolt * 0.5);
      g.scale(zoom, zoom);
      g.globalAlpha = Math.min(1, hit * 3);
      g.font = `italic 800 ${px}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      g.fillStyle = '#ffffff';
      g.fillText('GÖKŞİN', 0, px * 0.36);
      const sheen = at(t, CREDIT.sheen, 0.5);
      if (sheen && sheen < 1) {
        const x = mix(-px * 1.9, px * 1.9, sheen);
        const band = g.createLinearGradient(x - px * 0.25, 0, x + px * 0.25, px * 0.1);
        band.addColorStop(0, 'rgba(255,201,40,0)');
        band.addColorStop(0.5, GOLD);
        band.addColorStop(1, 'rgba(255,201,40,0)');
        g.fillStyle = band;
        g.fillText('GÖKŞİN', 0, px * 0.36);
      }
      g.restore();
    }

    // Kesik: önce ışık gibi geçer, sonra ince bir çizgi olarak kalır
    const streak = at(t, CREDIT.streak, CREDIT.slam - CREDIT.streak);
    if (streak && !open) {
      g.save();
      g.translate(W / 2, cy);
      g.rotate(-Math.atan(0.09));
      const x = mix(-W, W, streak ** 2);
      g.fillStyle = streak < 1 ? '#ffffff' : '#04060c';
      if (streak < 1) g.fillRect(x - W * 0.5, -1.5, W * 0.5, 3);
      else g.fillRect(-W, -Math.max(1.5, px * 0.012), W * 2, Math.max(3, px * 0.024));
      g.restore();
    }

    const words = [
      ['DR. YASİN', CREDIT.first, 'right', -1, -px * 0.56, px * 0.27, 700, '#ffffff'],
      [window.I18n.lang === 'en' ? 'DESIGNED BY' : 'TASARIM', CREDIT.role, 'left', 1, px * 0.93, px * 0.17, 600, GOLD],
    ];
    const half = px * 1.2;
    for (const [text, start, from, side, y, size, weight, color] of words) {
      const p = out(at(t, start, 0.24), 4);
      if (!p || open) continue;
      g.save();
      g.globalAlpha = p;
      g.translate(W / 2, cy + y);
      g.scale(drift, drift);
      g.font = `italic ${weight} ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      g.textAlign = from === 'right' ? 'left' : 'right';
      g.fillStyle = color;
      g.fillText(text, side * half + side * (1 - p) * W * 0.4, 0);
      g.restore();
    }

    const flash = t >= CREDIT.slam ? (1 - at(t, CREDIT.slam, 0.2)) ** 2 : 0;
    g.globalAlpha = Math.max(flash * 0.9, at(t, CREDIT.end - 0.12, 0.12));
    g.fillStyle = t < CREDIT.open ? '#ffffff' : NAVY;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;
  }

  /** Dokunma beklenirken: nabız gibi atan altın nokta */
  function drawGate(g, W, H, t) {
    const x = W / 2;
    const y = H * 0.44;
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.6);
    const glow = g.createRadialGradient(x, y, 0, x, y, 150);
    glow.addColorStop(0, `rgba(255,201,40,${0.22 + 0.16 * pulse})`);
    glow.addColorStop(1, 'rgba(255,201,40,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);
    g.fillStyle = GOLD;
    circle(g, x, y, 15 + 3 * pulse);
    g.fill();
    const wave = (t * 0.75) % 1;
    g.globalAlpha = (1 - wave) * 0.8;
    g.strokeStyle = GOLD;
    g.lineWidth = 2;
    circle(g, x, y, 24 + wave * 76);
    g.stroke();
    g.globalAlpha = 1;
  }

  function draw(canvas, scratch, W, H, dpr, t, { gate = false, art = null } = {}) {
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = NAVY;
    g.fillRect(0, 0, W, H);
    const main = t - CREDIT.end;
    if (gate) drawGate(g, W, H, t);
    else if (main < 0) drawCredit(g, W, H, t);
    else if (main < T.reveal) drawShot(g, W, H, main);
    else drawLogo(g, scratch, W, H, main, dpr, art);
  }

  // ==========================================================================
  // SES
  // ==========================================================================

  /** Karplus-Strong: gerilmiş kirişin çekilip bırakılması */
  function stringBuffer(ctx, freq, seconds, damping) {
    const rate = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, Math.round(rate * seconds), rate);
    const data = buffer.getChannelData(0);
    const period = Math.round(rate / freq);
    const noise = seeded(Math.round(freq * 10));
    for (let i = 0; i < data.length; i++) {
      data[i] = i < period ? noise() * 2 - 1 : damping * 0.5 * (data[i - period] + data[i - period - 1 < 0 ? 0 : i - period - 1]);
    }
    const fade = Math.round(rate * 0.05);
    for (let i = 0; i < fade; i++) data[data.length - 1 - i] *= i / fade;
    return buffer;
  }

  function noiseBuffer(ctx, seconds, decay = 0) {
    const buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const noise = seeded(4242);
    for (let i = 0; i < data.length; i++) data[i] = (noise() * 2 - 1) * (decay ? (1 - i / data.length) ** decay : 1);
    return buffer;
  }

  /** Açılışın bütün sesini başlangıç anına göre sıraya koyar; ana ses düğümünü döndürür. */
  function score(ctx, startAt) {
    const t0 = startAt + CREDIT.end;
    const master = ctx.createGain();
    master.gain.value = 0.62;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    limiter.connect(master);
    master.connect(ctx.destination);
    const hall = ctx.createConvolver();
    hall.buffer = noiseBuffer(ctx, 2.2, 3.5);
    const wet = ctx.createGain();
    wet.gain.value = 0.5;
    hall.connect(wet);
    wet.connect(limiter);

    /** points: [saniye, düzey] */
    const envelope = (points, send = 0) => {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, startAt);
      points.forEach(([time, level], i) => {
        if (i === 0) gain.gain.setValueAtTime(Math.max(level, 0.0001), t0 + time);
        else gain.gain.exponentialRampToValueAtTime(Math.max(level, 0.0001), t0 + time);
      });
      gain.connect(limiter);
      if (send) {
        const bus = ctx.createGain();
        bus.gain.value = send;
        gain.connect(bus);
        bus.connect(hall);
      }
      return gain;
    };
    const tone = (type, freqs, points, { send, cutoff } = {}) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      freqs.forEach(([time, f], i) => (i ? osc.frequency.exponentialRampToValueAtTime(f, t0 + time) : osc.frequency.setValueAtTime(f, t0 + time)));
      let node = osc;
      if (cutoff) {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        cutoff.forEach(([time, f], i) => (i ? filter.frequency.exponentialRampToValueAtTime(f, t0 + time) : filter.frequency.setValueAtTime(f, t0 + time)));
        node = osc.connect(filter);
      }
      node.connect(envelope(points, send));
      osc.start(t0 + points[0][0]);
      osc.stop(t0 + points.at(-1)[0] + 0.02);
    };
    const air = noiseBuffer(ctx, 1.5);
    const hiss = (type, q, freqs, points, send) => {
      const source = ctx.createBufferSource();
      source.buffer = air;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.Q.value = q;
      freqs.forEach(([time, f], i) => (i ? filter.frequency.exponentialRampToValueAtTime(f, t0 + time) : filter.frequency.setValueAtTime(f, t0 + time)));
      source.connect(filter);
      filter.connect(envelope(points, send));
      source.start(t0 + points[0][0]);
      source.stop(t0 + points.at(-1)[0] + 0.02);
    };
    const pluck = (time, freq, seconds, level, damping, send) => {
      const source = ctx.createBufferSource();
      source.buffer = stringBuffer(ctx, freq, seconds, damping);
      const gain = envelope([[time, level], [time + seconds, level * 0.9]], send);
      source.connect(gain);
      source.start(t0 + time);
    };

    // Tasarımcı imzası: kesik geçer, iki yarı çarpışır, yeniden açılır (zamanlar OKZAR'ın başına göre eksi)
    const c = Object.fromEntries(Object.entries(CREDIT).map(([name, time]) => [name, time - CREDIT.end]));
    hiss('bandpass', 2.5, [[c.streak, 700], [c.slam, 7500]], [[c.streak, 0.01], [c.slam - 0.02, 0.55], [c.slam + 0.03, 0.0001]], 0.2);
    tone('sine', [[c.slam, 170], [c.slam + 0.5, 34]], [[c.slam, 0.0001], [c.slam + 0.004, 1], [c.slam + 0.9, 0.0001]]);
    tone('square', [[c.slam, 740], [c.slam + 0.09, 90]], [[c.slam, 0.0001], [c.slam + 0.003, 0.3], [c.slam + 0.12, 0.0001]], { send: 0.6, cutoff: [[c.slam, 5000], [c.slam + 0.1, 400]] });
    hiss('highpass', 0.8, [[c.slam, 2500]], [[c.slam, 0.7], [c.slam + 0.28, 0.0001]], 0.8);
    [73.42, 110, 146.83].forEach((freq) => tone('sawtooth', [[c.slam, freq], [c.open, freq * 0.995]], [[c.slam, 0.0001], [c.slam + 0.02, 0.14], [c.open, 0.03], [c.end, 0.0001]], { cutoff: [[c.slam, 3200], [c.open, 260]], send: 0.4 }));
    [c.first, c.role].forEach((time) => hiss('bandpass', 3, [[time, 1800], [time + 0.1, 4200]], [[time, 0.22], [time + 0.12, 0.0001]], 0.3));
    hiss('bandpass', 1.4, [[c.open, 300], [c.end, 3800]], [[c.open, 0.01], [c.end - 0.05, 0.5], [c.end + 0.04, 0.0001]], 0.3);

    // Nişan: yay gerilir, her halkada kısa bir vuruş, kalp atışı
    tone('sawtooth', [[0, 62], [T.hush, 124]], [[0, 0.001], [0.9, 0.11], [T.hush, 0.0001]], { cutoff: [[0, 180], [T.hush, 1100]] });
    hiss('bandpass', 9, [[0, 260], [T.hush, 1300]], [[0, 0.001], [1.0, 0.16], [T.hush, 0.0001]]);
    T.rings.forEach((time, i) => {
      tone('triangle', [[time, 440 * 1.125 ** i]], [[time, 0.0001], [time + 0.006, 0.12], [time + 0.22, 0.0001]], { send: 0.5 });
      hiss('highpass', 1, [[time, 5000]], [[time, 0.12], [time + 0.04, 0.0001]]);
    });
    [0.12, 0.64].forEach((time) => tone('sine', [[time, 110], [time + 0.14, 48]], [[time, 0.0001], [time + 0.01, 0.5], [time + 0.2, 0.0001]]));

    // Bırakış ve uçuş (öncesinde 0,18 saniyelik sessizlik)
    pluck(T.release, 98, 0.5, 0.75, 0.985, 0.2);
    hiss('bandpass', 1.6, [[T.release, 500], [T.hit, 5200]], [[T.release, 0.05], [T.hit - 0.02, 0.75], [T.hit + 0.05, 0.0001]], 0.2);

    // İsabet
    tone('sine', [[T.hit, 190], [T.hit + 0.35, 41]], [[T.hit, 0.0001], [T.hit + 0.004, 1], [T.hit + 0.75, 0.0001]]);
    tone('triangle', [[T.hit, 420], [T.hit + 0.1, 120]], [[T.hit, 0.0001], [T.hit + 0.003, 0.7], [T.hit + 0.16, 0.0001]], { send: 0.5 });
    hiss('lowpass', 0.7, [[T.hit, 7000], [T.hit + 0.3, 300]], [[T.hit, 0.9], [T.hit + 0.35, 0.0001]], 0.7);

    // Harfler
    T.letters.forEach((time, i) => {
      tone('sine', [[time, 230 - i * 22], [time + 0.08, 70]], [[time, 0.0001], [time + 0.003, 0.42], [time + 0.13, 0.0001]]);
      hiss('bandpass', 2, [[time, 2400]], [[time, 0.32], [time + 0.05, 0.0001]], 0.2);
    });
    hiss('bandpass', 3, [[2.24, 900], [T.words[0], 6000]], [[2.24, 0.002], [T.words[0] - 0.02, 0.16], [T.words[0] + 0.03, 0.0001]], 0.3);

    // İmza: Re, Mi, La
    [[146.83, 293.66], [164.81, 329.63], [110, 220, 329.63, 440, 493.88]].forEach((notes, i) => {
      const time = T.words[i];
      const last = i === 2;
      const length = last ? 1.9 : 0.5;
      notes.forEach((freq, n) => {
        pluck(time + (last ? n * 0.012 : 0), freq, last ? 1.9 : 0.8, last ? 0.32 : 0.5, 0.996, 0.45);
        tone('sawtooth', [[time, freq]], [[time, 0.0001], [time + 0.03, last ? 0.085 : 0.12], [time + length, 0.0001]], { cutoff: [[time, 400], [time + 0.08, 2600], [time + length, 350]], send: 0.4 });
      });
      tone('sine', [[time, notes[0]], [time + 0.3, notes[0] / 2]], [[time, 0.0001], [time + 0.006, last ? 0.7 : 0.4], [time + (last ? 1.2 : 0.35), 0.0001]]);
      tone('sine', [[time, notes.at(-1) * 2]], [[time, 0.0001], [time + 0.004, 0.14], [time + length, 0.0001]], { send: 0.7 });
    });
    return master;
  }

  // ==========================================================================
  // OYNATICI
  // ==========================================================================
  let session = null;

  function stop() {
    if (!session) return;
    cancelAnimationFrame(session.frame);
    clearTimeout(session.gateTimer);
    session.overlay.removeEventListener('click', session.onTap);
    session.overlay.classList.remove('waiting');
    if (session.sound) {
      const { ctx, master } = session.sound;
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
      setTimeout(() => master.disconnect(), 900);
    }
    session = null;
  }

  /**
   * @param {{ gate: boolean, onEnd: () => void }} options gate: ses için dokunma beklenir;
   *   false ise açılış hemen başlar (kullanıcının dokunuşuyla çağrıldıysa sesli).
   */
  function play({ gate, onEnd }) {
    stop();
    const overlay = document.getElementById('brand-intro');
    const canvas = document.getElementById('intro-canvas');
    const scratch = document.createElement('canvas');
    const art = new Image();
    art.src = '/img/keyart-portrait.webp';
    for (const weight of [600, 700, 800]) document.fonts.load(`italic ${weight} 40px "Barlow Condensed"`, 'GÖKŞİN').catch(() => {});
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const me = { overlay, frame: 0, gateTimer: 0, onTap: null, sound: null };
    session = me;
    let startedAt = performance.now();
    let waiting = false;

    const tick = () => {
      if (session !== me) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = overlay.clientWidth;
      const H = overlay.clientHeight;
      for (const c of [canvas, scratch]) {
        if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
          c.width = Math.round(W * dpr);
          c.height = Math.round(H * dpr);
        }
      }
      const t = Math.max(0, (performance.now() - startedAt) / 1000);
      draw(canvas, scratch, W, H, dpr, still ? TOTAL - 0.4 : t, { gate: waiting, art });
      if (!waiting && t >= (still ? 1.8 : TOTAL)) {
        session = null;
        onEnd();
        return;
      }
      me.frame = requestAnimationFrame(tick);
    };

    const begin = (sound) => {
      clearTimeout(me.gateTimer);
      overlay.removeEventListener('click', me.onTap);
      overlay.classList.remove('waiting');
      waiting = false;
      startedAt = performance.now();
      const ctx = sound && !still ? window.ArcherySound.ensureContext() : null;
      if (!ctx) return;
      const schedule = () => {
        if (session !== me || me.sound) return;
        // Sesin hazırlanması yavaş telefonda sürebilir; görüntü sesin gerçek başlangıcına göre ayarlanır
        const t0 = ctx.currentTime + 0.25;
        me.sound = { ctx, master: score(ctx, t0) };
        startedAt = performance.now() + (t0 - ctx.currentTime + (ctx.outputLatency || ctx.baseLatency || 0)) * 1000;
      };
      if (ctx.state === 'running') schedule();
      else ctx.resume().then(() => performance.now() - startedAt < 500 && schedule()).catch(() => {});
    };

    if (gate && !still && !window.ArcherySound.muted) {
      waiting = true;
      overlay.classList.add('waiting');
      me.onTap = () => begin(true);
      overlay.addEventListener('click', me.onTap);
      me.gateTimer = setTimeout(() => begin(false), GATE_MS);
    } else {
      begin(!gate);
    }
    tick();
  }

  window.BrandIntro = { play, stop, draw, score, T, TOTAL };
})();
