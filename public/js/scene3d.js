/* ==========================================================================
   Gerçek zamanlı 3B hedef: atış sahnesi ve mükemmel seri sinematiği.
   Yalnızca hareket varken çizer; desteklenmeyen veya yavaş telefonda null
   döner / onSlow çağırır ve düz hedef kullanılmaya devam eder.
   ========================================================================== */
import * as THREE from '/vendor/three-0.170.module.min.js';

const FLIGHT_MS = 260;
const ARROW_LENGTH = 1.25;
// Halka dış yarıçapları (hedef yarıçapı = 1); SVG hedefle aynı oranlar
const RINGS = [
  ['1', 1, '#eef1f6'], ['2', 0.9, '#eef1f6'], ['3', 0.8, '#171c28'], ['4', 0.7, '#171c28'], ['5', 0.6, '#1769d2'], ['6', 0.5, '#1769d2'],
  ['7', 0.4, '#dd1f33'], ['8', 0.3, '#dd1f33'], ['9', 0.2, '#ffc928'], ['10', 0.11, '#ffc928'], ['X', 0.052, '#ffe34d'],
];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const ease = (t) => t * t * (3 - 2 * t);

function canvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function drawFace(g) {
  for (const [name, r, color] of RINGS) {
    g.beginPath();
    g.arc(512, 512, r * 508, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 2.5;
    g.strokeStyle = name === '3' || name === '4' ? '#8a93a5' : '#10141d';
    g.stroke();
  }
  g.fillStyle = '#10141d';
  g.fillRect(506, 511, 12, 2);
  g.fillRect(511, 506, 2, 12);
}

function drawFoam(g) {
  g.fillStyle = '#3b3f49';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 8) {
    g.fillStyle = y % 16 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.3)';
    g.fillRect(0, y, 256, 3);
  }
}

/** Projektörlü karanlık salon */
function drawHall(g) {
  const sky = g.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, '#0d2145');
  sky.addColorStop(0.6, '#0a1429');
  sky.addColorStop(1, '#050914');
  g.fillStyle = sky;
  g.fillRect(0, 0, 512, 512);
  g.globalCompositeOperation = 'lighter';
  for (const [x, lean, color] of [[60, 90, '120,170,255'], [190, 30, '255,225,170'], [330, -40, '120,170,255'], [470, -110, '255,225,170']]) {
    const beam = g.createLinearGradient(x, 0, x + lean, 400);
    beam.addColorStop(0, `rgba(${color},0.3)`);
    beam.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = beam;
    g.beginPath();
    g.moveTo(x - 5, 0);
    g.lineTo(x + 5, 0);
    g.lineTo(x + lean + 60, 400);
    g.lineTo(x + lean - 60, 400);
    g.fill();
    const lamp = g.createRadialGradient(x, 8, 0, x, 8, 46);
    lamp.addColorStop(0, `rgba(${color},0.9)`);
    lamp.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = lamp;
    g.fillRect(x - 46, 0, 92, 60);
  }
}

function buildArrow(materials) {
  const arrow = new THREE.Group();
  const add = (geometry, material, y) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = y;
    mesh.castShadow = true;
    arrow.add(mesh);
    return mesh;
  };
  add(materials.shaftGeo, materials.shaft, ARROW_LENGTH / 2);
  add(materials.wrapGeo, materials.wrap, ARROW_LENGTH - 0.17);
  add(materials.nockGeo, materials.nock, ARROW_LENGTH + 0.03);
  for (let i = 0; i < 3; i += 1) {
    const vane = new THREE.Group();
    const mesh = new THREE.Mesh(materials.vaneGeo, i ? materials.vane : materials.cock);
    mesh.position.set(0.012, ARROW_LENGTH - 0.33, 0);
    mesh.castShadow = true;
    vane.add(mesh);
    vane.rotation.y = i * 2.094;
    arrow.add(vane);
  }
  return arrow;
}

function arrowMaterials() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.075, 0.035, 0.08, 0.11);
  shape.lineTo(0.065, 0.26);
  shape.lineTo(0, 0.28);
  return {
    shaftGeo: new THREE.CylinderGeometry(0.0125, 0.0125, ARROW_LENGTH, 12),
    wrapGeo: new THREE.CylinderGeometry(0.0138, 0.0138, 0.28, 12),
    nockGeo: new THREE.CylinderGeometry(0.009, 0.0135, 0.06, 10),
    vaneGeo: new THREE.ShapeGeometry(shape),
    shaft: new THREE.MeshStandardMaterial({ color: '#4a566e', metalness: 0.25, roughness: 0.3 }),
    wrap: new THREE.MeshStandardMaterial({ color: '#ffc928', metalness: 0.5, roughness: 0.35 }),
    nock: new THREE.MeshStandardMaterial({ color: '#f02e4b', emissive: '#f02e4b', emissiveIntensity: 1 }),
    vane: new THREE.MeshStandardMaterial({ color: '#ff3323', emissive: '#ff2a1c', emissiveIntensity: 0.45, side: THREE.DoubleSide }),
    cock: new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.15, side: THREE.DoubleSide }),
  };
}

/** @param {{ onSlow: () => void }} opts */
export function createTargetScene({ onSlow }) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  const scene = new THREE.Scene();
  scene.background = canvasTexture(512, 512, drawHall);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 40);

  const faceMap = canvasTexture(1024, 1024, drawFace);
  faceMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const face = new THREE.Mesh(new THREE.CircleGeometry(1.008, 96), new THREE.MeshStandardMaterial({ map: faceMap, roughness: 0.75 }));
  face.receiveShadow = true;
  const foam = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.5, 0.4), new THREE.MeshStandardMaterial({ map: canvasTexture(256, 256, drawFoam), roughness: 1 }));
  foam.position.z = -0.204;
  foam.receiveShadow = true;
  scene.add(face, foam, new THREE.HemisphereLight('#7fa8ff', '#10131c', 0.9));

  const key = new THREE.SpotLight('#ffedc9', 60, 0, 0.42, 0.7, 1.6);
  key.position.set(2.6, 4.2, 4.4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 4;
  key.shadow.bias = -0.0008;
  const rim = new THREE.SpotLight('#3f86ff', 30, 0, 0.7, 0.8, 1.6);
  rim.position.set(-4.4, 0.8, 2.6);
  scene.add(key, key.target, rim, rim.target);

  const materials = arrowMaterials();
  const effects = new Set(); // (şimdi) => bitti mi
  let arrows = [];
  let frame = 0;
  let awakeUntil = 0;
  let last = 0;
  let slowFrames = 0;
  let offset = 0;
  let cinematic = null;
  let shakeAt = -1e9;
  let resolution = 2;

  const eye = new THREE.Vector3(-1.9, 0.75, 4.9);
  const look = new THREE.Vector3();
  const wantedEye = eye.clone();
  const wantedLook = look.clone();

  function resize() {
    const box = renderer.domElement.parentElement;
    if (!box?.clientWidth || !box.clientHeight) return;
    const { clientWidth: w, clientHeight: h } = box;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, resolution));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w < h ? 46 : 30;
    if (offset) camera.setViewOffset(w, h, w * offset, 0, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    wake(60);
  }
  const observer = new ResizeObserver(resize);

  function draw(now) {
    frame = 0;
    if (!renderer.domElement.isConnected) return;
    const gap = last ? now - last : 16;
    last = now;
    // Hareket sırasında sürekli takılan telefonda düz hedefe dön
    slowFrames = gap > 110 ? slowFrames + 1 : Math.max(0, slowFrames - 0.25);
    if (slowFrames >= 10) {
      onSlow();
      return;
    }

    for (const effect of effects) if (effect(now)) effects.delete(effect);
    if (cinematic) cinematic(now);
    else {
      const pull = reducedMotion.matches ? 1 : 1 - Math.exp(-Math.min(gap, 100) / 130);
      eye.lerp(wantedEye, pull);
      look.lerp(wantedLook, pull);
    }
    const shake = 0.035 * Math.exp(-(now - shakeAt) / 90);
    camera.position.copy(eye);
    if (shake > 0.0005) camera.position.add(new THREE.Vector3(Math.sin(now / 7) * shake, Math.cos(now / 5) * shake, 0));
    camera.lookAt(look);
    renderer.render(scene, camera);

    if (now < awakeUntil || effects.size || cinematic) frame = requestAnimationFrame(draw);
    else last = 0;
  }

  function wake(ms) {
    awakeUntil = Math.max(awakeUntil, performance.now() + ms);
    if (!frame) frame = requestAnimationFrame(draw);
  }

  /** Kamera atılan bütün okları çerçeveler. */
  function frameArrows() {
    if (arrows.length === 0) {
      wantedEye.set(-1.9, 0.75, 4.9);
      wantedLook.set(0, 0, 0);
    } else {
      const reach = Math.max(...arrows.map((a) => Math.hypot(a.x, a.y)));
      const distance = Math.min(5.2, 2.7 + reach * 2.8);
      const near = 1 - clamp01((reach - 0.1) / 0.8);
      wantedLook.set(0, 0, 0.25 * near);
      wantedEye.set(-0.42 * distance, 0.2 * distance, 0.88 * distance).add(wantedLook);
    }
    wake(900);
  }

  function place({ x, y }, index) {
    const arrow = buildArrow(materials);
    const tilt = { x: 0.03 + 0.02 * Math.sin(index * 7 + x * 40), z: 0.03 * Math.cos(index * 5 + y * 40) };
    arrow.rotation.set(Math.PI / 2 + tilt.x, 0, tilt.z);
    arrow.position.set(x, y, -0.05);
    arrow.userData.tilt = tilt;
    scene.add(arrow);
    return { x, y, arrow };
  }

  function impact({ x, y, arrow }, color, big) {
    shakeAt = performance.now();
    const start = shakeAt;
    const wave = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    wave.position.set(x, y, 0.01);
    const flash = new THREE.PointLight(color, big ? 5 : 2.5, 4);
    flash.position.set(x, y, 0.35);
    const count = big ? 46 : 16;
    const motes = new THREE.BufferGeometry();
    const spots = new Float32Array(count * 3);
    const speeds = Array.from({ length: count }, () => [(Math.random() - 0.5) * 2.2, (Math.random() - 0.3) * 2, 0.6 + Math.random() * 2]);
    motes.setAttribute('position', new THREE.BufferAttribute(spots, 3));
    const dust = new THREE.Points(motes, new THREE.PointsMaterial({ color, size: 0.028, transparent: true }));
    dust.frustumCulled = false;
    scene.add(wave, flash, dust);
    effects.add((now) => {
      const t = (now - start) / 1000;
      const left = clamp01(1 - t / 0.75);
      const { tilt } = arrow.userData;
      const quiver = 0.05 * Math.exp(-t * 7) * Math.sin(t * 75);
      arrow.rotation.set(Math.PI / 2 + tilt.x + quiver, 0, tilt.z + quiver * 0.4);
      wave.scale.setScalar(0.04 + (big ? 1.1 : 0.45) * (1 - left ** 3));
      wave.material.opacity = left;
      flash.intensity = (big ? 5 : 2.5) * left ** 2;
      speeds.forEach(([sx, sy, sz], i) => spots.set([x + sx * t, y + sy * t - 2.4 * t * t, 0.02 + sz * t], i * 3));
      motes.attributes.position.needsUpdate = true;
      dust.material.opacity = left;
      if (left > 0) return false;
      scene.remove(wave, flash, dust);
      wave.geometry.dispose();
      wave.material.dispose();
      motes.dispose();
      dust.material.dispose();
      return true;
    });
  }

  function clear() {
    arrows.forEach((a) => scene.remove(a.arrow));
    arrows = [];
  }

  return {
    flightMs: FLIGHT_MS,

    /** @param {number} shift hedefin yatayda kayacağı oran (0.25 = çeyrek ekran sola) */
    attach(box, shift = 0, maxResolution = 2) {
      observer.disconnect();
      offset = shift;
      resolution = maxResolution;
      box.appendChild(renderer.domElement);
      observer.observe(box);
      resize();
    },

    /** Okları animasyonsuz yerleştirir. */
    set(points) {
      clear();
      arrows = points.map(place);
      frameArrows();
    },

    /** Yeni oku uçurup saplar. */
    shoot(point, { color, big }) {
      const shot = place(point, arrows.length);
      arrows.push(shot);
      if (reducedMotion.matches) {
        frameArrows();
        return;
      }
      const path = new THREE.Vector3(0, 1, 0).applyEuler(shot.arrow.rotation);
      const start = performance.now();
      effects.add((now) => {
        const t = clamp01((now - start) / FLIGHT_MS);
        shot.arrow.position.set(shot.x, shot.y, -0.05).addScaledVector(path, (1 - t) * 6);
        shot.arrow.rotation.y = (1 - t) * 5;
        if (t < 1) return false;
        if (arrows.includes(shot)) impact(shot, color, big);
        return true;
      });
      frameArrows();
    },

    /** Kamera okların etrafında süzülür. */
    cinematic(points, durationMs) {
      this.set(points);
      const start = performance.now();
      const from = new THREE.Vector3(2.5, -0.55, 2.3);
      const to = new THREE.Vector3(-1.9, 0.9, 3.3);
      cinematic = (now) => {
        const t = ease(clamp01((now - start) / durationMs));
        eye.lerpVectors(from, to, t);
        eye.y += Math.sin(t * Math.PI) * 0.3;
        look.set(0, 0, 0.6 - 0.35 * t);
      };
      wake(durationMs);
    },
    endCinematic() {
      cinematic = null;
    },

    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.domElement.remove();
      renderer.dispose();
    },
  };
}
