// Combat: the squad's fire schedule, projectiles and effects, rounds striking the crow (it is
// armoured by its own plumage: bullets ricochet, shells detonate, it takes no damage), and the
// crow's forward strikes. Every event is resolved analytically from its firing time T, so
// any frame can be rendered independently and the loop stays seamless.
import * as THREE from 'three';
import { LOOP, P, SPEED, TAU, rng, smooth, lin, wrap, V3, canvasTex, scrollZ, scrollWraps } from './core.js';
import { crowPos, beakAt, crowFrame, bodySurface, BEAK_TIP, EYES } from './crow.js';
import { memberLocal, shoulderHeight, COPIES } from './squad.js';
import { height, riverX } from './world.js';

// ── where the squad aims: the middle of the crow's body ──
const AIM_OFF = V3(0, 0.05, -0.1);
export const crowCenter = (t, out = V3()) => crowPos(t, out).add(AIM_OFF);

// ── strikes: twice a loop the crow aims at three soldiers in turn and fires one bolt at each.
// Every shot is solved ahead of time (beak → the target's chest at the moment of impact),
// so every bolt hits.
const VOLLEYS = [1.2, 5.2];
const SHOTS_PER = 3, SHOT_GAP = 0.75;            // one aimed shot every 0.75 s
const SHOT_SIDES = [[1, -1, 1], [-1, 1, -1]];    // preferred bank for each shot
const AIM_IN = 0.5, AIM_OUT = 0.35;              // turn-to-target before / settle after firing
const BOLT_SPEED = 75, KNOCK_LEN = 2.6;
const TARGET_Z = [-44, -14];                     // targets must be clearly ahead of the camera

const WEAPON = {
  rifle: { speed: 230, loft: 0, strength: 0.45, flash: 0.45, smoke: 0.35, type: 'tracer' },
  cannon: { speed: 75, loft: 0.09, strength: 1.7, flash: 2.6, smoke: 2.2, type: 'ball' },
};
const ROLE_FIRE = {
  rifle: (b) => [0, 1, 2, 3].flatMap((k) => [0, 1, 2].map((r) => b + k * 2 + r * 0.11)),
  kneel: (b) => [0, 1, 2, 3, 4, 5].map((k) => b + (k * LOOP) / 6),
  runner: () => [2.65, 6.65].flatMap((s) => [0, 1, 2, 3].map((r) => s + r * 0.13)),
  cannon: (b) => [b, b + 4],
};
const WINDOW = { back: [-95, -7], front: [7, 95] };      // shooters fire only from in front of the camera

export function buildCombat(scene, { squad, crow }) {
  const members = squad.members;
  // fire schedule
  const FIRE = [];
  members.forEach((m, mi) => {
    m.weapon = m.role === 'cannon' ? 'cannon' : 'rifle';
    m.times = ROLE_FIRE[m.role]((mi * 0.731) % 2).map((tf) => wrap(tf, LOOP)).sort((a, b) => a - b);
    m.times.forEach((tf, k) => {
      const r = rng(1000 + mi * 97 + k * 13);
      FIRE.push({ m: mi, tf, jit: [(r() - 0.5) * 0.6, (r() - 0.5) * 0.5, (r() - 0.5) * 0.6], seed: 5000 + mi * 131 + k });
    });
  });
  let facing = 'back';
  const occurrences = (t0, t) => { const base = t0 + LOOP * Math.floor((t - t0) / LOOP); return [base, base - LOOP]; };

  // ── geometry of a shot ──
  const up = V3(0, 1, 0), eul = new THREE.Euler(0, 0, 0, 'YXZ'), qq = new THREE.Quaternion();
  const yawOf = (d) => Math.atan2(-d.x, -d.z), pitchOf = (d) => Math.asin(Math.max(-1, Math.min(1, d.y)));
  const aimAt = (W, from, t, out) => { crowCenter(t, out); out.y += from.distanceTo(out) * W.loft; return out; };
  /** Shoulder anchor (world) of a member's copy j at time T, plus its aim. */
  function rifleState(m, st, j, T, out = {}) {
    const off = scrollZ(T);
    const base = V3(st.x, st.y, st.z + P * j + off);
    if (m.role === 'cannon') { const cz = m.crew.z, cx = riverX(cz) + m.side * m.crew.d; base.set(cx, height(cx, cz), cz + P * j + off); }
    const tgt = crowCenter(T, V3());
    const flat = tgt.clone().sub(base); flat.y = 0;
    const yaw = Math.atan2(-flat.x, -flat.z);
    const right = V3(Math.cos(yaw), 0, -Math.sin(yaw)), fwd = V3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const anchor = base.clone().addScaledVector(up, shoulderHeight(m)).addScaledVector(right, 0.17).addScaledVector(fwd, 0.04);
    const dir = tgt.sub(anchor).normalize();
    return Object.assign(out, { anchor, dir, yaw: yawOf(dir), pitch: pitchOf(dir) });
  }
  function cannonState(m, j, T) {
    const off = scrollZ(T), W = WEAPON.cannon;
    const rootPos = V3(m.x, m.y0, m.zl + P * j + off);
    const tgt0 = crowCenter(T, V3());
    const yaw0 = Math.atan2(-(tgt0.x - rootPos.x), -(tgt0.z - rootPos.z));
    const pivot = squad.cannonPivotWorld(m, j, off, yaw0, V3());
    const tgt = aimAt(W, pivot, T, V3());
    const dir = tgt.sub(pivot).normalize();
    return { pivot, dir, yaw: yawOf(dir), pitch: pitchOf(dir), muzzle: pivot.clone().addScaledVector(dir, squad.CANNON.muzzle) };
  }
  const st0 = {};
  function resolve(s, T) {
    const m = members[s.m], W = WEAPON[m.weapon], [a, b] = WINDOW[facing], off = scrollZ(T);
    const st = memberLocal(m, T, st0);
    const zl = m.role === 'cannon' ? m.zl : st.z;
    const j = COPIES.find((jj) => { const z = zl + P * jj + off; return z >= a && z <= b; });
    if (j === undefined) return null;
    let O, dir;
    if (m.role === 'cannon') { const cs = cannonState(m, j, T); O = cs.muzzle; dir = cs.dir; }
    else {
      const rs = rifleState(m, st, j, T);
      qq.setFromEuler(eul.set(rs.pitch, rs.yaw, 0));
      O = V3(0, -0.01, -squad.rifleLength).applyQuaternion(qq).add(rs.anchor);
      dir = rs.dir;
    }
    // where on the body it lands: the side facing the shooter, spread over chest, flanks and back
    let dur = O.distanceTo(crowCenter(T, V3())) / W.speed, I = V3(), n = V3();
    for (let it = 0; it < 3; it++) {
      const F = crowFrame(T + dur, crowAim(T + dur));
      const toShooter = O.clone().applyMatrix4(F.clone().invert()).normalize();   // crow-local
      const th = Math.atan2(toShooter.x, toShooter.y / 0.86) + s.jit[0] * 1.4;
      const z = Math.max(-0.11, Math.min(0.08, -0.02 + toShooter.z * 0.06 + s.jit[2] * 0.12));
      bodySurface(z, th, I, n);
      I.applyMatrix4(F);
      n.transformDirection(F);
      dur = O.distanceTo(I) / W.speed;
    }
    const v = I.clone().sub(O).normalize();
    const R = v.clone().addScaledVector(n, -2 * v.dot(n)).normalize();         // ricochet direction
    return { m, W, j, O, I, n, v, R, dir, dur, arc: (O.distanceTo(I) * W.loft) / 4 };
  }
  const flightPos = (e, s, out) => out.copy(e.O).lerp(e.I, s).add(V3(0, 4 * s * (1 - s) * e.arc, 0));

  // ── strikes (precomputed once: the scene is periodic, so every loop repeats them exactly) ──
  const yawOfV = (d) => Math.atan2(-d.x, -d.z);
  const chestH = (m) => shoulderHeight(m) - 0.25;
  /** World chest point of member m, copy j (as placed at time T0), at time tt. */
  function chestAt(m, j, T0, tt, st = {}) {
    memberLocal(m, tt, st);
    return V3(st.x, st.y + chestH(m), st.z + P * j + scrollZ(T0) + SPEED * (tt - T0));
  }
  function aimFor(T, I) {
    const d = I.clone().sub(crowPos(T, V3())).normalize();
    return { atk: 1, yaw: Math.max(-0.7, Math.min(0.7, yawOfV(d))) * 0.85, pitch: Math.max(-0.55, Math.min(0.15, Math.asin(d.y))) - 0.06 };
  }
  const SHOTS = [];
  {
    const used = new Set();
    VOLLEYS.forEach((T0, v) => {
      for (let k = 0; k < SHOTS_PER; k++) {
        const T = T0 + k * SHOT_GAP, side = SHOT_SIDES[v][k], st = {};
        let best = null, bs = Infinity;
        for (const m of members) {
          if (m.role === 'cannon' || used.has(m.i)) continue;
          for (const j of COPIES) {
            const c0 = chestAt(m, j, T, T, st), c1 = chestAt(m, j, T, T + 0.6, st);
            if (c0.z < TARGET_Z[0] || c1.z > TARGET_Z[1]) continue;
            const score = Math.abs(c1.z + 26) + (m.side === side ? 0 : 20) + (m.role === 'runner' ? 4 : 0);
            if (score < bs) { bs = score; best = { m, j }; }
          }
        }
        if (!best) continue;
        used.add(best.m.i);
        // solve: aim depends on the impact point, which depends on the flight time
        let I = chestAt(best.m, best.j, T, T + 0.4), O, dur = 0.4, aim;
        for (let it = 0; it < 6; it++) {
          aim = aimFor(T, I);
          O = beakAt(T, aim, V3());
          dur = O.distanceTo(I) / BOLT_SPEED;
          I = chestAt(best.m, best.j, T, T + dur, st);
        }
        SHOTS.push({ i: SHOTS.length, T, m: best.m, j: best.j, O, I, dur, Ti: T + dur, aim, gy: st.y, dir: I.clone().sub(O).normalize() });
      }
    });
  }
  const occ = (t0, t) => { const base = t0 + LOOP * Math.floor((t - t0) / LOOP); return [base + LOOP, base, base - LOOP]; };
  /** How long ago member mi was knocked flat (−1 if on their feet). */
  function knockAge(mi, t) {
    for (const sh of SHOTS) if (sh.m.i === mi) for (const Ti of occ(sh.Ti, t)) if (t >= Ti && t - Ti < KNOCK_LEN) return t - Ti;
    return -1;
  }
  /** The crow's aim at time t: it turns to each target in turn, fires, and settles. */
  function crowAim(t) {
    let atk = 0, yaw = 0, pitch = 0, wsum = 0;
    for (const sh of SHOTS) for (const T of occ(sh.T, t)) {
      const w = smooth(T - AIM_IN, T - 0.1, t) * (1 - smooth(T + 0.1, T + AIM_OUT, t));
      if (w <= 0) continue;
      atk = Math.max(atk, w); yaw += w * sh.aim.yaw; pitch += w * sh.aim.pitch; wsum += w;
    }
    if (wsum > 1) { yaw /= wsum; pitch /= wsum; }
    return { atk, yaw, pitch };
  }

  // ── effect pools ──
  const fx = new THREE.Group();
  scene.add(fx);
  const radial = (stops) => canvasTex(128, (x, w, h) => { const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); stops.forEach(([o, c]) => g.addColorStop(o, c)); x.fillStyle = g; x.fillRect(0, 0, w, h); });
  const GLOW = radial([[0, 'rgba(255,255,255,1)'], [0.2, 'rgba(255,255,255,.65)'], [0.5, 'rgba(255,255,255,.15)'], [1, 'rgba(255,255,255,0)']]);
  const FIRE_TEX = radial([[0, 'rgba(255,250,235,1)'], [0.25, 'rgba(255,200,110,.9)'], [0.55, 'rgba(240,110,30,.45)'], [1, 'rgba(120,30,0,0)']]);
  // billowing smoke puff: fbm noise inside a soft round mask, lit from above
  const SMOKE = canvasTex(256, (x, w, h) => {
    const r = rng(99), img = x.createImageData(w, h);
    const perm = Array.from({ length: 512 }, () => r());
    const hash = (i, j) => perm[((i & 255) + ((j & 255) * 57)) & 511];
    const vn = (px, py) => { const i = Math.floor(px), j = Math.floor(py), fx = px - i, fy = py - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; };
    const fbm = (px, py) => { let s = 0, a = 0.5; for (let k = 0; k < 5; k++) { s += a * vn(px, py); px *= 2.03; py *= 2.03; a *= 0.5; } return s; };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const u = i / w - 0.5, v = j / h - 0.5, d = Math.hypot(u, v) * 2;
      const n = fbm(i / 32, j / 32), billow = fbm(i / 18 + 7, j / 18 + 3);
      const a = Math.max(0, Math.min(1, (1 - d * (0.85 + 0.5 * n)) * 1.6)) * (0.55 + 0.45 * billow);
      const shade = 0.7 + 0.3 * (0.5 - v) + 0.15 * (billow - 0.5);
      const k = (j * w + i) * 4, c = Math.min(255, 255 * shade);
      img.data[k] = c; img.data[k + 1] = c; img.data[k + 2] = c * 0.98; img.data[k + 3] = 255 * a * a;
    }
    x.putImageData(img, 0, 0);
  });
  function pool(n, make) {
    const items = Array.from({ length: n }, () => { const o = make(); o.visible = false; fx.add(o); return o; });
    let i = 0;
    return { begin() { i = 0; items.forEach((o) => (o.visible = false)); }, next() { const o = items[i++ % n]; o.visible = true; return o; } };
  }
  const sprite = (map, color, additive) => new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
  const tracerGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 6).rotateX(Math.PI / 2);
  const ironMat = new THREE.MeshStandardMaterial({ color: lin(0.03, 0.028, 0.026), metalness: 0.85, roughness: 0.5 });
  const P_TRACER = pool(80, () => new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: lin(7, 3.6, 1.2), transparent: true })));
  const P_BALL = pool(8, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), ironMat); m.castShadow = true; return m; });
  const P_FLASH = pool(40, () => sprite(FIRE_TEX, lin(3, 2.2, 1.3), true));
  const P_GLOW = pool(30, () => sprite(GLOW, lin(3.5, 2, 0.8), true));
  const P_FIRE = pool(24, () => sprite(FIRE_TEX, lin(2.6, 1.6, 0.8), true));
  const P_SMOKE = pool(260, () => sprite(SMOKE, lin(0.72, 0.7, 0.67), false));
  const P_DUST = pool(24, () => sprite(SMOKE, lin(0.22, 0.17, 0.11), false));
  const boltGeo = new THREE.CylinderGeometry(0.17, 0.17, 1, 10).rotateX(Math.PI / 2);
  const P_BOLT = pool(4, () => new THREE.Mesh(boltGeo, new THREE.MeshBasicMaterial({ color: lin(7, 4.2, 1.4), transparent: true })));
  const P_RING = pool(6, () => new THREE.Mesh(new THREE.RingGeometry(0.6, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: lin(0.9, 0.62, 0.3), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })));
  const beamGeo = new THREE.CylinderGeometry(0.045, 0.045, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  const P_BEAM = pool(4, () => new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: lin(2.4, 1.2, 0.35), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
  const POOLS = [P_TRACER, P_BALL, P_FLASH, P_GLOW, P_FIRE, P_SMOKE, P_DUST, P_BOLT, P_RING, P_BEAM];
  const SPARK_MAX = 900;
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARK_MAX * 3), 3));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SPARK_MAX * 3), 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ size: 0.16, map: GLOW, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true }));
  sparks.frustumCulled = false;
  fx.add(sparks);

  const p1 = V3(), p2 = V3(), p3 = V3(), tmp = V3();
  const glow = (pl, pos, scale, opacity = 1) => { const g = pl.next(); g.position.copy(pos); g.scale.setScalar(scale); g.material.opacity = opacity; return g; };
  const puff = (pl, pos, scale, opacity, rot) => { const s = pl.next(); s.position.copy(pos); s.scale.setScalar(scale); s.material.opacity = opacity; s.material.rotation = rot; };
  let sparkCount = 0;
  const spark = (pos, r, g, b) => { if (sparkCount >= SPARK_MAX) return; sparkGeo.attributes.position.array.set([pos.x, pos.y, pos.z], sparkCount * 3); sparkGeo.attributes.color.array.set([r, g, b], sparkCount * 3); sparkCount++; };

  function drawShot(s, e, age, t, T) {
    const W = e.W, type = W.type, drift = SPEED * age;
    const jNow = e.j + (scrollWraps(t) - scrollWraps(T));
    const c = e.m.copies.find((cc) => cc.j === jNow);
    if (c) {
      if (type === 'ball') c.recoil = Math.max(c.recoil || 0, smooth(0, 0.05, age) * (1 - smooth(0.35, 2.4, age)));
      else if (age < 0.12) c.kick = Math.max(c.kick, 1 - age / 0.12);
    }
    // muzzle flash + smoke drifting with the ground
    if (type === 'ball') {
      // black-powder blast: white-hot flash, a fireball, then a dense white cloud that
      // jets out along the barrel, billows, rises and drifts away with the ground
      if (age < 0.09) glow(P_FLASH, p1.copy(e.O).addScaledVector(e.dir, 0.6), 7 * (1 - age / 0.09));
      if (age < 0.25) for (let i = 0; i < 3; i++) glow(P_FIRE, p1.copy(e.O).addScaledVector(e.dir, 0.5 + i * 0.8 + age * 6), (1.6 + age * 9) * (1 - i * 0.2), Math.pow(1 - age / 0.25, 1.4));
      if (age < 6) {
        const k = age / 6;
        for (let i = 0; i < 9; i++) {
          const along = (1 - Math.exp(-age * (5 - i * 0.35))) * (0.8 + i * 1.05);
          p1.copy(e.O).addScaledVector(e.dir, along);
          p1.y += age * (0.35 + i * 0.05) + Math.sin(s.seed + i * 3) * 0.3 * age;
          p1.x += Math.sin(s.seed * 1.7 + i) * age * 0.5; p1.z += drift + Math.cos(s.seed + i) * age * 0.4;
          puff(P_SMOKE, p1, (0.9 + i * 0.22) * (1 + age * 1.7), 0.85 * Math.pow(1 - k, 1.3) * smooth(0, 0.05, age), s.seed + i * 2.1 + age * 0.15);
        }
      }
    } else {
      if (age < 0.05) glow(P_FLASH, p1.copy(e.O).addScaledVector(e.dir, 0.15), 0.9 * (1 - age * 18));
      if (age < 0.8) {
        p1.copy(e.O).addScaledVector(e.dir, (1 - Math.exp(-age * 6)) * 0.5); p1.y += age * 0.4; p1.z += drift;
        puff(P_SMOKE, p1, 0.35 + age * 1.2, 0.3 * Math.pow(1 - age / 0.8, 1.5) * smooth(0, 0.03, age), s.seed + age);
      }
    }
    if (age < e.dur) {
      const sp = age / e.dur;
      flightPos(e, sp, p1); flightPos(e, Math.min(1, sp + 0.02), p2);
      if (type === 'tracer') {
        const tr = P_TRACER.next(); tr.position.copy(p1); tr.lookAt(p2); tr.scale.set(1, 1, 4); tr.material.opacity = 1;
      } else {
        P_BALL.next().position.copy(p1);
        glow(P_GLOW, p3.copy(p1).addScaledVector(e.dir, -0.16), 0.45 + 0.15 * Math.sin(age * 60), 0.9);   // lit fuse
        for (let i = 1; i <= 4; i++) if (sp - i * 0.03 > 0) puff(P_SMOKE, flightPos(e, sp - i * 0.03, p3).setZ(p3.z + i * 0.3), 0.3 + i * 0.12, 0.18 / i, s.seed + i);
      }
      return;
    }
    // ── it hits the crow. The crow doesn't care. ──
    const ha = age - e.dur;
    const r = rng(s.seed);
    if (type === 'tracer') {
      // bullet strikes the feathers and ricochets off the body in a spray of sparks
      if (ha < 0.06) glow(P_FLASH, e.I, 0.9 * (1 - ha / 0.06), 1);
      if (ha < 0.5) {
        const fade = 1 - ha / 0.5;
        for (let i = 0; i < 9; i++) {
          tmp.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.9).add(e.R).normalize();
          p1.copy(e.I).addScaledVector(tmp, (5 + r() * 11) * ha); p1.y -= 4.9 * ha * ha; p1.z += SPEED * ha;
          spark(p1, 3.4 * fade, 2.2 * fade, 1 * fade);
        }
      }
      if (ha < 0.3) { const tr = P_TRACER.next(); tr.position.copy(e.I).addScaledVector(e.R, 70 * ha + 0.6); tr.lookAt(p2.copy(tr.position).add(e.R)); tr.scale.set(1, 1, 3.5); tr.material.opacity = 1 - ha / 0.3; }
      return;
    }
    // shell detonates on contact: white flash, an expanding fireball, debris and a smoke cloud
    // that the crow flies straight out of (the air, like the ground, streams past at SPEED)
    const wind = (out) => out.setZ(out.z + SPEED * ha);
    if (ha < 0.08) glow(P_FLASH, e.I, 4 * (1 - ha / 0.08), 1);
    if (ha < 0.55) for (let i = 0; i < 5; i++) {
      tmp.set(r() - 0.5, r() - 0.4, r() - 0.5).normalize();
      p1.copy(e.I).addScaledVector(tmp, (0.4 + i * 0.25) * (0.3 + ha * 4)).addScaledVector(e.n, 0.3);
      glow(P_FIRE, wind(p1), (1.2 + ha * 7) * (1 - i * 0.1), Math.pow(1 - ha / 0.55, 1.3));
    }
    if (ha < 1.1) {
      const fade = 1 - ha / 1.1;
      for (let i = 0; i < 28; i++) {
        tmp.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize().addScaledVector(e.n, 0.5).normalize();
        p1.copy(e.I).addScaledVector(tmp, (8 + r() * 14) * ha); p1.y -= 4.9 * ha * ha;
        if (i % 4) spark(wind(p1), 3.2 * fade, 1.8 * fade, 0.6 * fade); else spark(wind(p1), 0.25 * fade, 0.2 * fade, 0.16 * fade);
      }
    }
    if (ha < 3.5) {
      const k = ha / 3.5;
      for (let i = 0; i < 6; i++) {
        p1.copy(e.I).addScaledVector(tmp.set(Math.sin(s.seed + i * 2.4), Math.cos(s.seed * 1.3 + i) * 0.6 + 0.2, Math.sin(s.seed * 0.7 + i * 1.7)), 0.5 + ha * 1.4);
        p1.y += ha * 0.5;
        const dark = smooth(0.05, 0.6, ha); // starts as fire-lit smoke, cools to grey
        puff(P_SMOKE, wind(p1), (1.1 + i * 0.2) * (1 + ha * 1.6), 0.7 * Math.pow(1 - k, 1.4) * smooth(0.04, 0.16, ha) * (0.6 + 0.4 * dark), s.seed + i * 1.9 + ha * 0.2);
      }
    }
  }

  function drawStrikes(t) {
    const aim = crowAim(t);
    if (aim.atk > 0.01) for (const eye of EYES) glow(P_GLOW, crow.rig.localToWorld(p1.copy(eye)), 0.25 + 0.8 * aim.atk, aim.atk);
    for (const sh of SHOTS) for (const T of occ(sh.T, t)) {
      const age = t - T;
      if (age < -AIM_IN || age > 3) continue;
      if (age < 0) {
        // locking on: a faint beam from the beak to the target, and a charge at the beak
        const k = 1 + age / AIM_IN;
        const beak = crow.rig.localToWorld(p1.copy(BEAK_TIP));
        const tgt = p2.copy(sh.I).setZ(sh.I.z - SPEED * (sh.Ti - t));   // where the target is now
        const beam = P_BEAM.next();
        beam.position.copy(beak);
        beam.lookAt(tgt);
        beam.scale.set(1, 1, beak.distanceTo(tgt));
        beam.material.opacity = 0.75 * smooth(0, 0.3, k) * (0.8 + 0.2 * Math.sin(t * 90));
        glow(P_GLOW, tgt, 1.1 + 0.4 * Math.sin(t * 40), 0.9 * smooth(0.2, 0.8, k));   // target lock
        glow(P_FLASH, beak, 0.25 + 1.3 * k, 0.4 + 0.6 * k);
        continue;
      }
      if (age < sh.dur) {
        const bolt = P_BOLT.next();
        bolt.position.copy(sh.O).lerp(sh.I, age / sh.dur);
        bolt.lookAt(p2.copy(bolt.position).add(sh.dir));
        bolt.scale.set(1, 1, 2.4); bolt.material.opacity = 1;
        glow(P_GLOW, bolt.position, 1.8, 1);
        if (age < 0.06) glow(P_FLASH, sh.O, 1.8 * (1 - age / 0.06));
        continue;
      }
      // direct hit on the soldier's chest: flash, a burst of sparks, a shock ring on the
      // ground under them and kicked-up dust (all of it moves with the ground)
      const ha = age - sh.dur, r = rng(9000 + sh.i * 31);
      const atI = (out) => out.copy(sh.I).setZ(sh.I.z + SPEED * ha);
      const atG = (out) => atI(out).setY(sh.gy + 0.06);
      if (ha < 0.14) glow(P_FLASH, atI(p1), 4.5 * (1 - ha / 0.14));
      if (ha < 0.35) glow(P_FIRE, atI(p1).addScaledVector(sh.dir, -0.3), 0.8 + ha * 7, Math.pow(1 - ha / 0.35, 1.4));
      if (ha < 0.6) { const ring = P_RING.next(); atG(ring.position); ring.scale.setScalar(0.6 + ha * 9); ring.material.opacity = 0.5 * Math.pow(1 - ha / 0.6, 2); }
      if (ha < 0.9) {
        const fade = 1 - ha / 0.9;
        for (let i = 0; i < 22; i++) {
          tmp.set(r() - 0.5, r() * 0.8, r() - 0.5).normalize().addScaledVector(sh.dir, 0.6).normalize();
          atI(p1).addScaledVector(tmp, (3 + r() * 7) * ha); p1.y -= 4.9 * ha * ha;
          if (p1.y < sh.gy) continue;
          spark(p1, 3.2 * fade, 2 * fade, 0.7 * fade);
        }
      }
      if (ha < 1.6) for (let i = 0; i < 3; i++) {
        atG(p1).add(tmp.set((i - 1) * (0.5 + ha * 0.7), 0.3 + ha * (0.6 + i * 0.2), (r() - 0.5) * 1.0));
        puff(P_DUST, p1, 0.9 + ha * 1.8 + i * 0.3, 0.45 * Math.pow(1 - ha / 1.6, 1.5) * smooth(0, 0.06, ha), sh.i * 3 + i * 1.7 + ha * 0.3);
      }
    }
  }

  // ── per-frame ──
  const aimTmp = {}, stTmp = {};
  function update(t, face, { showFx = true } = {}) {
    facing = face;
    POOLS.forEach((p) => p.begin());
    sparkCount = 0;
    for (const m of members) for (const c of m.copies) { c.kick = 0; c.recoil = 0; }
    for (const s of FIRE) for (const T of occurrences(s.tf, t)) {
      const age = t - T;
      if (age > 5.5 || knockAge(s.m, T) >= 0) continue;
      const e = resolve(s, T);
      if (e) drawShot(s, e, age, t, T);
    }
    drawStrikes(t);
    sparkGeo.setDrawRange(0, sparkCount);
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;
    // pose everyone toward the crow
    const off = scrollZ(t);
    for (const m of members) {
      const st = memberLocal(m, t, stTmp), knock = knockAge(m.i, t);
      for (const c of m.copies) {
        const rs = rifleState(m, st, c.j, t, aimTmp);
        squad.poseMember(m, c, t, st, rs, knock, off);
        if (m.role === 'cannon') { const cs = cannonState(m, c.j, t); squad.poseCannon(m, c, cs, c.recoil || 0); }
      }
    }
    fx.visible = showFx;
  }
  return { update, fx, crowAim, shots: SHOTS, fire: FIRE, resolve: (s, T, face = 'back') => { facing = face; return resolve(s, T); } };
}
