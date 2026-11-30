// "Crow's Realm" — a deterministic Three.js film rendered frame-by-frame in headless Chrome.
//
// A giant crow flies down a forested river valley at golden hour. A special-forces unit on
// the banks opens fire with rifles and cannons; every round breaks on the crow's shield.
// Twice a loop the crow strikes forward with energy bolts and knocks a soldier flat.
// Everything is a pure function of time, so the 8-second `loop` shot repeats seamlessly.
//
//   core.js    timing, math and asset loading      world.js   sky, sun, terrain, river
//   forest.js  conifers, grass, scanned props      crow.js    the crow (anatomical rig)
//   squad.js   operators (IK) and cannons          combat.js  fire, shield, strikes, FX
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LOOP, TAU, SPEED, lerp, ease, smooth, scrollZ, V3 } from './core.js';
import { buildWorld } from './world.js';
import { buildForest } from './forest.js';
import { buildCrow, crowPos } from './crow.js';
import { buildSquad, CLEARINGS } from './squad.js';
import { buildCombat, crowAttack } from './combat.js';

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
  crow.group.rotation.set(0, Math.sin((TAU * t) / LOOP) * 0.05, Math.cos((TAU * t) / LOOP) * 0.1);
  crow.pose(t, crowAttack(t));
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
  /** Transparent portrait of the crow, wings spread (hero slide). */
  heroStill(t = 0.04) {
    const bg = scene.background, fog = scene.fog;
    scene.background = null; scene.fog = null;
    const hidden = scene.children.filter((o) => o !== crow.group && !o.isLight);
    hidden.forEach((o) => (o.visible = false));
    crow.pose(t, 0);
    crow.group.position.set(0, 0, 0);
    crow.group.rotation.set(-0.22, 0.42, 0.04);
    crow.group.updateMatrixWorld(true);
    camera.fov = 30; camera.updateProjectionMatrix();
    camera.position.set(-1.1, 1.5, -7.2);
    camera.lookAt(0.1, 0.05, 0);
    // studio rim + key so the black plumage reads against the dark slide
    const rigLights = [[0x9fb8ff, 3.2, [3, 4, 6]], [0xffd9b0, 1.4, [-5, 3, -6]], [0xc8b8ff, 2.2, [-4, -1, 5]]].map(([c, i, pos]) => { const l = new THREE.DirectionalLight(c, i); l.position.set(...pos); scene.add(l); return l; });
    const env = scene.environmentIntensity; scene.environmentIntensity = 1.4;
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    rigLights.forEach((l) => scene.remove(l));
    scene.environmentIntensity = env;
    scene.background = bg; scene.fog = fog;
    hidden.forEach((o) => (o.visible = true));
  },
};
