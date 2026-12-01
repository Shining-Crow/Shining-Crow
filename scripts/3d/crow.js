// A realistic crow, built from anatomy rather than imported.
//
// Modelled at real scale (metres; ~1.1 m wingspan) and scaled up by CROW_SCALE. Each wing is
// an articulated chain (shoulder → elbow → wrist) carrying individual feather cards:
// 10 "fingered" primaries, 11 secondaries, tertials and three rows of coverts; the tail is a
// fan of 12 rectrices. Plumage is glossy black with a blue-violet thin-film sheen. The
// wingbeat folds the wrist and twists the primaries on the upstroke, like a real corvid.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LOOP, TAU, lin, rng, smooth, canvasTex } from './core.js';

export const CROW_SCALE = 6;
export const FLAPS = 8;                 // wingbeats per loop (1 Hz)
export const BEAK_TIP = new THREE.Vector3(0, 0.016, -0.232); // crow-local (real scale)
export const EYES = [-1, 1].map((s) => new THREE.Vector3(s * 0.031, 0.034, -0.142));
/** The crow holds station over the valley (world scrolls past), bobbing with each wingbeat. */
export const crowPos = (t, out = new THREE.Vector3()) => out.set(Math.sin((TAU * t) / LOOP) * 0.7, 1.6 - Math.sin((TAU * FLAPS * t) / LOOP) * 0.16, 0);
/** The crow's banking (world group rotation) at time t. */
export const crowRot = (t, out = new THREE.Euler()) => out.set(0, Math.sin((TAU * t) / LOOP) * 0.05, Math.cos((TAU * t) / LOOP) * 0.1);
/** Body orientation inside the group: stroke pitch plus the aim toward a target. */
export function rigEuler(t, aim, out = new THREE.Euler()) {
  const ph = (TAU * FLAPS * t) / LOOP;
  return out.set(-0.03 * Math.cos(ph) + aim.pitch, aim.yaw, 0, 'YXZ');
}
// scratch hierarchy mirroring crow.group → rig, for analytic beak positions
const _g = new THREE.Object3D(), _r = new THREE.Object3D();
_g.add(_r);
/** The crow body's world matrix at time t for a given aim (matches the rendered crow exactly). */
export function crowFrame(t, aim) {
  _g.scale.setScalar(CROW_SCALE);
  crowPos(t, _g.position);
  crowRot(t, _g.rotation);
  rigEuler(t, aim, _r.rotation);
  _g.updateMatrixWorld(true);
  return _r.matrixWorld;
}
/** World position of the beak tip at time t for a given aim. */
export function beakAt(t, aim, out = new THREE.Vector3()) {
  return out.copy(BEAK_TIP).applyMatrix4(crowFrame(t, aim));
}

// Body profile (radius, z) in crow-local metres, −z = forward. The torso is this profile
// turned around z, squashed to 0.86 in y, with the head lifted and the belly flattened.
const BODY_PROFILE = [[0.0, -0.168], [0.016, -0.163], [0.03, -0.153], [0.039, -0.139], [0.041, -0.124], [0.038, -0.108], [0.043, -0.09], [0.054, -0.066], [0.063, -0.035], [0.066, -0.002], [0.063, 0.03], [0.055, 0.06], [0.042, 0.09], [0.029, 0.115], [0.017, 0.136], [0.0, 0.152]];
const bodyRadius = (z) => {
  for (let i = 1; i < BODY_PROFILE.length; i++) {
    const [r1, z1] = BODY_PROFILE[i], [r0, z0] = BODY_PROFILE[i - 1];
    if (z <= z1) return r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
  }
  return 0;
};
/**
 * A point on the crow's body surface (crow-local) at body station z and angle th around the
 * body axis (0 = top, ±π/2 = flanks, π = belly), plus its outward normal.
 */
export function bodySurface(z, th, out = new THREE.Vector3(), nrm = new THREE.Vector3()) {
  const r = bodyRadius(z), lift = 0.024 * smooth(-0.085, -0.135, z);
  let y = Math.cos(th) * r * 0.86;
  if (y < 0) y *= 1 + 0.12 * smooth(0, -0.06, z);
  out.set(Math.sin(th) * r, y + lift, z);
  const dr = (bodyRadius(z + 0.004) - bodyRadius(z - 0.004)) / 0.008;
  nrm.set(Math.sin(th) / r, Math.cos(th) / (0.86 * r), -dr / Math.max(r, 1e-3)).normalize();
  return out;
}

// ── textures ──
function featherTexture(kind) {
  // u across the feather, v from root (0) to tip (1)
  return canvasTex(256, (x, w, h) => {
    const r = rng(kind === 'primary' ? 3 : kind === 'covert' ? 7 : 5);
    x.clearRect(0, 0, w, h);
    const lead = kind === 'primary' ? 0.3 : 0.45, cx = w * (kind === 'primary' ? 0.38 : 0.5);
    const half = (v) => {
      const base = smooth(0, 0.1, v), tip = kind === 'covert' ? 1 - Math.pow(v, 3) : 1 - Math.pow(v, 5);
      const taper = kind === 'primary' ? 1 - 0.45 * smooth(0.55, 1, v) : 1;
      return Math.max(0, base * tip * taper);
    };
    // vanes
    for (let row = 0; row < h; row++) {
      const v = 1 - row / h, hw = half(v);
      if (hw <= 0) continue;
      const wl = hw * w * lead, wr = hw * w * (1 - lead) * (kind === 'primary' ? 1 : 0.95);
      const g = x.createLinearGradient(cx - wl, 0, cx + wr, 0);
      g.addColorStop(0, '#141419'); g.addColorStop(0.45, '#0b0b0f'); g.addColorStop(1, '#121217');
      x.fillStyle = g;
      x.fillRect(cx - wl, row, wl + wr, 1.2);
    }
    // barbs: fine lines sweeping toward the tip
    x.globalCompositeOperation = 'source-atop';
    x.lineWidth = 1;
    for (let i = 0; i < 260; i++) {
      const v = r(), row = (1 - v) * h, hw = half(v);
      const side = r() < 0.5 ? -1 : 1, len = hw * w * (side < 0 ? lead : 1 - lead);
      x.strokeStyle = `rgba(${40 + r() * 30},${40 + r() * 30},${50 + r() * 34},${0.25 + r() * 0.3})`;
      x.beginPath(); x.moveTo(cx, row); x.lineTo(cx + side * len, row - len * 0.55); x.stroke();
    }
    x.globalCompositeOperation = 'source-over';
    // rachis (shaft)
    x.strokeStyle = '#26262c';
    x.lineWidth = kind === 'covert' ? 2 : 3;
    x.beginPath(); x.moveTo(cx, h); x.lineTo(cx, h * 0.04); x.stroke();
  });
}
function bodyFeatherNormal() {
  // overlapping scale-like contour feathers, as a tangent-space normal map
  return canvasTex(256, (x, w, h) => {
    x.fillStyle = 'rgb(128,128,255)';
    x.fillRect(0, 0, w, h);
    const r = rng(17);
    for (let row = -1; row < 13; row++) for (let col = -1; col < 13; col++) {
      const px = (col + (row % 2) * 0.5) * (w / 12), py = row * (h / 12);
      const g = x.createRadialGradient(px, py - 6, 2, px, py, 16);
      g.addColorStop(0, 'rgb(128,150,240)');
      g.addColorStop(0.7, 'rgb(128,118,250)');
      g.addColorStop(1, 'rgb(128,128,255)');
      x.fillStyle = g;
      x.beginPath(); x.ellipse(px, py, 11 + r() * 3, 15, 0, 0, Math.PI); x.fill();
    }
  }, { srgb: false });
}

// ── geometry ──
// unit feather lying in XZ (normal +y), root at origin, length along +z, cambered
function featherGeometry() {
  const g = new THREE.PlaneGeometry(1, 1, 2, 6).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); // texture v: 0 at the root, 1 at the tip
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = p.getZ(i);
    p.setY(i, -0.06 * v * v - 0.05 * u * u + 0.02 * v);   // camber along and across
  }
  g.computeVertexNormals();
  return g;
}

// Rows of small contour feathers lying on the body surface, overlapping like shingles and
// pointing toward the tail — what makes a bird read as feathered rather than smooth.
function contourFeathers(prof, mat) {
  const r = rng(23), unit = featherGeometry(), parts = [];
  const radius = (z) => { for (let i = 1; i < prof.length; i++) { const [r1, z1] = prof[i], [r0, z0] = prof[i - 1]; if (z <= z1) return r0 + (r1 - r0) * (z - z0) / (z1 - z0); } return 0; };
  const lift = (z) => 0.024 * smooth(-0.085, -0.135, z);
  const m4 = new THREE.Matrix4(), X = V(), Y = V(), Z = V(), Pn = V();
  for (let zi = 0; zi < 22; zi++) {
    const z = -0.15 + zi * 0.0125, rr = radius(z);
    if (rr < 0.012) continue;
    const cols = Math.max(5, Math.round(rr * 230));
    for (let c = 0; c < cols; c++) {
      const th = -2.3 + (c + (zi % 2) * 0.5) / cols * 4.6;          // −130° … +130° from the top
      const y = Math.cos(th) * rr * 0.86 + lift(z), x = Math.sin(th) * rr;
      Pn.set(x, y, z);
      Y.set(Math.sin(th), Math.cos(th) / 0.86, 0).normalize();        // surface normal (approx.)
      Z.set(0, 0, 1).addScaledVector(Y, -Y.z).normalize();             // along the body, toward the tail
      X.crossVectors(Y, Z).normalize();
      const len = (z < -0.09 ? 0.028 : 0.05) * (0.85 + r() * 0.3), wid = len * 0.8;
      m4.makeBasis(X.multiplyScalar(wid), Y.clone().multiplyScalar(len * 0.5), Z.multiplyScalar(len)).setPosition(Pn.addScaledVector(Y, 0.0012));
      parts.push(unit.clone().applyMatrix4(m4));
    }
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
  mesh.castShadow = true;
  return mesh;
}
const V = () => new THREE.Vector3();

export function buildCrow() {
  const crow = new THREE.Group();
  const rig = new THREE.Group();          // real-scale rig inside the scaled group
  crow.add(rig);
  crow.scale.setScalar(CROW_SCALE);

  const plumage = (map, extra = {}) => new THREE.MeshPhysicalMaterial({
    color: map ? lin(0.05, 0.05, 0.06) : lin(0.012, 0.012, 0.015), map, alphaTest: map ? 0.5 : 0, side: map ? THREE.DoubleSide : THREE.FrontSide,
    // matte, with a faint blue-violet sheen: glossy settings mirror the sunset sky and read pale
    roughness: 0.55, metalness: 0.0, specularIntensity: 0.1, sheen: 0.35, sheenColor: lin(0.05, 0.07, 0.2), sheenRoughness: 0.45, envMapIntensity: 0.3,
    ...extra, // (no thin-film iridescence: it bypasses specularIntensity and turns the back gold)
  });
  const MAT = {
    primary: plumage(featherTexture('primary')),
    flight: plumage(featherTexture('secondary')),
    covert: plumage(featherTexture('covert')),
    body: plumage(null, { normalMap: bodyFeatherNormal(), normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.78 }),
    beak: new THREE.MeshPhysicalMaterial({ color: lin(0.025, 0.025, 0.028), roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.2 }),
    eye: new THREE.MeshPhysicalMaterial({ color: lin(0.01, 0.008, 0.006), roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0 }),
  };
  MAT.body.normalMap.wrapS = MAT.body.normalMap.wrapT = THREE.RepeatWrapping;
  MAT.body.normalMap.repeat.set(5, 3);

  // body + head (lathe profile along z; −z is forward)
  // one continuous profile from the beak base to the tail, sampled through a smooth spline
  const prof = BODY_PROFILE;
  const curve = new THREE.CatmullRomCurve3(prof.map(([r0, z]) => new THREE.Vector3(r0, z, 0)), false, 'centripetal');
  const pts = curve.getPoints(90).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y));
  pts[0].x = 0; pts[pts.length - 1].x = 0;
  const torso = new THREE.LatheGeometry(pts, 56).rotateX(Math.PI / 2).scale(1, 0.86, 1);
  { // lift the head and neck above the body line, flatten the belly a touch
    const p = torso.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const z = p.getZ(i), y = p.getY(i);
      p.setY(i, y + 0.024 * smooth(-0.085, -0.135, z) + (y < 0 ? 0.12 * y * smooth(0.0, -0.06, z) : 0));
    }
    torso.computeVertexNormals();
  }
  const torsoMesh = new THREE.Mesh(torso, MAT.body);
  rig.add(torsoMesh);
  rig.add(contourFeathers(prof, MAT.covert));
  // beak: heavy, slightly hooked upper mandible over a lower mandible
  const mandible = (len, r0, y0, hook) => {
    const g = new THREE.ConeGeometry(r0, len, 24, 8).rotateX(-Math.PI / 2).translate(0, 0, -len / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = -p.getZ(i) / len; p.setY(i, p.getY(i) * 0.82 - hook * k * k); p.setX(i, p.getX(i) * 0.72); }
    g.computeVertexNormals();
    return g.translate(0, y0, -0.162);
  };
  rig.add(new THREE.Mesh(mandible(0.07, 0.0165, 0.028, 0.012), MAT.beak));
  rig.add(new THREE.Mesh(mandible(0.058, 0.0115, 0.013, 0.002), MAT.beak));
  for (const e of EYES) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.0072, 16, 12), MAT.eye); m.position.copy(e); rig.add(m); }

  const unit = featherGeometry();
  const feather = (parent, mat, root, angle, len, width, lift = 0, roll = 0) => {
    const m = new THREE.Mesh(unit, mat);
    m.position.set(...root);
    m.position.y += lift;
    m.rotation.order = 'YXZ';
    m.rotation.set(-0.04 + roll * 0.2, angle, roll);
    m.scale.set(width, len * 0.6, len);   // camber scales with the feather
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  // wings
  const wings = [];
  for (const s of [-1, 1]) {
    const shoulder = new THREE.Group(); shoulder.position.set(s * 0.042, 0.03, -0.055); shoulder.rotation.order = 'YXZ';
    const elbow = new THREE.Group(); elbow.position.set(s * 0.09, 0, 0.004); elbow.rotation.order = 'YXZ';
    const wrist = new THREE.Group(); wrist.position.set(s * 0.112, 0, -0.004); wrist.rotation.order = 'YXZ';
    shoulder.add(elbow); elbow.add(wrist); rig.add(shoulder);
    // arm "flesh" — a soft leading edge (patagium)
    const arm = (len, r0, r1) => new THREE.Mesh(new THREE.CapsuleGeometry((r0 + r1) / 2 * 0.7, len, 6, 12).rotateZ(Math.PI / 2).scale(1, 0.3, 1.3).translate(s * len / 2, 0.002, -0.002), MAT.covert);
    shoulder.add(arm(0.09, 0.02, 0.016)); elbow.add(arm(0.11, 0.014, 0.011)); wrist.add(arm(0.06, 0.01, 0.007));
    // feathers: angle is measured from straight back (+z) toward the wing tip
    const dir = (deg) => s * (deg * Math.PI / 180);
    const secondaries = [], primaries = [];
    for (let i = 0; i < 11; i++) {
      const k = i / 10;
      secondaries.push(feather(elbow, MAT.flight, [s * (0.008 + k * 0.1), -0.002, 0.004], dir(6 + k * 14), 0.142 - k * 0.006, 0.058, -i * 0.0009));
    }
    for (let i = 0; i < 3; i++) feather(shoulder, MAT.flight, [s * (0.04 + i * 0.022), -0.001, 0.006], dir(-4 + i * 4), 0.12 - i * 0.008, 0.06);
    const PLEN = [0.165, 0.178, 0.192, 0.207, 0.222, 0.236, 0.246, 0.248, 0.238, 0.206];
    for (let i = 0; i < 10; i++) {
      const k = i / 9;
      const m = feather(wrist, MAT.primary, [s * (0.004 + k * 0.058), -0.003 - i * 0.0004, 0.0], dir(24 + k * 58), PLEN[i], 0.05 - k * 0.012);
      m.userData.base = 24 + k * 58;
      primaries.push(m);
    }
    // coverts (top), shorter rows over the flight-feather bases
    for (let row = 0; row < 3; row++) {
      const n = 14 - row * 2, lift = 0.004 + row * 0.003, len = [0.075, 0.052, 0.034][row];
      for (let i = 0; i < n; i++) {
        const k = i / (n - 1);
        if (k < 0.55) feather(shoulder, MAT.covert, [s * (0.01 + k / 0.55 * 0.085), lift * 0.5, 0.004 + row * 0.01], dir(4 + k * 10), len, 0.05);
        else feather(elbow, MAT.covert, [s * ((k - 0.55) / 0.45 * 0.105), lift * 0.5, 0.004 + row * 0.01], dir(8 + k * 12), len, 0.048);
      }
    }
    for (let i = 0; i < 6; i++) feather(wrist, MAT.covert, [s * (0.005 + i * 0.01), 0.002, 0.004], dir(30 + i * 9), 0.065 - i * 0.003, 0.045);
    // under-wing coverts (seen in the downstroke)
    for (let i = 0; i < 10; i++) feather(i < 5 ? shoulder : elbow, MAT.covert, [s * (0.01 + (i % 5) * 0.02), -0.005, 0], dir(8 + i * 2), 0.06, 0.03, 0, s * 0.04);
    wings.push({ s, shoulder, elbow, wrist, primaries, secondaries });
  }

  // tail: 12 rectrices, rounded fan
  const tail = new THREE.Group(); tail.position.set(0, 0.006, 0.12); rig.add(tail);
  const tailFeathers = [];
  for (let i = 0; i < 12; i++) {
    const k = (i - 5.5) / 5.5;
    tailFeathers.push(feather(tail, MAT.flight, [k * 0.012, -i * 0.0004 + Math.abs(k) * 0.002, 0], k * 0.36, 0.17 - Math.abs(k) * 0.018, 0.05));
  }
  for (let i = 0; i < 9; i++) { const k = (i - 4) / 4; feather(tail, MAT.covert, [k * 0.01, 0.006, -0.012], k * 0.25, 0.07, 0.03); }
  rig.traverse((o) => { if (o.isMesh) o.castShadow = true; });

  /**
   * Pose at time t. `aim` = { atk (0..1), yaw, pitch }: the body turns toward the current
   * target and the wings lift as it strikes. A bare number is treated as a dip-only attack.
   */
  function pose(t, aim = 0) {
    if (typeof aim === 'number') aim = { atk: aim, yaw: 0, pitch: -0.22 * aim };
    const attack = aim.atk;
    const ph = (TAU * FLAPS * t) / LOOP;
    const up = Math.max(0, Math.cos(ph));                // >0 while the wings rise (upstroke)
    const fold = 0.62 * smooth(0.15, 1, up) * (1 - 0.4 * attack);
    const elev = 0.62 * Math.sin(ph) + 0.12 + 0.3 * attack;
    for (const w of wings) {
      w.shoulder.rotation.set(0.05 - 0.12 * Math.cos(ph), w.s * (0.14 * Math.sin(ph) - 0.12 * fold), w.s * elev);
      w.elbow.rotation.set(0, -w.s * 0.42 * fold, w.s * 0.12 * Math.sin(ph - 0.6));
      w.wrist.rotation.set(0.35 * fold, -w.s * 1.05 * fold, w.s * (0.18 * Math.sin(ph - 1.1) - 0.08 * fold));
      // primaries close up and twist open (slots) on the upstroke
      w.primaries.forEach((m, i) => {
        const k = i / 9;
        m.rotation.y = w.s * ((m.userData.base - fold * (22 + 18 * k)) * Math.PI / 180);
        m.rotation.z = w.s * (0.12 * fold * k) + w.s * 0.04 * k * Math.sin(ph);
      });
    }
    tailFeathers.forEach((m, i) => { const k = (i - 5.5) / 5.5; m.rotation.y = k * (0.32 + 0.05 * Math.sin(ph + 1)); });
    tail.rotation.x = -0.06 + 0.05 * Math.sin(ph + 0.8) + 0.1 * attack;
    rigEuler(t, aim, rig.rotation);                         // pitch with the stroke; turn and dip toward the target
  }

  return { group: crow, rig, pose, materials: MAT };
}
