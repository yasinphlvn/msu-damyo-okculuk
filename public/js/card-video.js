/* ==========================================================================
   Paylaşım kartının videosu: telefonun kendi kodlayıcısıyla (WebCodecs) kare
   kare hazırlanır, sunucuya bir şey gitmez. Desteklemeyen telefonda video
   düğmesi hiç çıkmaz, görsel paylaşılır.
   ========================================================================== */

(function () {
  'use strict';

  const FPS = 30;
  const RATE = 48000;
  const SLOW_FRAME_MS = 110; // 1080p'de kare bundan uzun sürerse 720p'ye inilir
  const PROBE_FRAMES = 12;
  const MAX_QUEUE = 4;
  const SIZES = [
    { width: 1080, height: 1920, bitrate: 7000000, codecs: ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'] },
    { width: 720, height: 1280, bitrate: 4000000, codecs: ['avc1.64001f', 'avc1.4d001f', 'avc1.42e01f'] },
  ];
  const AUDIO = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 1, bitrate: 128000 };

  async function configFor({ codecs, ...size }) {
    for (const codec of codecs) {
      const config = { ...size, codec, framerate: FPS, avc: { format: 'avc' } };
      const { supported } = await VideoEncoder.isConfigSupported(config).catch(() => ({}));
      if (supported) return config;
    }
    return null;
  }

  let configs = null;
  /** @returns {Promise<object[]>} bu telefonun kodlayabildiği boyutlar, büyükten küçüğe */
  function supported() {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return Promise.resolve([]);
    configs = configs || Promise.all(SIZES.map(configFor)).then((list) => list.filter(Boolean));
    return configs;
  }

  // ==========================================================================
  // SES: gerilim, bırakış, saplanma, sayma, isim vuruşu, Re-Mi-La imzası
  // ==========================================================================
  function soundtrack(T) {
    const ctx = new OfflineAudioContext(1, Math.ceil(T.end * RATE), RATE);
    const master = ctx.createDynamicsCompressor();
    const level = ctx.createGain();
    level.gain.value = 0.9;
    master.connect(level).connect(ctx.destination);
    const noise = ctx.createBuffer(1, RATE * 2, RATE);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;

    const envelope = (start, peak, length, attack = 0.004) => {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(peak, start + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, start + length);
      g.connect(master);
      return g;
    };
    const tone = (start, from, to, length, peak, type = 'sine', attack) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(from, start);
      osc.frequency.exponentialRampToValueAtTime(to, start + length);
      osc.connect(envelope(start, peak, length, attack));
      osc.start(start);
      osc.stop(start + length);
    };
    const air = (start, from, to, length, peak, attack = 0.02) => {
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      src.buffer = noise;
      src.loop = true;
      filter.type = 'bandpass';
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(from, start);
      filter.frequency.exponentialRampToValueAtTime(to, start + length);
      src.connect(filter).connect(envelope(start, peak, length, attack));
      src.start(start);
      src.stop(start + length);
    };
    const boom = (start, peak) => {
      tone(start, 130, 34, 0.9, peak, 'sine');
      air(start, 2400, 200, 0.35, peak * 0.6, 0.003);
    };

    air(0, 180, 1500, T.release, 0.16, T.release * 0.9);
    tone(0, 55, 110, T.release, 0.22, 'sawtooth', T.release * 0.9);
    tone(T.release, 210, 80, 0.16, 0.4, 'sawtooth');
    air(T.release, 3000, 700, T.hit - T.release, 0.5, 0.2);
    boom(T.hit, 0.95);
    const ticks = 22;
    for (let i = 0; i < ticks; i += 1) {
      const p = i / ticks;
      tone(T.count + (T.landed - T.count) * (1 - (1 - p) ** 1.6), 900 + 700 * p, 700 + 600 * p, 0.05, 0.12, 'triangle');
    }
    boom(T.landed, 0.8);
    for (const f of [146.8, 220, 293.7, 440]) tone(T.landed, f, f, 2.6, 0.12, 'triangle', 0.02);
    boom(T.name, 0.45);
    air(T.frame, 900, 6500, 1, 0.12, 0.7);
    for (const [i, f] of [587.3, 659.3, 880].entries()) {
      tone(T.sign + i * 0.22, f, f, 2.2, 0.22, 'triangle');
      tone(T.sign + i * 0.22, f * 2, f * 2, 1.2, 0.07, 'sine');
    }
    return ctx.startRendering();
  }

  async function addAudio(muxer, T) {
    const buffer = await soundtrack(T);
    const samples = buffer.getChannelData(0);
    const encoder = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: () => {} });
    encoder.configure(AUDIO);
    for (let i = 0; i < samples.length; i += RATE) {
      const part = samples.slice(i, i + RATE);
      const audio = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: part.length, numberOfChannels: 1, timestamp: (i / RATE) * 1e6, data: part });
      encoder.encode(audio);
      audio.close();
    }
    await encoder.flush();
    encoder.close();
  }

  const hasAudio = async () => typeof AudioEncoder !== 'undefined' && Boolean((await AudioEncoder.isConfigSupported(AUDIO).catch(() => ({}))).supported);
  const pause = () => new Promise((done) => setTimeout(done, 0));

  /** @returns {Promise<Blob|null>} telefon bu boyutta yavaşsa null */
  async function encode(scene, config, { mayBail, signal, onProgress }) {
    const { T } = window.StoryCards;
    const { Muxer, ArrayBufferTarget } = await import('/vendor/mp4-muxer-5.2.module.js');
    const withAudio = await hasAudio();
    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: 'avc', width: config.width, height: config.height, frameRate: FPS },
      ...(withAudio ? { audio: { codec: 'aac', sampleRate: RATE, numberOfChannels: 1 } } : {}),
      fastStart: 'in-memory',
    });
    let failure = null;
    const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (err) => (failure = err) });
    try {
      encoder.configure(config);
      if (withAudio) await addAudio(muxer, T);
      const { canvas, paint } = window.StoryCards.surface(config.width);
      const frames = Math.round(T.end * FPS);
      const started = performance.now();
      for (let i = 0; i < frames; i += 1) {
        if (failure) throw failure;
        if (signal.aborted) throw new DOMException('Video iptal edildi', 'AbortError');
        // İlk kare bitmiş karttır: WhatsApp ve Instagram kapak olarak onu gösterir
        paint(scene, i ? i / FPS : T.end);
        const frame = new VideoFrame(canvas, { timestamp: (i * 1e6) / FPS, duration: 1e6 / FPS });
        encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
        frame.close();
        do await pause();
        while (encoder.encodeQueueSize > MAX_QUEUE && !failure);
        if (mayBail && i === PROBE_FRAMES && (performance.now() - started) / i > SLOW_FRAME_MS) return null;
        onProgress((i + 1) / frames);
      }
      await encoder.flush();
      if (failure) throw failure;
      muxer.finalize();
      return new Blob([muxer.target.buffer], { type: 'video/mp4' });
    } finally {
      if (encoder.state !== 'closed') encoder.close();
    }
  }

  /** @param {{ signal: AbortSignal, onProgress: (p: number) => void }} options */
  async function make(scene, options) {
    const list = await supported();
    for (const [i, config] of list.entries()) {
      const blob = await encode(scene, config, { ...options, mayBail: i < list.length - 1 });
      if (blob) return blob;
    }
    throw new Error('Bu telefon video hazırlayamıyor');
  }

  window.CardVideo = { supported, make, soundtrack };
})();
