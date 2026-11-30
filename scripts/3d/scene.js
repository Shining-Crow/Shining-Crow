// "Crow's Realm" — a deterministic Three.js scene rendered frame-by-frame.
// Everything is a pure function of time, so renders are exact and the
// 8-second `loop` shot repeats seamlessly (used for the animated WebP).
//
// The crow flies down a forested river valley at golden hour. A special-forces
// squad of wolves, dogs, foxes, bears and unicorns on the banks opens fire with
// rifles, machine guns, RPGs and artillery — and every round breaks harmlessly
// on the crow's shield. It never takes a hit.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const q = new URLSearchParams(location.search);
const W = Number(q.get('w')) || 960;
const H = Number(q.get('h')) || 960;

const LOOP = 8;          // seconds — seamless loop length
const SPEED = 10;        // world scroll speed (m/s); SPEED*LOOP = 80
const P = 80;            // terrain / forest / unicorn period along z (= SPEED*LOOP)
const TAU = Math.PI * 2;
const VIOLET = 0xa78bfa, CYAN = 0x22d3ee, PINK = 0xf472b6, AMBER = 0xfbbf24;
const GREEN = VIOLET;
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
// Low golden-hour sun down the valley behind the crow (+z), off to one side so the
// crow stays readable against it.
const SUN_DIR = new THREE.Vector3(-0.24, 0.22, 1).normalize();
const FOG_RGB = [0.44, 0.42, 0.42]; // linear; matches the hazy horizon

const rng = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const lerp = (a, b, t) => a + (b - a) * t;
const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b); // linear working-space colour
// Front-facing shots look back along +z (behind the crow); rear shots look ahead (−z).
let facing = 'front';

// ───────────────────────── renderer / composer ─────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(lin(...FOG_RGB), 0.0042);
const FOG = scene.fog;
const camera = new THREE.PerspectiveCamera(42, W / H, 0.1, 1200);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.4, 0.35, 1.4);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uFade: { value: 0 }, uTime: { value: 0 }, uAspect: { value: W / H } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uFade, uTime, uAspect; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 d = vUv - .5; d.x *= uAspect;
      float r = length(d);
      vec2 off = d * .0018;
      vec3 c = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      c *= mix(1., smoothstep(1.15, .3, r), .7);
      c += (h(vUv * 900. + uTime) - .5) * .012;
      gl_FragColor = vec4(c * (1. - uFade), 1.);
    }`,
});
composer.addPass(finish);

// ───────────────────────── sky: atmosphere, real sun, clouds, far ridges ─────────────────────────
function skyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, fog: false, depthWrite: false,
    uniforms: { uPhase: { value: 0 }, uSun: { value: SUN_DIR.clone() }, uFog: { value: new THREE.Vector3(...FOG_RGB) } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uPhase; uniform vec3 uSun, uFog; varying vec3 vDir;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y); }
      float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 6; i++){ s += a*noise(p); p = p*2.03 + vec2(1.7,9.2); a *= .5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        float y = d.y, mu = dot(d, uSun);
        // Rayleigh-ish gradient: deep blue zenith, warm haze toward the sun, cool haze away from it
        vec3 zenith = vec3(.03,.1,.34);
        vec3 horizon = mix(vec3(.34,.42,.56), vec3(.8,.46,.22), pow(max(0., mu*.5+.5), 7.));
        vec3 col = mix(horizon, zenith, pow(smoothstep(0., .6, max(y, 0.)), .55));
        // Mie forward scattering around the sun
        float m = max(mu, 0.);
        col += vec3(1.,.66,.36) * (.15*pow(m, 10.) + .5*pow(m, 160.) + 2.*pow(m, 2200.));
        // drifting clouds, lit gold where they face the sun
        float cl = 0.;
        if (y > 0.) {
          vec2 uv = d.xz / (y + .1) * 1.3 + vec2(sin(uPhase), cos(uPhase)) * .025;
          float n = fbm(uv * 1.1 + 3.);
          cl = smoothstep(.5, .78, n) * smoothstep(0., .1, y) * (1. - smoothstep(.55, .95, y));
          vec3 shade = mix(vec3(.30,.32,.40), vec3(.75,.72,.74), smoothstep(.5, .9, n));
          vec3 lit = vec3(1.35,.85,.5) * (.4 + 2.2*pow(m, 6.));
          col = mix(col, mix(shade, lit, .35 + .65*pow(m, 3.)), cl * .85);
        }
        // the sun: small white-hot disc with limb darkening
        float disc = smoothstep(.99972, .99984, mu);
        float limb = .75 + .25*smoothstep(.99972, .99995, mu);
        col += vec3(1.,.93,.8) * disc * limb * 14. * (1. - cl*.8);
        // distant hazy ridgelines (no seam: sampled around the unit circle)
        vec2 ring = normalize(d.xz + 1e-5);
        float ridge = .012 + .05*fbm(ring*2.2 + 7.) + .018*fbm(ring*9. + 2.);
        float ridge2 = .004 + .03*fbm(ring*3.1 + 19.);
        vec3 haze = mix(uFog, horizon, .5);
        col = mix(col, mix(vec3(.16,.20,.27), haze, .62), smoothstep(ridge + .002, ridge - .002, y));
        col = mix(col, mix(vec3(.10,.13,.12), haze, .45), smoothstep(ridge2 + .002, ridge2 - .002, y));
        // below the horizon: haze over dark ground
        col = mix(col, mix(uFog * .8, vec3(.03,.045,.03), smoothstep(-.02, -.35, y)), smoothstep(0., -.03, y));
        gl_FragColor = vec4(col, 1.);
      }`,
  });
}
const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 64, 32), skyMaterial());
sky.frustumCulled = false;
scene.add(sky);

// Image-based lighting from the same sky, so the crow's plumage reflects real daylight.
const pmrem = new THREE.PMREMGenerator(renderer);
const skyEnv = (() => {
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(100, 64, 32), skyMaterial()));
  return pmrem.fromScene(env, 0.01).texture;
})();
// The neon "studio" environment is kept only for the transparent hero portrait.
const neonEnv = (() => {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x020106);
  const light = (hex, k, pos, w, h) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  light(0x22d3ee, 4, [-10, 2, -7], 7, 12);
  light(0xf472b6, 4, [10, 1, -5], 7, 12);
  light(0xa78bfa, 3, [0, 11, 0], 14, 8);
  light(0xfbbf24, 3, [0, -4, -11], 10, 3);
  light(0x818cf8, 1.2, [0, 5, 11], 6, 4);
  return pmrem.fromScene(env, 0.02).texture;
})();
scene.environment = skyEnv;

// ───────────────────────── lights ─────────────────────────
const hemi = new THREE.HemisphereLight(lin(0.55, 0.68, 1.0), lin(0.12, 0.14, 0.07), 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(lin(1.0, 0.8, 0.58), 3.4);
sun.target.position.set(0, -5, 40);
sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 220);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 40, bottom: -40, near: 20, far: 480 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.06;
scene.add(sun, sun.target);
// soft sky fill from the camera side so the crow's face isn't lost against the sun
const fill = new THREE.DirectionalLight(lin(0.62, 0.74, 1.0), 0.9);
fill.position.set(-8, 10, -40);
scene.add(fill);
const eyeLight = new THREE.PointLight(AMBER, 0, 6, 2);
scene.add(eyeLight);
// neon rig — used only by the hero portrait
const dirLight = (color, x, y, z) => { const l = new THREE.DirectionalLight(color, 1); l.position.set(x, y, z); return l; };
const heroLights = [
  [new THREE.HemisphereLight(0x9d8cff, 0x05030a, 1), 0.3],
  [dirLight(0xffd2b0, -20, 30, 60), 0.5],
  [dirLight(CYAN, 10, 8, -60), 1.8],
  [dirLight(0xfff1e0, -12, 10, -22), 1.6],
];
heroLights.forEach(([l]) => { l.intensity = 0; scene.add(l); });
const dayLights = [hemi, sun, fill];

// ───────────────────────── terrain: forested river valley (periodic in z) ─────────────────────────
function height(x, z) {
  const w = TAU / P, ax = Math.abs(x);
  const valley = 10 * smooth(4, 34, ax) + Math.max(0, ax - 34) * 0.14;
  const hills = (Math.sin(x * 0.13 + Math.sin(z * w) * 1.6) * 1.0 + Math.sin(z * w * 2 + x * 0.09) * 0.8
    + Math.sin(z * w * 3 - x * 0.21) * 0.5 + Math.sin(x * 0.37 + z * w * 5) * 0.25) * smooth(4, 14, ax) * (1 + ax / 30);
  return -7 + valley + hills * 1.3;
}
const WATER_Y = -6.3;
const terrainGeo = new THREE.PlaneGeometry(340, 560, 170, 320).rotateX(-Math.PI / 2);
{
  const pos = terrainGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, height(pos.getX(i), pos.getZ(i)));
  terrainGeo.computeVertexNormals();
  // forest floor / moss / mud banks / rock on the steep bits
  const nrm = terrainGeo.attributes.normal, col = new Float32Array(pos.count * 3);
  const moss = lin(0.03, 0.055, 0.018), floor = lin(0.045, 0.04, 0.022), mud = lin(0.07, 0.058, 0.04), rock = lin(0.11, 0.1, 0.09), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = 0.5 + 0.5 * Math.sin(x * 0.71 + Math.sin(z * TAU / P * 7) * 2) * Math.sin(z * TAU / P * 11 - x * 0.43);
    c.copy(moss).lerp(floor, n);
    c.lerp(mud, 1 - smooth(WATER_Y + 0.2, WATER_Y + 1.4, y));
    c.lerp(rock, smooth(0.86, 0.7, nrm.getY(i)));
    c.toArray(col, i * 3);
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}
const terrain = new THREE.Group();
const ground = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
ground.receiveShadow = true;
terrain.add(ground);

// river: glossy water with a tiling ripple normal map that flows seamlessly
function rippleNormals(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d'), img = x.createImageData(size, size);
  const hgt = (u, v) => { // integer frequencies → tiles perfectly
    const a = TAU * u, b = TAU * v;
    return Math.sin(a * 3 + Math.sin(b * 2) * 1.5) * 0.5 + Math.sin(b * 7 + a * 2) * 0.35 + Math.sin(a * 11 - b * 5) * 0.18 + Math.sin(b * 17 + Math.sin(a * 4) * 2) * 0.1;
  };
  const e = 1 / size;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const u = i / size, v = j / size;
    const dx = (hgt(u + e, v) - hgt(u - e, v)) * 0.5, dy = (hgt(u, v + e) - hgt(u, v - e)) * 0.5;
    const n = new THREE.Vector3(-dx, -dy, 0.45).normalize();
    const k = (j * size + i) * 4;
    img.data[k] = (n.x * 0.5 + 0.5) * 255; img.data[k + 1] = (n.y * 0.5 + 0.5) * 255; img.data[k + 2] = (n.z * 0.5 + 0.5) * 255; img.data[k + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
const waterNormals = rippleNormals();
waterNormals.repeat.set(2, 70); // 8 m per tile along z → aligns with the 80 m period
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(14, 560).rotateX(-Math.PI / 2),
  new THREE.MeshPhysicalMaterial({ color: lin(0.012, 0.028, 0.032), roughness: 0.16, metalness: 0, specularIntensity: 0.35, normalMap: waterNormals, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.3 })
);
water.position.y = WATER_Y;
water.receiveShadow = true;
terrain.add(water);
scene.add(terrain);

// ───────────────────────── special-forces squad roster (terrain-local) ─────────────────────────
// Upright animal operators in multicam. Each role has its own action loop.
const S = 2.1;             // soldier scale (≈4 m tall — readable from the air)
const ARTY_S = 2.1;        // artillery piece scale
const COPIES = [-2, -1, 0, 1]; // tiled copies of the squad, 80 m apart
const RUN_AMP = 6;         // scouts sprint ±6 m along the bank
const SQUAD = [
  // left bank
  { role: 'rifle', species: 'wolf', x: -10.5, zl: 4 },
  { role: 'mg', species: 'bear', x: -11.5, zl: 17 },
  { role: 'runner', species: 'dog', x: -9.5, zl: 30 },
  { role: 'rpg', species: 'fox', x: -11, zl: 44 },
  { role: 'kneel', species: 'unicorn', x: -10, zl: 56 },
  { role: 'arty', species: 'bear', x: -13, zl: 69 },
  // right bank
  { role: 'kneel', species: 'wolf', x: 10, zl: 10 },
  { role: 'rpg', species: 'dog', x: 11, zl: 23 },
  { role: 'rifle', species: 'unicorn', x: 10.5, zl: 36 },
  { role: 'arty', species: 'bear', x: 13, zl: 49 },
  { role: 'mg', species: 'wolf', x: 11.5, zl: 62 },
  { role: 'runner', species: 'fox', x: 9.5, zl: 74 },
].map((m, i) => ({ ...m, i }));
// keep the forest clear around every position (and along each scout's sprint lane)
const CLEARINGS = SQUAD.flatMap((m) => (m.role === 'runner' ? [-1, -0.5, 0, 0.5, 1].map((u) => [m.x, m.zl + u * RUN_AMP]) : [[m.x, m.zl]]));

// ───────────────────────── forest (instanced, periodic in z) ─────────────────────────
function tint(g, top, bottom) {
  g = g.index ? g.toNonIndexed() : g;
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  g.computeBoundingBox();
  const { min, max } = g.boundingBox;
  for (let i = 0; i < p.count; i++) c.copy(bottom).lerp(top, (p.getY(i) - min.y) / (max.y - min.y || 1)).toArray(col, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const BARK = lin(0.05, 0.032, 0.02);
const coniferGeo = mergeGeometries([
  tint(new THREE.CylinderGeometry(0.1, 0.17, 1.5, 6).translate(0, 0.75, 0), BARK, BARK),
  tint(new THREE.ConeGeometry(1.3, 2.5, 9).translate(0, 2.2, 0), lin(0.03, 0.07, 0.03), lin(0.012, 0.03, 0.014)),
  tint(new THREE.ConeGeometry(1.0, 2.2, 9).translate(0, 3.35, 0), lin(0.035, 0.08, 0.035), lin(0.015, 0.035, 0.016)),
  tint(new THREE.ConeGeometry(0.62, 1.9, 9).translate(0, 4.4, 0), lin(0.045, 0.095, 0.04), lin(0.02, 0.045, 0.02)),
]);
const broadGeo = mergeGeometries([
  tint(new THREE.CylinderGeometry(0.13, 0.22, 2.2, 6).translate(0, 1.1, 0), BARK, BARK),
  tint(new THREE.IcosahedronGeometry(1.35, 1).translate(0, 3.0, 0), lin(0.07, 0.12, 0.03), lin(0.025, 0.05, 0.015)),
  tint(new THREE.IcosahedronGeometry(1.0, 1).translate(0.75, 2.55, 0.35), lin(0.06, 0.11, 0.03), lin(0.02, 0.045, 0.012)),
  tint(new THREE.IcosahedronGeometry(0.95, 1).translate(-0.65, 2.7, -0.4), lin(0.065, 0.115, 0.03), lin(0.022, 0.048, 0.014)),
]);
const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, flatShading: true });
{
  const rt = rng(7);
  const kinds = [[], []];
  const periodicDZ = (a, b) => { const d = Math.abs(a - b) % P; return Math.min(d, P - d); };
  for (let n = 0; n < 1800; n++) {
    const x = (rt() * 2 - 1) * 165, zl = rt() * P, ax = Math.abs(x);
    const r1 = rt(), r2 = rt(), r3 = rt(), r4 = rt();
    if (ax < 10) continue;
    if (ax > 75 && r1 < 0.45) continue;
    if (CLEARINGS.some(([cx, cz]) => Math.hypot(cx - x, periodicDZ(cz, zl)) < 7.5)) continue;
    const s = (ax < 18 ? 1.1 : 1.4) + r2 * 1.1;
    kinds[r3 < 0.72 ? 0 : 1].push({ x, zl, s, yaw: r4 * TAU, tilt: (r1 - 0.5) * 0.08, tone: 0.75 + r2 * 0.5 });
  }
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  [coniferGeo, broadGeo].forEach((geo, k) => {
    const list = [];
    for (const t of kinds[k]) for (let j = -3; j <= 3; j++) { const z = t.zl + P * j; if (Math.abs(z) < 276) list.push({ ...t, z }); }
    const mesh = new THREE.InstancedMesh(geo, treeMat, list.length);
    list.forEach((t, i) => {
      qq.setFromEuler(e.set(t.tilt, t.yaw, t.tilt * 0.6));
      m4.compose(new THREE.Vector3(t.x, height(t.x, t.z) - 0.25, t.z), qq, new THREE.Vector3(t.s, t.s * (0.9 + t.tone * 0.25), t.s));
      mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, c.setRGB(t.tone, t.tone * (0.95 + (t.tone - 0.75) * 0.2), t.tone * 0.9));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    terrain.add(mesh);
  });
}

// ───────────────────────── the crow ─────────────────────────
// Black feathers with a thin-film sheen — that's what makes a crow "shine".
const crowMat = new THREE.MeshPhysicalMaterial({ color: 0x050409, metalness: 0.75, roughness: 0.26, envMapIntensity: 1, flatShading: true, iridescence: 1, iridescenceIOR: 1.65, iridescenceThicknessRange: [300, 820], clearcoat: 0.6, clearcoatRoughness: 0.2, side: THREE.DoubleSide });
const beakMat = new THREE.MeshPhysicalMaterial({ color: 0x2a2233, metalness: 0.9, roughness: 0.2, flatShading: true, iridescence: 0.6, clearcoat: 1, emissive: 0x6b3a10, emissiveIntensity: 0.35 });
// Satin finish for broad feather planes so they never mirror out to white.
const featherMat = crowMat.clone();
featherMat.roughness = 0.6;
featherMat.metalness = 0.55;
featherMat.clearcoat = 0.25;
// In daylight, edge-on feathers mirror the bright sky and glare white; keep them crow-black.
const DAY_FEATHER = { envMapIntensity: 0.08, clearcoat: 0, roughness: 0.65, metalness: 0, iridescence: 0, specularIntensity: 0.05 };
const HERO_FEATHER = { envMapIntensity: 1, clearcoat: 0.25, roughness: 0.6, metalness: 0.55, iridescence: 1, specularIntensity: 1 };
Object.assign(featherMat, DAY_FEATHER);
// Facet outlines are only drawn on the neon hero portrait; in daylight they read as a white outline.
const edgeMat = new THREE.LineBasicMaterial({ color: 0xc4b5fd, transparent: true, opacity: 0.35, visible: false });
function part(geo, parent, mat = crowMat, edgeAngle = 1) {
  parent.add(new THREE.Mesh(geo, mat));
  parent.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, edgeAngle), edgeMat));
}
function featherShape(points) {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  const g = new THREE.ShapeGeometry(s);
  g.rotateX(Math.PI / 2); // shape XY → world XZ (y → +z = backward)
  return g;
}
// A single feather blade pointing along +x (or −x when side = −1), lying in XZ.
function blade(len, width, side = 1) {
  const w = width / 2;
  return featherShape([[0, -w * 0.8], [len * 0.62, -w], [len, 0], [len * 0.62, w], [0, w * 0.8]].map(([x, y]) => [x * side, y]));
}

const crow = new THREE.Group();
// streamlined faceted body (lathe profile turned along z: −z = chest, +z = tail)
const bodyGeo = new THREE.LatheGeometry(
  [[0, -2.05], [0.42, -1.75], [0.7, -1.1], [0.82, -0.3], [0.74, 0.5], [0.5, 1.2], [0.22, 1.8], [0, 1.95]].map(([r, y]) => new THREE.Vector2(r, y)), 8
).rotateX(Math.PI / 2).scale(1, 0.82, 1);
part(bodyGeo, crow, crowMat, 20);
part(new THREE.IcosahedronGeometry(0.6, 1).scale(0.92, 0.95, 1.12).translate(0, 0.38, -2.15), crow, crowMat, 20);
part(new THREE.ConeGeometry(0.21, 1.15, 6).rotateX(-Math.PI / 2 + 0.1).translate(0, 0.24, -3.2), crow, beakMat, 20);
const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffc94d });
for (const s of [-1, 1]) {
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 8), eyeMat);
  eye.position.set(s * 0.42, 0.55, -2.42);
  crow.add(eye);
}
// fanned tail: six separate feathers
for (let k = 0; k < 6; k++) {
  const g = blade(2.1, 0.42).rotateY(-Math.PI / 2 + (k - 2.5) * 0.11);
  g.translate(0, 0.05, 1.55);
  part(g, crow, featherMat);
}

const wings = [];
const PRIMARY_LEN = [2.9, 3.15, 3.05, 2.85, 2.55, 2.25, 1.95];
for (const side of [-1, 1]) {
  const inner = new THREE.Group();
  inner.position.set(side * 0.6, 0.2, -0.35);
  const outer = new THREE.Group();
  outer.position.set(side * 2.4, 0, 0);
  const pts = (arr) => arr.map(([x, y]) => [x * side, y]);
  // arm + coverts with a scalloped trailing edge of secondaries
  part(featherShape(pts([[0, -0.5], [2.45, -0.32], [2.5, 0.95], [2.05, 1.2], [1.65, 1.0], [1.25, 1.28], [0.85, 1.05], [0.42, 1.25], [0, 1.0]])), inner, featherMat);
  // hand coverts
  part(featherShape(pts([[0, -0.32], [1.25, -0.18], [1.35, 0.75], [0.6, 0.95], [0, 0.95]])), outer, featherMat);
  // primaries splay like fingers — the crow's signature silhouette
  let tip;
  PRIMARY_LEN.forEach((len, i) => {
    const a = -0.05 + i * 0.13;
    const ox = (0.95 + i * 0.03) * side, oz = -0.12 + i * 0.13;
    const g = blade(len, 0.36, side).rotateY(-side * a).translate(ox, 0, oz);
    part(g, outer, featherMat);
    if (i === 1) {
      tip = new THREE.Object3D();
      tip.position.set(ox + Math.cos(a) * len * side, 0, oz + Math.sin(a) * len);
      outer.add(tip);
    }
  });
  inner.add(outer);
  crow.add(inner);
  wings.push({ side, inner, outer, tip });
}
scene.add(crow);

// wing-tip trail positions (kept for timing; not drawn in the daylight scene)
const TRAIL_N = 46;
const trails = wings.map(() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 3), 3));
  const col = new Float32Array(TRAIL_N * 3);
  for (let i = 0; i < TRAIL_N; i++) { const f = Math.pow(1 - i / TRAIL_N, 1.5) * 0.28; col.set([f, f * 1.02, f * 1.06], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  l.frustumCulled = false;
  return l;
});

const crowPos = (t, out = new THREE.Vector3()) => out.set(Math.sin((TAU * t) / LOOP) * 0.6, 1.2 - Math.sin((TAU * 6 * t) / LOOP) * 0.22, 0);
function poseCrow(t) {
  const ph = (TAU * 6 * t) / LOOP; // 6 flaps per loop
  const atk = crowAttack(t);         // strike pose: wings lift, head dips toward the target
  for (const w of wings) {
    w.inner.rotation.z = w.side * (Math.sin(ph) * 0.55 + 0.08 + 0.3 * atk);
    w.outer.rotation.z = w.side * (Math.sin(ph - 0.7) * 0.5);
    w.inner.rotation.x = Math.sin(ph + 1.2) * 0.08;
  }
  crowPos(t, crow.position);
  crow.rotation.set(Math.sin(ph + 0.6) * 0.04 - 0.05 - 0.15 * atk, Math.sin((TAU * t) / LOOP) * 0.08, Math.cos((TAU * t) / LOOP) * 0.14);
}
const tmp = new THREE.Vector3();
function updateTrails(t) {
  const arrs = trails.map((l) => l.geometry.attributes.position.array);
  for (let i = 0; i < TRAIL_N; i++) {
    const tau = t - i * 0.022;
    poseCrow(tau);
    crow.updateMatrixWorld(true);
    wings.forEach((w, k) => {
      w.tip.getWorldPosition(tmp);
      arrs[k].set([tmp.x, tmp.y, tmp.z + (t - tau) * SPEED], i * 3);
    });
  }
  trails.forEach((l) => (l.geometry.attributes.position.needsUpdate = true));
  poseCrow(t);
  crow.updateMatrixWorld(true);
}

// ───────────────────────── the shield: nothing gets through ─────────────────────────
const RX = 8.4, RY = 5.8, RZ = 5.8;            // ellipsoid radii (clears flapping wingtips)
const SHIELD_OFF = new THREE.Vector3(0, 0.25, -0.3);
const MAX_HITS = 16;
const shieldCenter = (t, out = new THREE.Vector3()) => crowPos(t, out).add(SHIELD_OFF);
const shield = new THREE.Mesh(
  new THREE.SphereGeometry(1, 96, 64),
  new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    uniforms: {
      uHits: { value: Array.from({ length: MAX_HITS }, () => new THREE.Vector4(0, 1, 0, -1)) },
      uStr: { value: new Array(MAX_HITS).fill(0) },
      uPhase: { value: 0 },
    },
    vertexShader: `varying vec3 vP, vN, vV;
      void main(){
        vP = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `#define N ${MAX_HITS}
      uniform vec4 uHits[N]; uniform float uStr[N]; uniform float uPhase;
      varying vec3 vP, vN, vV;
      float hexDist(vec2 p){ p = abs(p); return max(dot(p, normalize(vec2(1., 1.7320508))), p.x); }
      float hexEdge(vec2 uv){
        vec2 r = vec2(1., 1.7320508), h = r * .5;
        vec2 a = mod(uv, r) - h, b = mod(uv - h, r) - h;
        vec2 g = dot(a, a) < dot(b, b) ? a : b;
        return smoothstep(.40, .49, hexDist(g));
      }
      void main(){
        vec3 p = normalize(vP);
        // poles on the wing axis; 28 cells around → seamless
        vec2 uv = vec2(atan(p.y, p.z) / 6.2831853 * 44., asin(clamp(p.x, -1., 1.)) / 3.14159265 * 22. * 1.7320508);
        float edge = hexEdge(uv);
        float glow = 0., hot = 0.;
        for (int i = 0; i < N; i++) {
          vec4 h = uHits[i];
          if (h.w < 0.) continue;
          float ang = acos(clamp(dot(p, h.xyz), -1., 1.));
          float s = uStr[i];
          float core = exp(-ang * ang * 40. / s) * exp(-h.w * 5.5) * s;
          float ring = exp(-pow((ang - h.w * 1.5) * 10., 2.)) * exp(-h.w * 4.) * s * (1. - smoothstep(.5, .9, h.w * 1.5));
          glow += core + ring * .7;
          hot += core;
        }
        // no resting rim: the shield only shows where a round strikes it
        float a = glow * (.14 + edge * 1.15);
        vec3 col = mix(vec3(.45, .82, 1.), vec3(1., .92, .75), clamp(hot, 0., 1.));
        gl_FragColor = vec4(col * a, 1.);
      }`,
  })
);
shield.scale.set(RX, RY, RZ);
shield.renderOrder = 5;
scene.add(shield);

// ───────────────────────── special-forces animals: models ─────────────────────────
function limb(a, b, r1, r2, seg = 10) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(r2, r1, len, seg, 1).translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, B.clone().sub(A).normalize()));
  return g.translate(A.x, A.y, A.z);
}
function cone(a, b, r, seg = 12) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B);
  const g = new THREE.ConeGeometry(r, len, seg, 2).translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, B.clone().sub(A).normalize()));
  return g.translate(A.x, A.y, A.z);
}
const blob = (p, r, s = [1, 1, 1], seg = 12) => new THREE.SphereGeometry(r, seg, Math.round(seg * 0.7)).scale(...s).translate(...p);
const box = (w, h, d, p) => new THREE.BoxGeometry(w, h, d).translate(...p);
const mat = (r, g, b, o = {}) => new THREE.MeshStandardMaterial({ color: lin(r, g, b), roughness: 0.8, metalness: 0, ...o });
// merge [geometry, material] pairs into one mesh per material
function bake(list) {
  const by = new Map();
  for (const [g, m] of list) { if (!by.has(m)) by.set(m, []); by.get(m).push(g); }
  return [...by].map(([m, gs]) => [gs.length > 1 ? mergeGeometries(gs) : gs[0], m]);
}
function addParts(parent, parts) {
  for (const [g, m] of parts) { const mesh = new THREE.Mesh(g, m); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); }
}

// multicam-style camouflage (tiles seamlessly)
const CAMO = (() => {
  const size = 256, c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d'), r = rng(31);
  x.fillStyle = '#857a5b';
  x.fillRect(0, 0, size, size);
  const cols = ['#6b6646', '#5a4832', '#a3967a', '#3d3f2e', '#77704c', '#4f5a3a'];
  for (let i = 0; i < 170; i++) {
    const px = r() * size, py = r() * size, w = 6 + r() * 26, h = 4 + r() * 13, rot = r() * Math.PI;
    x.fillStyle = cols[i % cols.length];
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) { x.beginPath(); x.ellipse(px + ox, py + oy, w, h, rot, 0, TAU); x.fill(); }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const camoMat = new THREE.MeshStandardMaterial({ map: CAMO, roughness: 0.92 });
const helmetMat = new THREE.MeshStandardMaterial({ map: CAMO, color: lin(0.7, 0.7, 0.65), roughness: 0.7 });
const vestMat = mat(0.07, 0.08, 0.048);
const pouchMat = mat(0.2, 0.15, 0.08);
const bootMat = mat(0.04, 0.028, 0.017, { roughness: 0.6 });
const blackMat = mat(0.014, 0.014, 0.016, { roughness: 0.45, metalness: 0.3 });
const gunMat = mat(0.03, 0.03, 0.033, { metalness: 0.7, roughness: 0.4 });
const tanMat = mat(0.3, 0.22, 0.12, { roughness: 0.7 });
const oliveMat = mat(0.07, 0.08, 0.035, { metalness: 0.3, roughness: 0.6 });
const ironMat = mat(0.035, 0.03, 0.028, { metalness: 0.7, roughness: 0.45 });
const bronzeMat = mat(0.42, 0.24, 0.09, { metalness: 0.9, roughness: 0.3 });
const hornMat = new THREE.MeshPhysicalMaterial({ color: lin(1, 0.78, 0.42), metalness: 0.85, roughness: 0.22, iridescence: 0.7, clearcoat: 1, emissive: lin(0.25, 0.16, 0.05), emissiveIntensity: 0.4 });
const maneMat = new THREE.MeshPhysicalMaterial({ color: lin(0.62, 0.48, 0.9), roughness: 0.45, sheen: 1, sheenColor: lin(1, 0.7, 0.95), sheenRoughness: 0.4 });
const FUR = {
  wolf: { fur: mat(0.15, 0.16, 0.18), light: mat(0.3, 0.3, 0.3), snout: 'light', tip: 'fur', earH: 0.16 },
  dog: { fur: mat(0.36, 0.19, 0.065), light: mat(0.48, 0.32, 0.16), snout: 'dark', tip: 'dark', earH: 0.17 },
  fox: { fur: mat(0.6, 0.17, 0.03), light: mat(0.85, 0.83, 0.8), snout: 'light', tip: 'light', earH: 0.21 },
  bear: { fur: mat(0.11, 0.06, 0.028), light: mat(0.25, 0.16, 0.09) },
  unicorn: { fur: mat(0.72, 0.7, 0.76, { roughness: 0.6 }) },
};
const darkFur = mat(0.03, 0.025, 0.02);

function helmet(L, y, k) {
  L.push([blob([0, y, 0.03], 0.19 * k, [1.05, 0.62, 1.1], 16), helmetMat],
    [box(0.07 * k, 0.05 * k, 0.04 * k, [0, y + 0.06 * k, -0.2 * k]), blackMat], // NVG mount
    ...[-1, 1].map((s) => [box(0.02, 0.035, 0.13 * k, [s * 0.195 * k, y, 0]), blackMat])); // rails
}
function headParts(sp) {
  const F = FUR[sp], L = [];
  if (sp === 'bear') {
    L.push([blob([0, 0.14, 0.01], 0.19, [1, 0.95, 1.05]), F.fur],
      [limb([0, 0.1, -0.12], [0, 0.075, -0.29], 0.095, 0.075), F.light],
      [blob([0, 0.09, -0.3], 0.035), blackMat],
      ...[-1, 1].map((s) => [blob([s * 0.15, 0.3, 0.03], 0.06, [1, 1, 0.55]), F.fur]),
      ...[-1, 1].map((s) => [blob([s * 0.075, 0.17, -0.155], 0.022, [1, 1, 1], 8), blackMat]),
      [limb([0, -0.08, 0.02], [0, 0.06, 0.02], 0.11, 0.12), F.fur]);
    helmet(L, 0.3, 1.18);
  } else if (sp === 'unicorn') {
    L.push([blob([0, 0.16, 0.03], 0.14, [0.9, 1, 1.1]), F.fur],
      [limb([0, 0.15, -0.05], [0, 0.02, -0.36], 0.12, 0.085), F.fur],
      [blob([0, 0.02, -0.37], 0.088, [1, 0.85, 1]), F.fur],
      ...[-1, 1].map((s) => [blob([s * 0.035, 0, -0.44], 0.018, [1, 1, 1], 8), blackMat]),
      ...[-1, 1].map((s) => [cone([s * 0.07, 0.24, 0.07], [s * 0.09, 0.42, 0.09], 0.04, 5), F.fur]),
      ...[-1, 1].map((s) => [blob([s * 0.09, 0.17, -0.1], 0.022, [1, 1, 1], 8), blackMat]),
      [cone([0, 0.3, -0.1], [0, 0.6, -0.34], 0.036, 10), hornMat],
      ...[0, 1, 2, 3].map((k) => [blob([0, 0.24 - k * 0.09, 0.15 + k * 0.01], 0.06, [0.45, 1.3, 1], 8), maneMat]),
      [limb([0, -0.08, 0.03], [0, 0.07, 0.03], 0.085, 0.09), F.fur]);
    helmet(L, 0.26, 1);
  } else {
    const snout = F.snout === 'dark' ? darkFur : F.light;
    L.push([blob([0, 0.13, 0.02], 0.15, [0.95, 0.92, 1.1]), F.fur],
      [blob([0, 0.08, -0.09], 0.105, [1, 0.8, 1]), F.light],
      [limb([0, 0.1, -0.1], [0, 0.075, -0.33], 0.07, 0.048), snout],
      [blob([0, 0.087, -0.335], 0.028, [1, 1, 1], 8), blackMat],
      ...[-1, 1].map((s) => [cone([s * 0.08, 0.21, 0.04], [s * 0.11, 0.21 + F.earH, 0.05], 0.05, 4), F.fur]),
      ...[-1, 1].map((s) => [blob([s * 0.065, 0.165, -0.11], 0.02, [1, 1, 1], 8), blackMat]),
      [limb([0, -0.08, 0.02], [0, 0.06, 0.02], 0.08, 0.09), F.fur]);
    helmet(L, 0.25, 1);
  }
  return bake(L);
}
function tailParts(sp) {
  const F = FUR[sp];
  if (sp === 'bear') return bake([[blob([0, 0, 0.02], 0.06), F.fur]]);
  if (sp === 'unicorn') return bake([[limb([0, 0, 0], [0, -0.22, 0.22], 0.05, 0.09), maneMat], [limb([0, -0.22, 0.22], [0, -0.55, 0.25], 0.09, 0.03), maneMat]]);
  const tip = F.tip === 'light' ? F.light : F.tip === 'dark' ? darkFur : F.fur;
  return bake([[limb([0, 0, 0], [0, -0.12, 0.24], 0.04, 0.075), F.fur], [blob([0, -0.2, 0.34], 0.085, [1, 1, 1.35]), tip]]);
}
const HEADS = Object.fromEntries(Object.keys(FUR).map((k) => [k, headParts(k)]));
const TAILS = Object.fromEntries(Object.keys(FUR).map((k) => [k, tailParts(k)]));

const HIP = 0.95, SHOULDER = 0.48;
const PELVIS = bake([[blob([0, -0.02, 0], 0.17, [1.12, 0.8, 0.85]), camoMat], [new THREE.CylinderGeometry(0.195, 0.195, 0.07, 14).scale(1, 1, 0.85).translate(0, 0.05, 0), pouchMat]]);
const TORSO = bake([
  [new THREE.CapsuleGeometry(0.16, 0.28, 6, 12).scale(1.2, 1, 0.85).translate(0, 0.3, 0), camoMat],
  [box(0.42, 0.32, 0.31, [0, 0.31, 0]), vestMat],
  ...[-0.12, 0, 0.12].map((px) => [box(0.09, 0.11, 0.07, [px, 0.2, -0.175]), pouchMat]),
  [box(0.06, 0.16, 0.05, [0.17, 0.39, -0.16]), blackMat], // radio
  [box(0.3, 0.3, 0.09, [0, 0.3, 0.19]), pouchMat], // assault pack
  ...[-1, 1].map((s) => [blob([s * 0.21, 0.46, 0], 0.08), camoMat]),
]);
const THIGH = bake([[limb([0, 0, 0], [0, -0.45, 0], 0.09, 0.075), camoMat], [blob([0, -0.45, -0.045], 0.065, [1, 1, 0.7]), vestMat]]);
const SHIN = bake([[limb([0, 0, 0], [0, -0.4, 0], 0.07, 0.058), camoMat], [box(0.12, 0.1, 0.27, [0, -0.44, -0.05]), bootMat]]);
const arm = (sh, el, hd) => [[limb(sh, el, 0.065, 0.055), camoMat], [blob(el, 0.056), camoMat], [limb(el, hd, 0.055, 0.045), camoMat], [blob(hd, 0.05, [1, 0.9, 1.2]), blackMat]];
const SH_R = [0.21, -0.02, 0], SH_L = [-0.21, -0.02, 0];
// arms + weapon, in aim-group space (forward = −z)
const KIT = {
  rifle: bake([
    ...arm(SH_R, [0.28, -0.25, -0.02], [0.12, -0.12, -0.2]), ...arm(SH_L, [-0.16, -0.26, -0.3], [0.1, -0.07, -0.5]),
    [box(0.05, 0.1, 0.2, [0.12, -0.06, 0.02]), tanMat],
    [box(0.06, 0.09, 0.32, [0.12, -0.04, -0.24]), gunMat],
    [limb([0.12, -0.035, -0.38], [0.12, -0.035, -0.62], 0.032, 0.032, 8), tanMat],
    [limb([0.12, -0.035, -0.62], [0.12, -0.035, -0.9], 0.013, 0.013, 6), gunMat],
    [box(0.04, 0.15, 0.07, [0.12, -0.15, -0.28]), gunMat],
    [limb([0.12, 0.03, -0.18], [0.12, 0.03, -0.34], 0.025, 0.025, 8), blackMat],
    [box(0.03, 0.09, 0.04, [0.12, -0.11, -0.15]), gunMat],
  ]),
  mg: bake([
    ...arm(SH_R, [0.29, -0.26, -0.03], [0.13, -0.14, -0.22]), ...arm(SH_L, [-0.15, -0.27, -0.36], [0.08, -0.1, -0.56]),
    [box(0.06, 0.12, 0.22, [0.13, -0.07, 0.02]), gunMat],
    [box(0.08, 0.12, 0.45, [0.13, -0.05, -0.28]), gunMat],
    [limb([0.13, -0.04, -0.5], [0.13, -0.04, -1.08], 0.022, 0.02, 8), gunMat],
    [limb([0.13, -0.04, -0.5], [0.13, -0.04, -0.75], 0.04, 0.04, 8), blackMat],
    [box(0.13, 0.13, 0.13, [0.04, -0.15, -0.28]), oliveMat],
    ...[-1, 1].map((s) => [limb([0.13, -0.08, -0.9], [0.13 + s * 0.04, -0.12, -0.6], 0.01, 0.01, 4), gunMat]),
  ]),
  rpg: bake([
    ...arm(SH_R, [0.26, -0.2, -0.08], [0.14, -0.04, -0.2]), ...arm(SH_L, [-0.12, -0.2, -0.32], [0.12, -0.02, -0.45]),
    [limb([0.14, 0.07, 0.45], [0.14, 0.07, -0.6], 0.05, 0.05, 12), oliveMat],
    [cone([0.14, 0.07, -0.6], [0.14, 0.07, -0.88], 0.085, 10), oliveMat],
    [box(0.03, 0.1, 0.04, [0.14, -0.02, -0.2]), blackMat],
    [box(0.03, 0.1, 0.04, [0.14, 0.0, -0.45]), blackMat],
    [box(0.04, 0.06, 0.08, [0.09, 0.14, -0.15]), blackMat],
  ]),
  loader: bake([...arm(SH_R, [0.25, -0.25, -0.12], [0.1, -0.26, -0.36]), ...arm(SH_L, [-0.25, -0.25, -0.12], [-0.1, -0.26, -0.36])]),
};
const SHELL_PROP = bake([[limb([0, -0.26, -0.18], [0, -0.26, -0.62], 0.09, 0.09, 12), bronzeMat], [cone([0, -0.26, -0.62], [0, -0.26, -0.8], 0.09, 12), bronzeMat]]);

function buildSoldier(sp, kit) {
  const root = new THREE.Group();
  root.scale.setScalar(S);
  root.rotation.order = 'YXZ'; // pitch (knock-down) after facing
  const hips = new THREE.Group();
  hips.position.y = HIP;
  root.add(hips);
  addParts(hips, PELVIS);
  const legs = [-1, 1].map((sd) => {
    const thigh = new THREE.Group();
    thigh.position.set(sd * 0.11, -0.02, 0);
    hips.add(thigh);
    addParts(thigh, THIGH);
    const knee = new THREE.Group();
    knee.position.y = -0.45;
    thigh.add(knee);
    addParts(knee, SHIN);
    return { sd, thigh, knee };
  });
  const tail = new THREE.Group();
  tail.position.set(0, 0.02, 0.15);
  hips.add(tail);
  addParts(tail, TAILS[sp]);
  const spine = new THREE.Group();
  spine.position.y = 0.04;
  hips.add(spine);
  addParts(spine, TORSO);
  const head = new THREE.Group();
  head.position.y = 0.6;
  spine.add(head);
  addParts(head, HEADS[sp]);
  const aim = new THREE.Group();
  aim.position.y = SHOULDER;
  spine.add(aim);
  addParts(aim, KIT[kit]);
  let prop = null;
  if (kit === 'loader') { prop = new THREE.Group(); addParts(prop, SHELL_PROP); aim.add(prop); }
  return { root, hips, legs, tail, spine, head, aim, prop };
}

// towed howitzer (barrel points down +z; aimed with lookAt)
const HOWITZER = bake([
  [limb([0, 0.05, -0.6], [0, 0.05, 2.7], 0.11, 0.09, 12), oliveMat],
  [limb([0, -0.13, -0.4], [0, -0.13, 1.1], 0.11, 0.11, 10), oliveMat],
  [new THREE.CylinderGeometry(0.15, 0.15, 0.35, 12).rotateX(Math.PI / 2).translate(0, 0.05, 2.55), oliveMat],
  [box(0.4, 0.42, 0.8, [0, 0, -0.2]), oliveMat],
  [box(1.5, 0.95, 0.05, [0, 0.15, 0.55]), oliveMat],
]);
const CARRIAGE = bake([
  [limb([-0.75, 0.55, 0], [0.75, 0.55, 0], 0.06, 0.06), oliveMat],
  [limb([0, 0.62, 0], [-0.45, 0.06, -1.9], 0.07, 0.06), oliveMat],
  [limb([0, 0.62, 0], [0.45, 0.06, -1.9], 0.07, 0.06), oliveMat],
  [box(0.5, 0.45, 0.5, [0, 0.78, 0]), oliveMat],
  ...[-0.75, 0.75].map((x) => [new THREE.CylinderGeometry(0.55, 0.55, 0.14, 20).rotateZ(Math.PI / 2).translate(x, 0.55, 0), ironMat]),
]);

// ───────────────────────── squad: actions & fire control (deterministic, loops every 8 s) ─────────────────────────
const terrainZ = (t) => (((t * SPEED) % P) + P) % P;
const WINDOW = { front: [6, 72], back: [-72, -6] }; // where a shooter must be to open fire
const WEAPON = {
  rifle: { speed: 150, loft: 0, strength: 0.45, muzzle: [0.12, -0.035, -0.9], flash: 0.5, smoke: 0.5, type: 'tracer' },
  mg: { speed: 135, loft: 0, strength: 0.6, muzzle: [0.13, -0.04, -1.08], flash: 0.75, smoke: 0.7, type: 'tracer' },
  rpg: { speed: 34, loft: 0.05, strength: 1.3, muzzle: [0.14, 0.07, -0.86], flash: 1.2, smoke: 1.1, type: 'rocket' },
  arty: { speed: 46, loft: 0.12, strength: 1.7, muzzle: 2.7, flash: 2.4, smoke: 1.8, type: 'shell' },
};
const WEAPON_OF = { rifle: 'rifle', kneel: 'rifle', runner: 'rifle', mg: 'mg', rpg: 'rpg', arty: 'arty' };
const KIT_OF = { rifle: 'rifle', kneel: 'rifle', runner: 'rifle', mg: 'mg', rpg: 'rpg', arty: 'loader' };
const ROLE_FIRE = {
  rifle: (b) => [0, 1, 2, 3].flatMap((k) => [0, 1, 2].map((r) => b + k * 2 + r * 0.1)),
  kneel: (b) => [0, 1, 2, 3, 4, 5].map((k) => b + (k * LOOP) / 6),
  mg: (b) => [0, 1].flatMap((k) => Array.from({ length: 8 }, (_, r) => b + k * 4 + r * 0.075)),
  rpg: (b) => [b, b + 4],
  runner: () => [2.65, 6.65].flatMap((s) => [0, 1, 2, 3].map((r) => s + r * 0.12)),
  arty: (b) => [b, b + 4],
};
const FIRE_BASE = [0.2, 0.9, 0, 1.7, 0.5, 2.6, 1.1, 3.1, 0.6, 0.4, 2.2, 0];

// scouts: sprint, stop & fire, sprint back, stop & fire
function runnerCurve(t) {
  const tt = ((t % LOOP) + LOOP) % LOOP;
  const leg = (a, b, from, to, dir) => { const k = (tt - a) / (b - a), e = k * k * (3 - 2 * k); return { u: lerp(from, to, e), run: Math.sin(Math.PI * k), dir, phi: TAU * 4 * e }; };
  if (tt < 2.4) return leg(0, 2.4, -1, 1, 1);
  if (tt < 4) return { u: 1, run: 0, dir: 1, phi: 0 };
  if (tt < 6.4) return leg(4, 6.4, 1, -1, -1);
  return { u: -1, run: 0, dir: -1, phi: 0 };
}
function memberLocal(m, t, out = {}) {
  let x = m.x, z = m.zl, run = 0, dir = 0, phi = 0;
  if (m.role === 'runner') { const r = runnerCurve(t); z += RUN_AMP * r.u; run = r.run; dir = r.dir; phi = r.phi; }
  if (m.role === 'rifle') x += Math.sign(m.x) * 0.9 * Math.sin((TAU * t * 2) / LOOP); // side-step while firing
  return Object.assign(out, { x, z, y: height(x, z) - 0.03, run, dir, phi });
}
const pivotH = (m) => (m.role === 'kneel' ? 0.52 : HIP) + 0.04 + SHOULDER;
function sinceLast(m, t) {
  const tt = ((t % LOOP) + LOOP) % LOOP;
  let last = -Infinity;
  for (const f of m.times) if (f <= tt && f > last) last = f;
  if (last === -Infinity) last = Math.max(...m.times) - LOOP;
  return tt - last;
}

const V = () => new THREE.Vector3();
const lerpAngle = (a, b, k) => a + ((((b - a) % TAU) + TAU * 1.5) % TAU - Math.PI) * k;
function aimPoint(W, M, t, out) {
  shieldCenter(t, out);
  return (out.y += M.distanceTo(out) * W.loft), out;
}
const yawOf = (d) => Math.atan2(-d.x, -d.z);
const pitchOf = (d) => Math.asin(Math.max(-1, Math.min(1, d.y)));

// build every member's tiled copies
const FIRE = [];
SQUAD.forEach((m, mi) => {
  m.weapon = WEAPON_OF[m.role];
  m.times = ROLE_FIRE[m.role](FIRE_BASE[mi]).map((tf) => ((tf % LOOP) + LOOP) % LOOP).sort((a, b) => a - b);
  m.times.forEach((tf, k) => {
    const r = rng(1000 + mi * 97 + k * 13);
    FIRE.push({ m: mi, tf, jit: [(r() - 0.5) * 0.6, (r() - 0.5) * 0.5, (r() - 0.5) * 0.6], seed: 5000 + mi * 131 + k });
  });
  if (m.role === 'arty') {
    m.y0 = height(m.x, m.zl) - 0.05;
    const side = Math.sign(m.x);
    m.loader = { x: m.x - side * 1.6, z: m.zl + 4.2 }; // beside the breech, river side
    m.loader.y = height(m.loader.x, m.loader.z) - 0.03;
  }
  m.copies = COPIES.map((j) => {
    const rig = buildSoldier(m.species, KIT_OF[m.role]);
    terrain.add(rig.root);
    const c = { j, rig, kick: 0 };
    if (m.role === 'arty') {
      c.piece = new THREE.Group();
      c.piece.position.set(m.x, m.y0, m.zl + P * j);
      c.piece.scale.setScalar(ARTY_S);
      c.piece.rotation.y = -Math.sign(m.x) * 0.5;
      addParts(c.piece, CARRIAGE);
      c.pivot = new THREE.Group();
      c.pivot.position.y = 1.0;
      c.barrel = new THREE.Group();
      addParts(c.barrel, HOWITZER);
      c.pivot.add(c.barrel);
      c.piece.add(c.pivot);
      terrain.add(c.piece);
    }
    return c;
  });
});

// ── pose one soldier for this frame ──
function poseSoldier(m, rig, t, st, yaw, pitch, kick, knock = -1) {
  const ph = (TAU * t) / LOOP;
  let hipY = HIP + 0.008 * Math.sin(ph * 4 + m.i), lean = 0.1, fy = yaw, fp = pitch;
  const [L, R] = rig.legs; // L = left (sd −1), R = right
  L.thigh.rotation.set(0.14, 0, -0.07); L.knee.rotation.x = -0.22;
  R.thigh.rotation.set(-0.1, 0, 0.07); R.knee.rotation.x = -0.05;
  const since = sinceLast(m, t);
  switch (m.role) {
    case 'kneel':
      hipY = 0.52; lean = 0.18;
      L.thigh.rotation.set(1.45, 0, -0.12); L.knee.rotation.x = -1.5;
      R.thigh.rotation.set(0.12, 0, 0.1); R.knee.rotation.x = -1.6;
      break;
    case 'rifle':
      hipY -= 0.03;
      for (const g of rig.legs) {
        const lift = Math.max(0, Math.sin(ph * 4 + (g.sd > 0 ? Math.PI : 0)));
        g.thigh.rotation.set(0.05 + 0.35 * lift, 0, g.sd * 0.12);
        g.knee.rotation.x = -0.12 - 0.6 * lift;
      }
      break;
    case 'mg': {
      hipY = 0.9; lean = 0.16;
      L.thigh.rotation.set(0.3, 0, -0.16); L.knee.rotation.x = -0.35;
      R.thigh.rotation.set(-0.15, 0, 0.16); R.knee.rotation.x = -0.2;
      const shake = since < 0.65 ? 1 - since / 0.65 : 0;
      fp += shake * 0.025 * Math.sin(ph * 115);
      fy += shake * 0.02 * Math.sin(ph * 89);
      hipY += shake * 0.01 * Math.sin(ph * 131);
      break;
    }
    case 'rpg': {
      const low = smooth(0.25, 0.6, since) * (1 - smooth(2.0, 2.8, since)); // lower to reload, then shoulder again
      fp = lerp(pitch, -0.75, low);
      lean = 0.12 + 0.12 * low;
      L.thigh.rotation.set(0.35, 0, -0.08); L.knee.rotation.x = -0.35;
      R.thigh.rotation.set(-0.3, 0, 0.08); R.knee.rotation.x = -0.1;
      break;
    }
    case 'runner': {
      const r = smooth(0.02, 0.35, st.run);
      for (const g of rig.legs) {
        const a = st.phi + (g.sd > 0 ? Math.PI : 0);
        g.thigh.rotation.x = lerp(g.thigh.rotation.x, 0.95 * Math.sin(a), r);
        g.knee.rotation.x = lerp(g.knee.rotation.x, -0.2 - 1.15 * (0.5 + 0.5 * Math.sin(a - 1.6)), r);
      }
      hipY += r * (-0.06 + 0.06 * Math.abs(Math.sin(st.phi)));
      lean += 0.32 * r;
      fy = lerpAngle(yaw, st.dir > 0 ? Math.PI : 0, r);
      fp = lerp(pitch, -0.6, r);
      break;
    }
  }
  // blown off their feet by the crow: flung back, flat on their back, then up again
  rig.root.rotation.x = 0;
  if (knock >= 0) {
    const fling = smooth(0, 0.3, knock), down = fling * (1 - smooth(1.5, 2.5, knock));
    const slide = 2.6 * fling * (1 - smooth(1.6, 2.6, knock));
    rig.root.rotation.x = 1.45 * down;
    rig.root.position.x += Math.sin(fy) * slide;
    rig.root.position.z += Math.cos(fy) * slide;
    rig.root.position.y += 1.1 * Math.sin(Math.PI * smooth(0, 0.35, knock));
    for (const g of rig.legs) { g.thigh.rotation.x = lerp(g.thigh.rotation.x, 0.7 + 0.25 * g.sd, down); g.knee.rotation.x = lerp(g.knee.rotation.x, -0.5, down); }
    lean = lerp(lean, -0.2, down);
    fp = lerp(fp, 1.2 + 0.3 * Math.sin(ph * 24), down); // arms thrown up
    kick = 0;
  }
  rig.root.rotation.y = fy;
  rig.hips.position.y = hipY;
  rig.spine.rotation.x = -lean;
  rig.aim.rotation.x = fp + lean + kick * 0.12;
  rig.aim.position.z = kick * 0.06;
  rig.head.rotation.x = fp * 0.35 + lean * 0.6;
  rig.tail.rotation.set(-0.25 + 0.1 * Math.sin(ph * 3 + m.i), 0.4 * Math.sin(ph * 2 + m.i), 0);
}
// the bear gunner: bend, lift a shell, load the breech, step back as it fires
function poseLoader(m, c, t, yaw) {
  const rig = c.rig, since = sinceLast(m, t), ph = (TAU * t) / LOOP;
  const crouch = smooth(0.7, 1.3, since) * (1 - smooth(1.9, 2.5, since));
  const carry = smooth(1.9, 2.4, since) * (1 - smooth(3.3, 3.7, since));
  const flinch = since < 0.5 ? 1 - since / 0.5 : 0;
  rig.prop.visible = since > 1.15 && since < 3.55;
  for (const g of rig.legs) {
    g.thigh.rotation.set(0.95 * crouch + (g.sd < 0 ? 0.12 : -0.08), 0, g.sd * 0.08);
    g.knee.rotation.x = -1.55 * crouch - 0.1;
  }
  const lean = 0.12 + 0.75 * crouch - 0.2 * flinch;
  rig.root.rotation.y = yaw;
  rig.hips.position.y = HIP - 0.32 * crouch + 0.008 * Math.sin(ph * 4 + m.i);
  rig.spine.rotation.x = -lean;
  rig.aim.rotation.x = lerp(lerp(-0.15, -0.9, crouch), 0.05, carry) + lean;
  rig.aim.position.z = 0;
  rig.head.rotation.x = 0.2 + lean * 0.4;
  rig.tail.rotation.set(0, 0, 0);
  return carry;
}

// Everything about one shot fired at time T: muzzle, flight time, where it hits the shield, how it bounces.
const st0 = {};
function resolve(s, T) {
  const m = SQUAD[s.m], W = WEAPON[m.weapon], [a, b] = WINDOW[facing], off = terrainZ(T);
  const st = m.role === 'arty' ? { x: m.x, y: m.y0, z: m.zl } : memberLocal(m, T, st0);
  const j = COPIES.find((jj) => { const z = st.z + P * jj + off; return z >= a && z <= b; });
  if (j === undefined) return null;
  const z = st.z + P * j + off;
  let O, dir;
  if (m.role === 'arty') {
    const M = V().set(st.x, st.y + 1.0 * ARTY_S, z);
    dir = aimPoint(W, M, T, V()).sub(M).normalize();
    O = M.clone().addScaledVector(dir, W.muzzle * ARTY_S);
  } else {
    const M = V().set(st.x, st.y + pivotH(m) * S, z);
    dir = aimPoint(W, M, T, V()).sub(M).normalize();
    O = V().set(...W.muzzle).multiplyScalar(S).applyEuler(new THREE.Euler(pitchOf(dir), yawOf(dir), 0, 'YXZ')).add(M);
  }
  const dur = O.distanceTo(shieldCenter(T, V())) / W.speed;
  const C = shieldCenter(T + dur, V());
  const d = O.clone().sub(C).normalize().add(tmp.set(...s.jit)).normalize();
  const k = 1 / Math.sqrt((d.x / RX) ** 2 + (d.y / RY) ** 2 + (d.z / RZ) ** 2);
  const local = d.multiplyScalar(k);
  const I = C.clone().add(local);
  const n = V().set(local.x / RX ** 2, local.y / RY ** 2, local.z / RZ ** 2).normalize();
  const v = I.clone().sub(O).normalize();
  const R = v.clone().addScaledVector(n, -2 * v.dot(n)).normalize();
  return { m, W, j, O, I, n, v, R, dir, dur, arc: (O.distanceTo(I) * W.loft) / 4, hitDir: V().set(local.x / RX, local.y / RY, local.z / RZ) };
}
const flightPos = (e, s, out) => out.copy(e.O).lerp(e.I, s).add(tmp.set(0, 4 * s * (1 - s) * e.arc, 0));

// ── effect pools ──
const fx = new THREE.Group();
scene.add(fx);
function radialTex(stops, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d'), g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => g.addColorStop(o, col));
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const GLOW_TEX = radialTex([[0, 'rgba(255,255,255,1)'], [0.2, 'rgba(255,255,255,.65)'], [0.5, 'rgba(255,255,255,.15)'], [1, 'rgba(255,255,255,0)']]);
const FIRE_TEX = radialTex([[0, 'rgba(255,250,235,1)'], [0.25, 'rgba(255,200,110,.9)'], [0.55, 'rgba(240,110,30,.45)'], [1, 'rgba(120,30,0,0)']]);
const SMOKE_TEX = (() => {
  const size = 128, c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d'), r = rng(99);
  for (let i = 0; i < 26; i++) {
    const a = r() * TAU, d = r() * 30, px = 64 + Math.cos(a) * d, py = 64 + Math.sin(a) * d, rad = 18 + r() * 26;
    const g = x.createRadialGradient(px, py, 0, px, py, rad);
    g.addColorStop(0, 'rgba(255,255,255,.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
function pool(n, make) {
  const items = Array.from({ length: n }, () => { const o = make(); o.visible = false; fx.add(o); return o; });
  let i = 0;
  return { begin() { i = 0; items.forEach((o) => (o.visible = false)); }, next() { const o = items[i++ % n]; o.visible = true; return o; } };
}
const sprite = (map, color, additive) => new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
const tracerGeo = new THREE.CylinderGeometry(0.09, 0.09, 1, 6).rotateX(Math.PI / 2);
const rocketGeo = mergeGeometries([
  new THREE.CylinderGeometry(0.09, 0.09, 0.7, 10).rotateX(Math.PI / 2),
  new THREE.ConeGeometry(0.13, 0.35, 10).rotateX(-Math.PI / 2).translate(0, 0, -0.5),
]);
const P_TRACER = pool(90, () => new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: lin(6, 3.2, 1.1), transparent: true })));
const P_ROCKET = pool(10, () => new THREE.Mesh(rocketGeo, oliveMat));
const P_SHELL = pool(10, () => new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.7, 10).rotateX(Math.PI / 2), bronzeMat));
const P_FLASH = pool(40, () => sprite(FIRE_TEX, lin(3, 2.2, 1.3), true));
const P_GLOW = pool(30, () => sprite(GLOW_TEX, lin(3.5, 2, 0.8), true));
const P_FIRE = pool(24, () => sprite(FIRE_TEX, lin(2.6, 1.6, 0.8), true));
const P_SMOKE = pool(200, () => sprite(SMOKE_TEX, lin(0.42, 0.4, 0.39), false));
const SPARK_MAX = 800;
const sparkGeo = new THREE.BufferGeometry();
sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARK_MAX * 3), 3));
sparkGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SPARK_MAX * 3), 3));
const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ size: 0.32, map: GLOW_TEX, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true }));
sparks.frustumCulled = false;
fx.add(sparks);
const POOLS = [P_TRACER, P_ROCKET, P_SHELL, P_FLASH, P_GLOW, P_FIRE, P_SMOKE];

function smokePuff(pos, scale, opacity, rot) {
  const s = P_SMOKE.next();
  s.position.copy(pos);
  s.scale.setScalar(scale);
  s.material.opacity = opacity;
  s.material.rotation = rot;
}
function glow(pool, pos, scale, opacity = 1) {
  const g = pool.next();
  g.position.copy(pos);
  g.scale.setScalar(scale);
  g.material.opacity = opacity;
  return g;
}
function explode(s, e, ha, size) {
  if (ha < 0.5) for (let i = 0; i < 3; i++) {
    p1.copy(e.I).addScaledVector(e.n, (0.6 + ha * (2 + i)) * size).add(tmp.set(Math.sin(s.seed + i * 2) * ha * 2, Math.cos(s.seed + i) * ha * 1.5, 0));
    glow(P_FIRE, p1, (1.5 + ha * 12) * (1 - i * 0.2) * size, Math.pow(1 - ha / 0.5, 1.5));
  }
  if (ha < 3.2) {
    const k = ha / 3.2;
    for (let i = 0; i < 3; i++) {
      p1.copy(e.I).addScaledVector(e.n, (1 + ha * 1.2 + i * 0.6) * size).add(tmp.set((i - 1) * ha * 1.2, ha * 0.7, SPEED * ha * 0.6));
      smokePuff(p1, (2 + ha * 3 + i * 0.6) * size, 0.55 * (1 - k) * smooth(0.05, 0.3, ha), s.seed + i * 1.3 + ha * 0.2);
    }
  }
}

const hits = [];
let sparkCount = 0;
const p1 = V(), p2 = V(), p3 = V();
function drawShot(s, e, age, t, T) {
  const W = e.W, type = W.type, drift = SPEED * age; // anything left in the air moves with the ground
  // whoever fired it kicks back (find the same physical copy, even across the 80 m wrap)
  const jNow = e.j + (Math.floor((t * SPEED) / P) - Math.floor((T * SPEED) / P));
  const kickDur = type === 'shell' ? 0.4 : type === 'rocket' ? 0.3 : 0.12;
  if (age < kickDur) {
    const c = e.m.copies.find((cc) => cc.j === jNow);
    if (c) c.kick = Math.max(c.kick, 1 - age / kickDur);
  }
  // muzzle flash + smoke (and the RPG's backblast)
  if (age < 0.06) glow(P_FLASH, p1.copy(e.O).addScaledVector(e.dir, W.flash * 0.4), W.flash * 2 * (1 - age * 7));
  const sl = { tracer: 0.8, rocket: 2.4, shell: 2.8 }[type];
  if (age < sl) {
    const k = age / sl;
    for (let i = 0; i < (type === 'tracer' ? 1 : 3); i++) {
      p1.copy(e.O).addScaledVector(e.dir, (1 - Math.exp(-age * 5)) * W.smoke * (1 + i * 0.8));
      p1.y += age * 0.6; p1.z += drift;
      smokePuff(p1, W.smoke * (0.8 + i * 0.3) * (0.7 + k * 3), 0.5 * (1 - k) * smooth(0, 0.04, age), s.seed + i * 2.1 + age * 0.3);
    }
    if (type === 'rocket') {
      if (age < 0.08) glow(P_FLASH, p1.copy(e.O).addScaledVector(e.dir, -1.7 * S), 1.6 * (1 - age * 10));
      for (let i = 0; i < 2; i++) {
        p1.copy(e.O).addScaledVector(e.dir, -(1.6 + (1 - Math.exp(-age * 4)) * (2.5 + i * 1.5)) * S);
        p1.y += age * 0.5; p1.z += drift;
        smokePuff(p1, (1 + i * 0.4) * (0.8 + k * 2.6), 0.5 * (1 - k) * smooth(0, 0.05, age), s.seed + 7 + i);
      }
    }
  }
  if (age < e.dur) {
    // in flight
    const sp = age / e.dur;
    flightPos(e, sp, p1);
    flightPos(e, Math.min(1, sp + 0.02), p2);
    if (type === 'tracer') {
      const tr = P_TRACER.next();
      tr.position.copy(p1);
      tr.lookAt(p2);
      tr.scale.set(1, 1, 4.5);
      tr.material.opacity = 1;
    } else {
      const proj = (type === 'rocket' ? P_ROCKET : P_SHELL).next();
      proj.position.copy(p1);
      proj.lookAt(p2);
      if (type === 'rocket') proj.rotateY(Math.PI); // nose leads
      glow(P_GLOW, p1, type === 'rocket' ? 1.3 : 1.6, 0.9);
      const n = type === 'rocket' ? 8 : 5, gap = type === 'rocket' ? 0.025 : 0.035;
      for (let i = 1; i <= n; i++) if (sp - i * gap > 0) smokePuff(flightPos(e, sp - i * gap, p3).setZ(p3.z + i * 0.5), 0.55 + i * 0.28, 0.34 / Math.sqrt(i), s.seed + i);
    }
    return;
  }
  // ── it hit the shield. The shield wins. ──
  const ha = age - e.dur;
  if (ha < 1.2) hits.push({ dir: e.hitDir, age: ha, str: W.strength });
  if (ha < 0.12) glow(P_FLASH, e.I, W.flash * 2.6 * (1 - ha / 0.12), 1);
  if (ha < 0.75) {
    const r = rng(s.seed), n = { tracer: 7, rocket: 18, shell: 22 }[type];
    const fade = 1 - ha / 0.75;
    for (let i = 0; i < n && sparkCount < SPARK_MAX; i++) {
      const sp = (6 + r() * 14) * (type === 'tracer' ? 0.8 : 1.2);
      tmp.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.3).add(e.R).normalize();
      p1.copy(e.I).addScaledVector(tmp, sp * ha);
      p1.y -= 4.9 * ha * ha;
      sparkGeo.attributes.position.array.set([p1.x, p1.y, p1.z], sparkCount * 3);
      sparkGeo.attributes.color.array.set([3 * fade, 1.9 * fade, 0.8 * fade], sparkCount * 3);
      sparkCount++;
    }
  }
  if (type === 'tracer') {
    if (ha < 0.4) { // ricochet
      const tr = P_TRACER.next();
      tr.position.copy(e.I).addScaledVector(e.R, 70 * ha + 1.5);
      tr.lookAt(p2.copy(tr.position).add(e.R));
      tr.scale.set(1, 1, 4.5);
      tr.material.opacity = 1 - ha / 0.4;
    }
  } else explode(s, e, ha, type === 'rocket' ? 0.75 : 1); // detonates on the shield, nothing gets through
}

// ───────────────────────── the crow strikes back ─────────────────────────
// Twice a loop the crow's eyes flare, it charges at the beak and fires three energy bolts
// at a soldier on the bank. The blast knocks them flat; they get back up and carry on.
const STRIKE_TIMES = [1.7, 5.6];
const STRIKE_SIDE = [-1, 1];                       // left bank, then right bank
const STRIKE_WIN = { front: [10, 42], back: [-42, -10] };
const BOLT_SPEED = 85, BOLTS = 3, BOLT_GAP = 0.08, KNOCK_LEN = 2.6;
const BEAK_TIP = new THREE.Vector3(0, 0.24, -3.85);
const EYES = [-1, 1].map((s) => new THREE.Vector3(s * 0.42, 0.55, -2.42));
const strikeMemo = new Map();
function strikeTarget(k, T) {
  const off = terrainZ(T), [a, b] = STRIKE_WIN[facing], mid = (a + b) / 2, st = {};
  let best = null, bd = Infinity;
  for (const m of SQUAD) {
    if (m.role === 'arty' || Math.sign(m.x) !== STRIKE_SIDE[k]) continue;
    memberLocal(m, T, st);
    for (const j of COPIES) {
      const z = st.z + P * j + off;
      if (z >= a && z <= b && Math.abs(z - mid) < bd) { bd = Math.abs(z - mid); best = { m, j }; }
    }
  }
  return best;
}
// one bolt fired at time T: from the beak to the ground at the target's feet
function resolveBolt(k, T) {
  const key = `${facing}|${k}|${T.toFixed(4)}`;
  if (strikeMemo.has(key)) return strikeMemo.get(key);
  let e = null;
  const tg = strikeTarget(k, T);
  if (tg) {
    const O = crowPos(T, V()).add(tmp.copy(BEAK_TIP).applyAxisAngle(X_AXIS, -0.05 - 0.15 * crowAttack(T)));
    const st = {}, off = terrainZ(T);
    const at = (tt) => { memberLocal(tg.m, tt, st); return V().set(st.x - Math.sign(st.x) * 1.4, st.y + 0.15, st.z + P * tg.j + off + SPEED * (tt - T)); };
    let I = at(T), dur = O.distanceTo(I) / BOLT_SPEED;
    I = at(T + dur);
    dur = O.distanceTo(I) / BOLT_SPEED;
    e = { m: tg.m, O, I, dur, Ti: T + dur, dir: I.clone().sub(O).normalize() };
  }
  strikeMemo.set(key, e);
  return e;
}
const occurrences = (t0, t) => { const base = t0 + LOOP * Math.floor((t - t0) / LOOP); return [base, base - LOOP]; };
// how long ago member mi was knocked down at time t (−1 if they're on their feet)
function knockAge(mi, t) {
  for (let k = 0; k < STRIKE_TIMES.length; k++) for (const T0 of occurrences(STRIKE_TIMES[k], t)) {
    const e = resolveBolt(k, T0);
    if (e && e.m.i === mi && t >= e.Ti && t - e.Ti < KNOCK_LEN) return t - e.Ti;
  }
  return -1;
}
// 0→1 around each strike: head dips, wings rise, eyes flare
function crowAttack(t) {
  let a = 0;
  for (const s of STRIKE_TIMES) {
    const dt = ((((t - s) % LOOP) + LOOP * 1.5) % LOOP) - LOOP / 2;
    a = Math.max(a, smooth(-0.4, 0, dt) * (1 - smooth(0.3, 0.8, dt)));
  }
  return a;
}
const boltGeo = new THREE.CylinderGeometry(0.13, 0.13, 1, 8).rotateX(Math.PI / 2);
const P_BOLT = pool(BOLTS * 2, () => new THREE.Mesh(boltGeo, new THREE.MeshBasicMaterial({ color: lin(7, 4.2, 1.4), transparent: true })));
const P_RING = pool(BOLTS * 2, () => new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: lin(4, 2.4, 0.8), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })));
const P_DUST = pool(BOLTS * 2 * 3 * 2, () => sprite(SMOKE_TEX, lin(0.2, 0.15, 0.1), false));
POOLS.push(P_BOLT, P_RING, P_DUST);
const DIRT = lin(0.24, 0.17, 0.1);

function drawStrikes(t) {
  const atk = crowAttack(t);
  if (atk > 0.01) for (const eye of EYES) glow(P_GLOW, crow.localToWorld(p1.copy(eye)), 0.4 + 1.3 * atk, atk);
  for (let k = 0; k < STRIKE_TIMES.length; k++) for (const T0 of occurrences(STRIKE_TIMES[k], t)) {
    for (let b = 0; b < BOLTS; b++) {
      const Tb = T0 + b * BOLT_GAP, age = t - Tb;
      if (age < -0.4 || age > 3) continue;
      const e = resolveBolt(k, Tb);
      if (!e) continue;
      if (age < 0) { // charging at the beak
        if (b === 0) glow(P_FLASH, crow.localToWorld(p1.copy(BEAK_TIP)), 0.4 + 2.2 * (1 + age / 0.4), 0.5 + 0.5 * (1 + age / 0.4));
        continue;
      }
      if (age < e.dur) { // bolt in flight
        const bolt = P_BOLT.next();
        bolt.position.copy(e.O).lerp(e.I, age / e.dur);
        bolt.lookAt(p2.copy(bolt.position).add(e.dir));
        bolt.scale.set(1, 1, 3.2);
        bolt.material.opacity = 1;
        glow(P_GLOW, bolt.position, 1.6, 1);
        if (age < 0.06) glow(P_FLASH, e.O, 2.4 * (1 - age / 0.06));
        continue;
      }
      // impact on the ground: blast, shock ring, flying dirt and smoke (all drift with the ground)
      const ha = age - e.dur, drift = SPEED * ha, r = rng(9000 + k * 31 + b);
      const at = (out) => out.copy(e.I).setZ(e.I.z + drift);
      if (ha < 0.4) {
        glow(P_FIRE, at(p1).setY(e.I.y + 0.6 + ha * 3), (2.5 + ha * 14) * (1 - b * 0.15), Math.pow(1 - ha / 0.4, 1.3));
        if (ha < 0.1) glow(P_FLASH, at(p1).setY(e.I.y + 0.5), 5 * (1 - ha / 0.1));
      }
      if (ha < 0.65) {
        const ring = P_RING.next();
        at(ring.position).y += 0.1;
        ring.scale.setScalar(1 + ha * 15);
        ring.material.opacity = 1 - ha / 0.65;
      }
      if (ha < 1.2) {
        const fade = 1 - ha / 1.2;
        for (let i = 0; i < 16 && sparkCount < SPARK_MAX; i++) {
          const vx = (r() - 0.5) * 9, vy = 5 + r() * 9, vz = (r() - 0.5) * 9;
          at(p1).add(tmp.set(vx * ha, vy * ha - 4.9 * ha * ha, vz * ha));
          if (p1.y < e.I.y) continue;
          sparkGeo.attributes.position.array.set([p1.x, p1.y, p1.z], sparkCount * 3);
          const hot = i % 3 === 0;
          sparkGeo.attributes.color.array.set(hot ? [3.2 * fade, 2 * fade, 0.7 * fade] : [DIRT.r * fade, DIRT.g * fade, DIRT.b * fade], sparkCount * 3);
          sparkCount++;
        }
      }
      if (ha < 1.6) { // brown dust thrown up by the blast (kept small so the knock-down stays visible)
        const kk = ha / 1.6;
        for (let i = 0; i < 3; i++) {
          at(p1).add(tmp.set((i - 1) * (0.6 + ha * 0.8), 0.5 + ha * (0.7 + i * 0.25), (r() - 0.5) * 1.2));
          const sm = P_DUST.next();
          sm.position.copy(p1);
          sm.scale.setScalar(1.1 + ha * 2 + i * 0.3);
          sm.material.opacity = 0.5 * Math.pow(1 - kk, 1.5) * smooth(0, 0.06, ha);
          sm.material.rotation = k * 3 + b + i * 1.7 + ha * 0.3;
        }
      }
    }
  }
}

const aimTmp = V(), pivotTmp = V(), dirTmp = V(), st1 = {};
function poseSquad(t) {
  const off = terrain.position.z;
  for (const m of SQUAD) {
    const W = WEAPON[m.weapon];
    if (m.role === 'arty') {
      for (const c of m.copies) {
        c.pivot.getWorldPosition(pivotTmp);
        c.pivot.lookAt(aimPoint(W, pivotTmp, t, aimTmp));
        c.barrel.position.z = -c.kick * 0.35;
        const lz = m.loader.z + P * c.j;
        const carry = poseLoader(m, c, t, Math.atan2(-(m.x - m.loader.x), -(m.zl - 0.6 - m.loader.z)));
        c.rig.root.position.set(m.loader.x, m.loader.y, lz);
        c.rig.root.position.x += (m.x - m.loader.x) * 0.18 * carry; // steps in to load
      }
      continue;
    }
    const st = memberLocal(m, t, st1);
    for (const c of m.copies) {
      c.rig.root.position.set(st.x, st.y, st.z + P * c.j);
      pivotTmp.set(st.x, st.y + pivotH(m) * S, st.z + P * c.j + off);
      dirTmp.copy(aimPoint(W, pivotTmp, t, aimTmp)).sub(pivotTmp).normalize();
      poseSoldier(m, c.rig, t, st, yawOf(dirTmp), pitchOf(dirTmp), c.kick, knockAge(m.i, t));
    }
  }
}

function updateFire(t) {
  POOLS.forEach((p) => p.begin());
  strikeMemo.clear();
  hits.length = 0;
  sparkCount = 0;
  for (const m of SQUAD) for (const c of m.copies) c.kick = 0;
  terrain.updateMatrixWorld(true);
  for (const s of FIRE) {
    for (const T of occurrences(s.tf, t)) {
      const age = t - T;
      if (age > 5) continue;
      if (knockAge(s.m, T) >= 0) continue; // knocked flat: no shot
      const e = resolve(s, T);
      if (e) drawShot(s, e, age, t, T);
    }
  }
  drawStrikes(t);
  sparkGeo.setDrawRange(0, sparkCount);
  sparkGeo.attributes.position.needsUpdate = true;
  sparkGeo.attributes.color.needsUpdate = true;
  poseSquad(t);
  // newest impacts → shield shader
  hits.sort((a, b) => a.age - b.age);
  const U = shield.material.uniforms;
  for (let i = 0; i < MAX_HITS; i++) {
    const h = hits[i];
    if (h) { U.uHits.value[i].set(h.dir.x, h.dir.y, h.dir.z, h.age); U.uStr.value[i] = h.str; } else U.uHits.value[i].w = -1;
  }
}

// ───────────────────────── 3D title ─────────────────────────
const title = new THREE.Group();
title.visible = false;
scene.add(title);
const titleReady = new FontLoader().loadAsync('/node_modules/three/examples/fonts/helvetiker_bold.typeface.json').then((font) => {
  const mk = (text, size, depth, mat, y) => {
    const g = new TextGeometry(text, { font, size, depth, curveSegments: 6, bevelEnabled: true, bevelThickness: depth * 0.15, bevelSize: size * 0.025, bevelSegments: 2 });
    g.computeBoundingBox();
    g.translate(-(g.boundingBox.max.x + g.boundingBox.min.x) / 2, y, 0);
    const grp = new THREE.Group();
    grp.add(new THREE.Mesh(g, mat));
    grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), new THREE.LineBasicMaterial({ color: GREEN, transparent: true, opacity: 0.55 })));
    title.add(grp);
    return grp;
  };
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xe9e5ff, metalness: 0.6, roughness: 0.22, iridescence: 1, iridescenceIOR: 1.8, iridescenceThicknessRange: [250, 900], clearcoat: 1, emissive: 0x4c3a8a, emissiveIntensity: 0.55 });
  const neon = new THREE.MeshStandardMaterial({ color: 0x2a1650, metalness: 0.3, roughness: 0.3, emissive: 0xc084fc, emissiveIntensity: 0.85 });
  mk('SHINING', 7, 1.6, chrome, 8);
  mk('CROW', 9, 2, neon, -3.5);
  // colour-coded domain line
  const words = [['AI', VIOLET], ['WEB', CYAN], ['MOBILE', PINK], ['GAMES', AMBER]];
  const geos = words.map(([w]) => { const g = new TextGeometry(w, { font, size: 1.5, depth: 0.25, curveSegments: 4 }); g.computeBoundingBox(); return g; });
  const gap = 2.2, widths = geos.map((g) => g.boundingBox.max.x - g.boundingBox.min.x);
  let x = -(widths.reduce((a, b) => a + b, 0) + gap * (words.length - 1)) / 2;
  geos.forEach((g, i) => {
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: words[i][1] }));
    m.position.set(x, -8.2, 0);
    title.add(m);
    x += widths[i] + gap;
  });
  const tl = new THREE.PointLight(0xe6fff0, 1400, 80, 2); tl.position.set(0, 4, 16); title.add(tl);
});

// ───────────────────────── world update ─────────────────────────
function updateWorld(t) {
  const phase = (TAU * t) / LOOP;
  sky.material.uniforms.uPhase.value = phase;
  shield.material.uniforms.uPhase.value = phase;
  terrain.position.z = terrainZ(t);
  waterNormals.offset.y = -(t / LOOP) * 3; // whole repeats per loop → seamless
  updateTrails(t);
  shieldCenter(t, shield.position);
  eyeLight.position.set(crow.position.x, crow.position.y + 0.6, crow.position.z - 2.4);
}

// ───────────────────────── shots ─────────────────────────
const look = new THREE.Vector3();
const SHOTS = {
  // seamless 8s loop: the crow flies toward us, the sun and the barrage behind it
  loop(t) {
    const p = (TAU * t) / LOOP;
    camera.position.set(-1.2 + Math.sin(p) * 1.4, 3.1 + Math.sin(p * 2) * 0.3, -14.5 + Math.cos(p) * 0.6);
    look.set(crow.position.x * 0.4, 2.2, 6);
    camera.lookAt(look);
  },
  intro(t, d) {
    const k = ease(t / d);
    camera.position.set(lerp(6, -3.8, k), lerp(16, 2.1, k), lerp(-46, -12, k));
    camera.lookAt(0, lerp(4, 1.5, k), 0);
  },
  chase(t, d) {
    const k = t / d;
    camera.position.set(lerp(3.2, -2.6, k), lerp(3.6, 2.6, k), lerp(11, 8.5, k));
    camera.lookAt(0, 1.2, -24);
  },
  eye(t, d) {
    const a = lerp(-2.25, -0.95, ease(t / d));
    camera.position.set(Math.cos(a) * 10.5, 3.2 + t * 0.1, -0.8 + Math.sin(a) * 10.5);
    camera.lookAt(crow.position.x * 0.8, 1.5, -1.2);
  },
  siege(t, d) {
    const k = t / d;
    camera.position.set(lerp(4.5, 2.5, k), lerp(5.8, 4.6, k), lerp(15, 12, k));
    camera.lookAt(0, 0.2, -26);
  },
  title(t, d) {
    const k = ease(Math.min(1, t / (d * 0.8)));
    camera.position.set(lerp(-1.5, 0, k), lerp(1.8, 6, k), lerp(11, 6, k));
    camera.lookAt(0, lerp(3, 13, k), -70);
  },
};

const REEL = [
  { shot: 'intro', d: 6 },
  { shot: 'chase', d: 5 },
  { shot: 'eye', d: 4.5 },
  { shot: 'siege', d: 7.5 },
  { shot: 'title', d: 7 },
];
const REEL_LEN = REEL.reduce((s, x) => s + x.d, 0);

function renderAt(t, shotName, local = t, dur = LOOP, fade = 0) {
  facing = ['loop', 'intro', 'eye'].includes(shotName) ? 'front' : 'back';
  updateWorld(t);
  const showTitle = shotName === 'title';
  title.visible = showTitle;
  crow.visible = shield.visible = fx.visible = !showTitle;
  trails.forEach((l) => (l.visible = !showTitle));
  updateFire(t); // the squad keeps moving even under the title (fx are hidden there)
  if (showTitle) {
    const k = ease(Math.min(1, local / 2.6));
    title.position.set(0, lerp(-14, 17, k), lerp(-95, -72, local / dur));
    title.rotation.y = Math.sin(local * 0.6) * 0.05;
  }
  SHOTS[shotName](local, dur);
  finish.uniforms.uFade.value = fade;
  finish.uniforms.uTime.value = (t * 7.31) % 100;
  composer.render();
}

window.STAGE = {
  ready: titleReady.then(() => true),
  // Transparent, bloom-free portrait of the crow (wings spread) for the hero slide,
  // lit by the original neon studio rig so the brand portrait stays the same.
  heroStill(t = 0.1667) {
    const hidden = [sky, terrain, shield, fx, title, ...trails];
    hidden.forEach((o) => (o.visible = false));
    scene.fog = null;
    scene.environment = neonEnv;
    edgeMat.visible = true;
    Object.assign(featherMat, HERO_FEATHER);
    dayLights.forEach((l) => (l.visible = false));
    heroLights.forEach(([l, k]) => (l.intensity = k));
    poseCrow(t);
    crow.position.set(0, 0, 0);
    crow.rotation.set(-0.22, 0.42, 0.04);
    crow.updateMatrixWorld(true);
    eyeLight.position.set(0, 0.7, -2.6);
    camera.position.set(-2.6, 3.6, -18);
    camera.lookAt(0.3, 0.55, 0);
    renderer.render(scene, camera);
    hidden.forEach((o) => (o.visible = true));
    scene.fog = FOG;
    scene.environment = skyEnv;
    edgeMat.visible = false;
    Object.assign(featherMat, DAY_FEATHER);
    dayLights.forEach((l) => (l.visible = true));
    heroLights.forEach(([l]) => (l.intensity = 0));
  },
  LOOP,
  REEL_LEN,
  // Seamless loop frame at time t ∈ [0, LOOP)
  loop(t) { renderAt(t, 'loop'); },
  // Preview helper: loop-world frame at t from an arbitrary camera.
  inspect(t, pos, target) {
    facing = 'front';
    updateWorld(t);
    updateFire(t);
    camera.position.set(...pos);
    camera.lookAt(...target);
    finish.uniforms.uFade.value = 0;
    composer.render();
  },
  // Showreel frame at global time t ∈ [0, REEL_LEN)
  reel(t) {
    let acc = 0;
    for (const s of REEL) {
      if (t < acc + s.d || s === REEL[REEL.length - 1]) {
        const local = t - acc;
        const fadeIn = acc === 0 ? 1 - smooth(0, 0.8, local) : 1 - smooth(0, 0.35, local);
        const fadeOut = s === REEL[REEL.length - 1] ? smooth(s.d - 1.2, s.d, local) : smooth(s.d - 0.35, s.d, local);
        renderAt(t, s.shot, local, s.d, Math.max(fadeIn, fadeOut));
        return;
      }
      acc += s.d;
    }
  },
};
