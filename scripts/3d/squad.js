// The special-forces unit on the riverbanks: rigged, animated human operators (Mixamo rig)
// holding a scanned rifle with two-bone IK, kneeling marksmen (leg IK), sprinting scouts,
// and scanned muzzle-loading cannons that traverse, elevate, recoil and roll back.
//
// Positions are terrain-local and tiled every P metres (copies j·P). Weapon transforms are
// analytic (yaw/pitch from the target), so combat can ask "where was this muzzle at time T"
// without replaying the skeleton; the arms are then solved onto that rifle every frame.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { P, LOOP, TAU, rng, smooth, lerp, lerpAngle, wrap, V3, lin, loadGLTF, canvasTex } from './core.js';
import { height, riverX } from './world.js';

export const COPIES = [-4, -3, -2, -1, 0, 1];
const SHOULDER_H = { stand: 1.47, kneel: 0.98 };
const RIFLE_LEN = 1.2;
export const CANNON_S = 1.25;

// ── roster (terrain-local) ──
const ROSTER = [];
for (const side of [-1, 1]) {
  const o = side > 0 ? 40 : 0;           // stagger the banks
  const add = (role, zl, d) => ROSTER.push({ role, side, zl: wrap(zl + o, P), d });
  add('rifle', 3, 10.5); add('kneel', 11, 9.2); add('rifle', 20, 11.5); add('runner', 30, 10);
  add('rifle', 44, 10.2); add('kneel', 53, 9.6); add('rifle', 62, 12); add('cannon', 72, 11.5);
}
ROSTER.forEach((m, i) => { m.i = i; m.x = riverX(m.zl) + m.side * m.d; });
/** Forest/prop exclusion zones around every post: [x, z, radius] (terrain-local). */
export const CLEARINGS = ROSTER.flatMap((m) => (m.role === 'runner' ? [-1, 0, 1].map((u) => [m.x, m.zl + u * 6, 4]) : [[m.x, m.zl, m.role === 'cannon' ? 6 : 3]]));

// scouts: sprint, stop & fire, sprint back, stop & fire
const RUN_AMP = 6;
function runnerCurve(t) {
  const tt = wrap(t, LOOP);
  const leg = (a, b, from, to, dir) => { const k = (tt - a) / (b - a), e = k * k * (3 - 2 * k); return { u: lerp(from, to, e), run: Math.sin(Math.PI * k), dir, phase: e }; };
  if (tt < 2.4) return leg(0, 2.4, -1, 1, 1);
  if (tt < 4) return { u: 1, run: 0, dir: 1, phase: 1 };
  if (tt < 6.4) return leg(4, 6.4, 1, -1, -1);
  return { u: -1, run: 0, dir: -1, phase: 1 };
}
/** Terrain-local state of a member at time t. */
export function memberLocal(m, t, out = {}) {
  let z = m.zl, run = 0, dir = 0, phase = 0, strafe = 0;
  if (m.role === 'runner') { const r = runnerCurve(t); z += RUN_AMP * r.u; run = r.run; dir = r.dir; phase = r.phase; }
  if (m.role === 'rifle') strafe = 0.6 * Math.sin((TAU * t * 2) / LOOP + m.i);
  const x = riverX(z) + m.side * (m.d + strafe);
  return Object.assign(out, { x, z, y: height(x, z), run, dir, phase });
}
export const shoulderHeight = (m) => (m.role === 'kneel' || m.role === 'cannon' ? SHOULDER_H.kneel : SHOULDER_H.stand);

// ── two-bone IK in world space (works for any rig: no assumptions about local bone axes) ──
const _a = V3(), _b = V3(), _c = V3(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
function swing(bone, fromWorld, toWorld) {
  bone.getWorldPosition(_a);
  _b.copy(fromWorld).sub(_a).normalize();
  _c.copy(toWorld).sub(_a).normalize();
  if (_b.lengthSq() < 1e-8 || _c.lengthSq() < 1e-8) return;
  _q.setFromUnitVectors(_b, _c);
  bone.parent.getWorldQuaternion(_pq);
  // local' = parent⁻¹ · q · parent · local
  bone.quaternion.premultiply(_pq.clone().invert().multiply(_q).multiply(_pq));
  bone.updateMatrixWorld(true);
}
const S0 = V3(), E0 = V3(), W0 = V3(), D = V3(), PL = V3(), EL = V3();
function solveTwoBone(upper, lower, end, target, pole) {
  upper.getWorldPosition(S0); lower.getWorldPosition(E0); end.getWorldPosition(W0);
  const a = S0.distanceTo(E0), b = E0.distanceTo(W0);
  D.copy(target).sub(S0);
  const d = Math.min(Math.max(D.length(), Math.abs(a - b) + 1e-3), a + b - 1e-3);
  D.normalize();
  PL.copy(pole).addScaledVector(D, -pole.dot(D)).normalize();
  const cosA = (a * a + d * d - b * b) / (2 * a * d), sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  EL.copy(S0).addScaledVector(D, a * cosA).addScaledVector(PL, a * sinA);
  swing(upper, E0, EL);
  lower.getWorldPosition(E0); end.getWorldPosition(W0);
  swing(lower, W0, target);
}

// ── weapon geometry helpers ──
/** Rifle re-framed so the butt plate is at the origin and the barrel points down −z. */
function prepareRifle(gltf) {
  const root = gltf.scene;
  root.traverse((o) => { if (o.isMesh) { if (/bullet/i.test(o.name)) o.visible = false; o.castShadow = true; o.receiveShadow = true; } });
  root.updateMatrixWorld(true);
  // which end of the x axis is the muzzle? the stock end is much taller
  const box = new THREE.Box3().setFromObject(root), v = V3();
  const span = (lo, hi) => { let y0 = Infinity, y1 = -Infinity; root.traverse((o) => { if (!o.isMesh || !o.visible) return; const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i += 3) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); if (v.x >= lo && v.x <= hi) { y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); } } }); return y1 - y0; };
  const L = box.max.x - box.min.x;
  const muzzleAtMax = span(box.max.x - L * 0.12, box.max.x) < span(box.min.x, box.min.x + L * 0.12);
  const frame = new THREE.Group();
  root.rotation.y = muzzleAtMax ? Math.PI / 2 : -Math.PI / 2; // muzzle → −z
  root.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(root);
  root.position.set(-(b2.min.x + b2.max.x) / 2, -b2.max.y + 0.05, -b2.max.z); // butt at z=0, sights near y=0
  frame.add(root);
  frame.userData.length = b2.max.z - b2.min.z;
  return frame;
}
/** Cannon re-framed: trunnion pivot at origin of `pivot`, muzzle down −z. */
function prepareCannon(gltf) {
  const src = gltf.scene;
  src.updateMatrixWorld(true);
  const parts = {};
  // The scan is rigged (its parts are skinned to a skeleton we don't use): rebuild every part
  // as a plain mesh in its bind pose, with that pose baked into its own TRS.
  src.traverse((o) => {
    if (!o.isMesh) return;
    const m = new THREE.Mesh(o.geometry, o.material);
    m.name = o.name;
    (o.isSkinnedMesh ? o.bindMatrix : o.matrixWorld).decompose(m.position, m.quaternion, m.scale);
    m.updateMatrixWorld(true);
    m.castShadow = true; m.receiveShadow = true;
    parts[o.name] = m;
  });
  const frameBox = new THREE.Box3().setFromObject(parts.cannon_01_frame);
  const barrelBox = new THREE.Box3().setFromObject(parts.cannon_01_barrel);
  const fc = frameBox.getCenter(V3()), bc = barrelBox.getCenter(V3());
  const muzzleAtMaxZ = Math.abs(barrelBox.max.z - fc.z) > Math.abs(barrelBox.min.z - fc.z);
  const root = new THREE.Group();          // yaw + recoil slide
  const body = new THREE.Group();          // carriage, wheels, balls (oriented so muzzle → −z)
  body.rotation.y = muzzleAtMaxZ ? Math.PI : 0;
  root.add(body);
  for (const [name, mesh] of Object.entries(parts)) if (name !== 'cannon_01_barrel') body.add(mesh);
  // trunnion ≈ barrel centre height, a little behind the barrel's midpoint
  const trunnion = V3(bc.x, bc.y, lerp(bc.z, muzzleAtMaxZ ? barrelBox.min.z : barrelBox.max.z, 0.12));
  const pivotLocal = trunnion.clone().applyAxisAngle(V3(0, 1, 0), body.rotation.y);
  const pivot = new THREE.Group();
  pivot.position.copy(pivotLocal);
  const barrel = parts.cannon_01_barrel;
  barrel.position.sub(trunnion);
  const barrelHolder = new THREE.Group();
  barrelHolder.rotation.y = body.rotation.y;
  barrelHolder.add(barrel);
  const recoilBarrel = new THREE.Group();
  recoilBarrel.add(barrelHolder);
  pivot.add(recoilBarrel);
  root.add(pivot);
  const muzzleDist = (muzzleAtMaxZ ? barrelBox.max.z : -barrelBox.min.z) - (muzzleAtMaxZ ? trunnion.z : -trunnion.z);
  const wheels = Object.entries(parts).filter(([n]) => /wheel/.test(n)).map(([, m]) => m);
  return { root, pivot, recoilBarrel, wheels, pivotLocal, muzzleDist: Math.abs(muzzleDist) + 0.02, groundY: frameBox.min.y };
}

// multicam-style pattern used to re-skin the desert armour
const CAMO = canvasTex(256, (x, w, h) => {
  const r = rng(31);
  x.fillStyle = '#8a7c5c'; x.fillRect(0, 0, w, h);
  const cols = ['#6d6646', '#5a4832', '#a59878', '#454630', '#7a714d', '#55603e'];
  for (let i = 0; i < 160; i++) {
    const px = r() * w, py = r() * h, ew = 6 + r() * 24, eh = 4 + r() * 12, rot = r() * Math.PI;
    x.fillStyle = cols[i % cols.length];
    for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { x.beginPath(); x.ellipse(px + ox, py + oy, ew, eh, rot, 0, TAU); x.fill(); }
  }
});
CAMO.wrapS = CAMO.wrapT = THREE.RepeatWrapping;

export async function buildSquad(terrain) {
  const [soldierGLTF, rifleGLTF, cannonGLTF] = await Promise.all([
    loadGLTF('three/Soldier.glb'),
    loadGLTF('models/bolt_action_rifle_7_62/bolt_action_rifle_7_62.gltf'),
    loadGLTF('models/cannon_01/cannon_01.gltf'),
  ]);
  // re-skin the armour: desert tan → coyote/multicam, red stripes → gunmetal
  soldierGLTF.scene.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.material;
    o.material = new THREE.MeshStandardMaterial({ name: src.name, map: src.map, normalMap: src.normalMap, normalScale: src.normalScale, metalnessMap: src.metalnessMap, roughnessMap: src.roughnessMap, color: src.color, metalness: src.metalness, transparent: src.transparent, alphaTest: src.alphaTest });
    o.material.onBeforeCompile = (sh) => {
      sh.uniforms.tCamo = { value: CAMO };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tCamo;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec3 c = diffuseColor.rgb;
            float lum = dot(c, vec3(.299, .587, .114));
            // diffuseColor is linear here: the sRGB tan plates (~0.75) are ~0.4 linear
            float red = smoothstep(.04, .14, c.r - max(c.g, c.b) * 1.6);
            float tanMask = smoothstep(.08, .2, lum) * smoothstep(-.01, .03, c.r - c.b) * (1. - red);
            #ifdef USE_MAP
              vec3 camo = texture2D(tCamo, vMapUv * 3.).rgb;
            #else
              vec3 camo = vec3(.3, .26, .18);
            #endif
            vec3 coyote = camo * (.5 + lum * 1.2);
            c = mix(c, coyote, tanMask * .92);
            c = mix(c, vec3(lum * .18), red);
            c *= vec3(.9, .92, .86);
            diffuseColor.rgb = c;
          }`);
    };
    o.material.customProgramCacheKey = () => 'soldier-coyote-camo';
    o.material.roughness = 0.85;
    o.material.needsUpdate = true;
  });
  const rifleProto = prepareRifle(rifleGLTF);
  const clips = Object.fromEntries(soldierGLTF.animations.map((a) => [a.name, a]));

  const members = ROSTER.map((m) => ({ ...m, copies: [] }));
  for (const m of members) {
    if (m.role === 'cannon') {
      m.y0 = height(m.x, m.zl);
      m.crew = { d: m.d - 2.2 * 1, z: m.zl + 2.6 };
    }
    for (const j of COPIES) {
      const c = { j, kick: 0 };
      // operator
      const body = cloneSkinned(soldierGLTF.scene);
      body.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      const bones = {};
      body.traverse((o) => { if (o.isBone) bones[o.name.replace('mixamorig', '')] = o; });
      const root = new THREE.Group();
      root.rotation.order = 'YXZ';
      root.add(body);
      terrain.add(root);
      const mixer = new THREE.AnimationMixer(body);
      const act = {};
      for (const name of ['Idle', 'Run', 'Walk']) { act[name] = mixer.clipAction(clips[name]); act[name].play(); act[name].setEffectiveWeight(0); }
      const rifle = rifleProto.clone(true);
      terrain.add(rifle);
      Object.assign(c, { root, body, bones, mixer, act, rifle });
      if (m.role === 'cannon') {
        const gun = prepareCannon({ scene: cannonGLTF.scene.clone(true) });
        gun.root.scale.setScalar(CANNON_S);
        terrain.add(gun.root);
        c.gun = gun;
      }
      m.copies.push(c);
    }
  }
  // cannon geometry facts (same for every copy)
  const g0 = members.find((m) => m.role === 'cannon').copies[0].gun;
  const CANNON = { pivotLocal: g0.pivotLocal.clone().multiplyScalar(CANNON_S), muzzle: g0.muzzleDist * CANNON_S, lift: -g0.groundY * CANNON_S };

  /** World-space trunnion of a cannon copy for a given yaw and scroll offset. */
  function cannonPivotWorld(m, j, off, yaw, out) {
    return out.copy(CANNON.pivotLocal).applyAxisAngle(up, yaw).add(tmpV.set(m.x, m.y0 + CANNON.lift, m.zl + P * j + off));
  }
  /** Traverse/elevate the gun, slide the carriage back on recoil and roll the wheels. */
  function poseCannon(m, c, aim, recoil) {
    const g = c.gun;
    g.root.position.set(m.x, m.y0 + CANNON.lift, m.zl + P * c.j);
    g.root.rotation.set(0, aim.yaw, 0);
    const back = 0.9 * recoil;
    g.root.position.x += Math.sin(aim.yaw) * back;
    g.root.position.z += Math.cos(aim.yaw) * back;
    g.pivot.rotation.x = aim.pitch;
    g.recoilBarrel.position.z = 0.12 * recoil;
  }
  return { members, CANNON, rifleLength: rifleProto.userData.length || RIFLE_LEN, poseMember, poseCannon, cannonPivotWorld };
}

// ── per-frame posing ──
const tmpV = V3(), aimDir = V3(), anchor = V3(), grip = V3(), fore = V3(), pole = V3(), right = V3(), fwd = V3(), up = V3(0, 1, 0);
const rifleQ = new THREE.Quaternion(), eul = new THREE.Euler(0, 0, 0, 'YXZ');
/**
 * Pose one member copy. `aim` = {yaw, pitch} toward the target; `knock` = seconds since
 * being knocked flat (−1 if standing); `off` = current terrain scroll offset.
 */
function poseMember(m, c, t, st, aim, knock, off) {
  const { root, body, bones, act, mixer, rifle } = c;
  const isCannon = m.role === 'cannon';
  // where the operator stands (cannon crew kneels beside the gun)
  let x = st.x, z = st.z;
  if (isCannon) { z = m.crew.z; x = riverX(z) + m.side * m.crew.d; }
  const y = height(x, z);
  root.position.set(x, y, z + P * c.j);
  // gait: idle (time-warped to whole cycles per loop), or run for the scouts
  const run = m.role === 'runner' ? smooth(0.02, 0.3, st.run) : 0;
  const idleT = wrap((t / LOOP) * 4 + m.i * 0.137, 1) * act.Idle.getClip().duration;
  const runT = wrap(st.phase * 7 + 0.25, 1) * act.Run.getClip().duration;
  act.Idle.time = idleT; act.Idle.setEffectiveWeight(1 - run);
  act.Run.time = runT; act.Run.setEffectiveWeight(run);
  act.Walk.setEffectiveWeight(0);
  mixer.update(0);
  let yaw = aim.yaw, pitch = aim.pitch;
  if (run > 0) { yaw = lerpAngle(aim.yaw, st.dir > 0 ? Math.PI : 0, run); pitch = lerp(aim.pitch, -0.55, run); }
  root.rotation.set(0, yaw, 0);
  root.updateMatrixWorld(true);

  const kneel = m.role === 'kneel' || isCannon;
  fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  root.getWorldPosition(tmpV);
  const base = tmpV.clone();
  if (kneel) {
    // drop the hips and plant the feet: left foot forward, right knee on the ground
    const hips = bones.Hips, hp = hips.getWorldPosition(V3());
    const want = base.clone().addScaledVector(up, 0.56).addScaledVector(fwd, -0.06);
    hips.position.add(hips.parent.worldToLocal(want.clone()).sub(hips.parent.worldToLocal(hp.clone())));
    hips.updateMatrixWorld(true);
    const lf = base.clone().addScaledVector(fwd, 0.42).addScaledVector(right, -0.14).addScaledVector(up, 0.1);
    const rf = base.clone().addScaledVector(fwd, -0.5).addScaledVector(right, 0.14).addScaledVector(up, 0.09);
    solveTwoBone(bones.LeftUpLeg, bones.LeftLeg, bones.LeftFoot, lf, pole.copy(fwd).addScaledVector(up, 0.6));
    solveTwoBone(bones.RightUpLeg, bones.RightLeg, bones.RightFoot, rf, pole.copy(fwd).addScaledVector(up, -0.4));
  }

  // rifle: butt in the right shoulder pocket, pointed along the aim (with recoil)
  const kick = c.kick;
  eul.set(pitch + kick * 0.09, yaw, 0);
  rifleQ.setFromEuler(eul);
  aimDir.set(0, 0, -1).applyQuaternion(rifleQ);
  anchor.copy(base).addScaledVector(up, kneel ? SHOULDER_H.kneel : SHOULDER_H.stand).addScaledVector(right, 0.17).addScaledVector(fwd, 0.04).addScaledVector(aimDir, -kick * 0.05);
  if (run > 0) anchor.addScaledVector(up, -0.22 * run).addScaledVector(right, -0.06 * run).addScaledVector(fwd, 0.18 * run);
  rifle.position.copy(anchor).sub(rifle.parent.position);
  rifle.quaternion.copy(rifleQ);
  rifle.updateMatrixWorld(true);
  // hands onto the rifle: firing hand at the grip, support hand under the fore-end
  grip.set(0, -0.07, -0.3).applyQuaternion(rifleQ).add(anchor);
  fore.set(0, -0.045, -0.6).applyQuaternion(rifleQ).add(anchor);
  if (knock < 0) {
    solveTwoBone(bones.RightArm, bones.RightForeArm, bones.RightHand, grip, pole.copy(right).multiplyScalar(0.7).addScaledVector(up, -1).addScaledVector(fwd, -0.2));
    solveTwoBone(bones.LeftArm, bones.LeftForeArm, bones.LeftHand, fore, pole.copy(right).multiplyScalar(-0.5).addScaledVector(up, -1));
    // fingers along the rifle
    if (bones.LeftHandMiddle1) swing(bones.LeftHand, bones.LeftHandMiddle1.getWorldPosition(V3()), fore.clone().addScaledVector(aimDir, 0.12));
    if (bones.RightHandMiddle1) swing(bones.RightHand, bones.RightHandMiddle1.getWorldPosition(V3()), grip.clone().addScaledVector(aimDir, 0.08).addScaledVector(up, -0.05));
  }
  // knocked flat by the crow: thrown back, on the ground, then back up
  if (knock >= 0) {
    const fling = smooth(0, 0.3, knock), down = fling * (1 - smooth(1.5, 2.5, knock));
    const slide = 2.4 * fling * (1 - smooth(1.6, 2.6, knock));
    root.position.addScaledVector(fwd, -slide);
    root.position.y += 0.9 * Math.sin(Math.PI * smooth(0, 0.35, knock));
    root.rotation.x = 1.4 * down;    // falls backward (forward is −z)
    root.updateMatrixWorld(true);
    rifle.position.copy(root.position).addScaledVector(fwd, 0.4).addScaledVector(right, 0.5).setY(root.position.y + 0.1);
    rifle.quaternion.setFromEuler(eul.set(0, yaw + 1.3, Math.PI / 2 * down));
  }
}
