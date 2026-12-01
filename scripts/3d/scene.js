// "Crow's Realm" — a deterministic Three.js film rendered frame-by-frame in headless Chrome.
//
// A giant crow flies down a forested river valley at golden hour. A special-forces unit on
// the banks opens fire with rifles and cannons; bullets ricochet off the crow and shells
// burst against it, and it flies on untouched.
// Twice a loop the crow strikes forward with energy bolts and knocks a soldier flat.
// Everything is a pure function of time, so the 8-second `loop` shot repeats seamlessly.
//
//   core.js    timing, math and asset loading      world.js   sky, sun, terrain, river
//   forest.js  conifers, grass, scanned props      crow.js    the crow (anatomical rig)
//   squad.js   operators (IK) and cannons          combat.js  fire, impacts, strikes, FX
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LOOP, TAU, SPEED, lerp, ease, smooth, scrollZ, V3 } from './core.js';
import { buildWorld } from './world.js';
import { buildForest } from './forest.js';
import { buildCrow, crowPos, crowRot } from './crow.js';
import { buildSquad, CLEARINGS } from './squad.js';
import { buildCombat } from './combat.js';

const q = new URLSearchParams(location.search);
const W = Number(q.get('w')) || 960;
const H = Number(q.get('h')) || 540;
const SS = Number(q.get('ss')) || 1; // supersampling: render SS× larger, the encoder downsamples

// ───────────────────────── renderer / composer ─────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(SS);
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 4000);
const composer = new EffectComposer(renderer);
composer.setPixelRatio(SS);
composer.setSize(W, H);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(W * SS, H * SS), 0.22, 0.5, 2.2));
composer.addPass(new OutputPass());
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uFade: { value: 0 }, uTime: { value: 0 }, uAspect: { value: W / H } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uFade, uTime, uAspect; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 d = vUv - .5; d.x *= uAspect;
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(.2126, .7152, .0722));
      c = mix(c * vec3(.93, .98, 1.06), c * vec3(1.07, 1.0, .9), smoothstep(.05, .6, l));   // split-tone
      c = mix(vec3(l), c, 1.08);                                                          // a touch of saturation
      c = c * c * (3. - 2. * c) * .35 + c * .65;                                          // soft S-curve
      c *= mix(1., smoothstep(1.2, .35, length(d)), .55);   // lens vignette
      c += (h(vUv * 1200. + uTime) - .5) * .008;            // fine film grain
      gl_FragColor = vec4(c * (1. - uFade), 1.);
    }`,
});
composer.addPass(finish);

// ───────────────────────── build ─────────────────────────
const world = await buildWorld(scene, renderer);
const forest = await buildForest(world.terrain, { avoid: CLEARINGS });
const crow = buildCrow();
scene.add(crow.group);
const squad = await buildSquad(world.terrain);
const combat = buildCombat(scene, { squad, crow });
if (q.has("debug")) window.__dbg = { combat, squad, crow };

// title card (DOM overlay, so the type is crisp at any resolution)
const title = document.createElement('div');
title.innerHTML = `<div class="t1">SHINING CROW</div><div class="t2">AI&nbsp;&nbsp;·&nbsp;&nbsp;WEB&nbsp;&nbsp;·&nbsp;&nbsp;MOBILE&nbsp;&nbsp;·&nbsp;&nbsp;GAMES</div>`;
title.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;padding-top:16vh;pointer-events:none;opacity:0;color:#fbf6ef;text-shadow:0 2px 24px rgba(40,24,8,.55),0 0 2px rgba(40,24,8,.35);background:radial-gradient(ellipse 60% 34% at 50% 26%,rgba(30,20,10,.32),rgba(30,20,10,0) 70%);font-family:"Segoe UI Variable Display","Segoe UI",Inter,Helvetica,Arial,sans-serif';
const style = document.createElement('style');
style.textContent = `.t1{font-weight:800;letter-spacing:.32em;font-size:${(H / 1080) * 118}px;margin-left:.32em}.t2{margin-top:${(H / 1080) * 22}px;font-weight:600;letter-spacing:.5em;font-size:${(H / 1080) * 26}px;opacity:.82;margin-left:.5em}`;
document.head.appendChild(style);
document.body.appendChild(title);

function updateWorld(t) {
  world.terrain.position.z = scrollZ(t);
  world.terrain.updateMatrix();
  world.terrain.matrixWorld.copy(world.terrain.matrix);
  world.water.userData.setTime(t);
  forest.setTime(t);
  crowPos(t, crow.group.position);
  crowRot(t, crow.group.rotation);
  crow.pose(t, combat.crowAim(t));
  crow.group.updateMatrixWorld(true);
  combat.update(t, 'back');
}

// ───────────────────────── shots ─────────────────────────
const cp = V3(), look = V3();
const SHOTS = {
  // dashboard loop: chase camera just behind and above the crow, looking down the valley
  loop(t) {
    const p = (TAU * t) / LOOP;
    crowPos(t, cp);
    camera.fov = 42;
    camera.position.set(cp.x * 0.6 + 2.2 + Math.sin(p) * 0.9, 3.9 + Math.sin(p * 2) * 0.25, 10.5 + Math.cos(p) * 0.6);
    camera.lookAt(look.set(cp.x * 0.3, -1.6, -36));
  },
  // aerial establishing shot: crane down from high above the valley onto the crow
  establish(t, d, T) {
    const k = ease(Math.min(1, t / d));
    crowPos(T, cp);
    camera.fov = 38;
    camera.position.set(lerp(34, 7, k), lerp(42, 4.5, k), lerp(-95, -24, k));
    camera.lookAt(look.copy(cp).lerp(V3(0, -4, 10), 1 - k));
  },
  // low over-the-shoulder chase
  chase(t, d, T) {
    const k = t / d;
    crowPos(T, cp);
    camera.fov = 44;
    camera.position.set(lerp(-3.2, -1.5, k) + cp.x * 0.5, lerp(2.9, 3.4, k), lerp(8.8, 7.6, k));
    camera.lookAt(look.set(cp.x * 0.4 + 1.5, -2.4, -34));
  },
  // a soldier's-eye view from the bank: the camera rides the ground as the crow sweeps over
  ground(t, d, T) {
    crowPos(T, cp);
    camera.fov = 46;
    camera.position.set(7.5, -3.9, -44 + SPEED * t * 0.95);
    camera.lookAt(look.copy(cp).add(V3(-1, 1.2, 0)));
  },
  // tracking alongside: the wings in profile, fire coming in from ahead
  side(t, d, T) {
    const k = t / d;
    crowPos(T, cp);
    camera.fov = 38;
    camera.position.set(cp.x - lerp(15, 12.5, k), cp.y + lerp(1.2, 2.2, k), lerp(4, 6, k));
    camera.lookAt(look.set(cp.x + 1.5, cp.y - 1.2, lerp(-5, -3, k)));
  },
  // close over the shoulder as the crow strikes
  strike(t, d, T) {
    const k = t / d;
    crowPos(T, cp);
    camera.fov = 40;
    camera.position.set(cp.x + lerp(2.6, 1.8, k), cp.y + 1.6, lerp(6.2, 5.2, k));
    camera.lookAt(look.set(cp.x - 2.5, -3.5, -32));
  },
  // into the sunset: wide and low, the crow silhouetted against the sky
  title(t, d, T) {
    const k = ease(Math.min(1, t / d));
    crowPos(T, cp);
    camera.fov = 40;
    camera.position.set(lerp(-1.5, -0.5, k), lerp(0.2, 1.2, k), lerp(12, 22, k));
    camera.lookAt(look.set(lerp(2, 6, k), lerp(4, 9, k), -80));
  },
};
// strikes land at t ≡ 1.7 and 5.6 (mod 8); shots are laid out so several are on camera
const REEL = [
  { shot: 'establish', d: 6 },
  { shot: 'chase', d: 6 },
  { shot: 'ground', d: 5 },
  { shot: 'side', d: 6 },
  { shot: 'strike', d: 5 },
  { shot: 'title', d: 6 },
];
const REEL_LEN = REEL.reduce((s, x) => s + x.d, 0);

function renderAt(t, shotName, local = t, dur = LOOP, fade = 0) {
  updateWorld(t);
  SHOTS[shotName](local, dur, t);
  camera.updateProjectionMatrix();
  title.style.opacity = shotName === 'title' ? String(smooth(1.2, 2.6, local) * (1 - smooth(dur - 0.9, dur - 0.1, local))) : '0';
  finish.uniforms.uFade.value = fade;
  finish.uniforms.uTime.value = (t * 7.31) % 100;
  composer.render();
}

window.STAGE = {
  ready: Promise.resolve(true),
  LOOP,
  REEL_LEN,
  /** Seamless loop frame at time t ∈ [0, LOOP). */
  loop(t) { renderAt(t, 'loop'); },
  /** Showreel frame at global time t ∈ [0, REEL_LEN). */
  reel(t) {
    let acc = 0;
    for (const s of REEL) {
      if (t < acc + s.d || s === REEL[REEL.length - 1]) {
        const local = t - acc;
        const fadeIn = acc === 0 ? 1 - smooth(0, 0.8, local) : 1 - smooth(0, 0.3, local);
        const fadeOut = s === REEL[REEL.length - 1] ? smooth(s.d - 1, s.d, local) : smooth(s.d - 0.3, s.d, local);
        renderAt(t, s.shot, local, s.d, Math.max(fadeIn, fadeOut));
        return;
      }
      acc += s.d;
    }
  },
  /** Preview helper: a loop-world frame at t from an arbitrary camera. */
  inspect(t, pos, target, fov = 42) {
    updateWorld(t);
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.position.set(...pos);
    camera.lookAt(...target);
    finish.uniforms.uFade.value = 0;
    title.style.opacity = '0';
    composer.render();
  },
  /**
   * Transparent studio portrait of the crow for the hero and CTA slides: a three-quarter view
   * from slightly above in a banked glide (wings in a shallow V, primaries fingered), lit with
   * a warm key, a cool rim that traces the silhouette, and a soft under-fill.
   */
  heroStill(o = {}) {
    const P = { t: 0.455, yaw: 2.55, pitch: -0.42, roll: -0.18, cam: [0, 7.4, 8.2], look: [0.02, 0.12, 0], fov: 32, key: 3.0, top: 4.5, front: 0.5, rim: 5, fill: 0.6, env: 0.9, lift: 1.3, glow: 0.5, ...o };
    const bg = scene.background, fog = scene.fog;
    scene.background = null; scene.fog = null;
    const hidden = scene.children.filter((x) => x !== crow.group && x.visible && !(x.isDirectionalLight || x.isHemisphereLight));
    hidden.forEach((x) => (x.visible = false));
    const sceneLights = scene.children.filter((x) => x.isLight && x.visible);
    sceneLights.forEach((l) => (l.visible = false));
    crow.pose(P.t, 0);
    crow.group.position.set(0, 0, 0);
    crow.group.rotation.set(P.pitch, P.yaw, P.roll, 'YXZ');
    crow.group.updateMatrixWorld(true);
    camera.fov = P.fov; camera.updateProjectionMatrix();
    camera.position.set(...P.cam);
    camera.lookAt(...P.look);
    // a matte beak: the glossy one mirrors the studio lights as a silver cone
    const beak = crow.materials.beak, bk = { cc: beak.clearcoat, r: beak.roughness, c: beak.color.clone(), si: beak.specularIntensity };
    beak.clearcoat = 0.1; beak.roughness = 0.5; beak.specularIntensity = 0.35; beak.color.setRGB(0.012, 0.012, 0.014);
    // studio plumage: lift the blue-black base a touch so feather structure reads on a dark slide
    const plum = ['primary', 'flight', 'covert', 'body'].map((k) => crow.materials[k]);
    const saved = plum.map((m) => ({ c: m.color.clone(), sh: m.sheen, si: m.specularIntensity, r: m.roughness }));
    plum.forEach((m) => { m.color.multiplyScalar(P.lift); m.sheen = 0.55; m.specularIntensity = 0.25; });
    const rig = [
      [0xffe2c4, P.key, [-6, 8, 9]],     // warm key, upper front-left
      [0xb9c6ff, P.top, [-1, 12, 1]],    // cool overhead: the upper wing surfaces catch it
      [0xd8d4ff, P.front, [2, 1, 10]],   // soft frontal fill: opens up the camera-facing wing
      [0xa9c4ff, P.rim, [5, 3, -9]],     // cool rim from behind: traces wings and head
      [0xc4a8ff, P.rim * 0.55, [-7, 2, -6]],
      [0x7f6aa8, P.fill, [0, -8, 4]],    // soft violet under-fill (picks up the slide's glow)
    ].map(([c, i, pos]) => { const l = new THREE.DirectionalLight(c, i); l.position.set(...pos); scene.add(l); return l; });
    const env = scene.environmentIntensity; scene.environmentIntensity = P.env;
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    // soft violet→cyan aura behind the silhouette, so the black bird separates from a dark slide
    document.getElementById('hero-aura')?.remove();
    const src = renderer.domElement, cv = document.createElement('canvas');
    cv.id = 'hero-aura'; cv.width = src.width; cv.height = src.height;
    cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
    const x = cv.getContext('2d'), bl = Math.round(src.width * 0.035);
    x.filter = `blur(${bl}px)`; x.drawImage(src, 0, 0); x.filter = 'none';
    x.globalCompositeOperation = 'source-in';
    const g = x.createLinearGradient(0, 0, cv.width, cv.height);
    g.addColorStop(0, `rgba(167,139,250,${P.glow})`); g.addColorStop(0.55, `rgba(244,114,182,${P.glow * 0.8})`); g.addColorStop(1, `rgba(34,211,238,${P.glow})`);
    x.fillStyle = g; x.fillRect(0, 0, cv.width, cv.height);
    x.globalCompositeOperation = 'source-over';
    x.drawImage(src, 0, 0);
    document.body.appendChild(cv);
    rig.forEach((l) => scene.remove(l));
    sceneLights.forEach((l) => (l.visible = true));
    scene.environmentIntensity = env;
    beak.clearcoat = bk.cc; beak.roughness = bk.r; beak.color.copy(bk.c); beak.specularIntensity = bk.si;
    plum.forEach((m, i) => { m.color.copy(saved[i].c); m.sheen = saved[i].sh; m.specularIntensity = saved[i].si; m.roughness = saved[i].r; });
    scene.background = bg; scene.fog = fog;
    hidden.forEach((x) => (x.visible = true));
  },
};
