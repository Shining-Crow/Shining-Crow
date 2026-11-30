// Forest, meadow grass and scanned props for the valley.
//
// Conifers are generated, not imported: a scanned-bark trunk plus whorls of drooping branch
// cards textured with a painted spruce branchlet (alpha-tested, with "bent" normals so the
// crown shades softly like real foliage). Several variants are instanced thousands of times.
// Everything is placed in terrain-local space and tiled so the forest repeats every P metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { P, TAU, LOOP, rng, smooth, lin, canvasTex, loadPBR, loadGLTF } from './core.js';
import { height, riverX } from './world.js';

// ── painted spruce branchlet (alpha card) ──
function branchletTexture() {
  return canvasTex(512, (x, w, h) => {
    const r = rng(11);
    x.clearRect(0, 0, w, h);
    x.lineCap = 'round';
    const twig = (x0, y0, x1, y1, width, needles, len) => {
      x.strokeStyle = '#3a2a1c';
      x.lineWidth = width;
      x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
      for (let i = 0; i < needles; i++) {
        const k = i / needles, px = x0 + (x1 - x0) * k, py = y0 + (y1 - y0) * k;
        const ang = Math.atan2(y1 - y0, x1 - x0), side = i % 2 ? 1 : -1;
        const a = ang + side * (0.75 + r() * 0.5) - 0.25, l = len * (0.65 + r() * 0.5) * (1 - k * 0.35);
        const g = 40 + r() * 45 | 0, b = 22 + r() * 20 | 0;
        x.strokeStyle = `rgb(${(18 + r() * 25) | 0},${g},${b})`;
        x.lineWidth = 1.6 + r() * 1.2;
        x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke();
      }
    };
    // main axis runs left → right along the card (u = distance from the trunk)
    twig(6, h / 2, w - 10, h / 2, 6, 260, 30);
    for (let i = 0; i < 14; i++) {
      const k = 0.08 + (i / 14) * 0.84, bx = 6 + (w - 16) * k, side = i % 2 ? 1 : -1;
      const len = (h * 0.44) * (1 - k * 0.55) * (0.75 + r() * 0.35);
      twig(bx, h / 2, bx + len * 0.55, h / 2 + side * len, 3, 70, 20);
    }
  });
}

// One conifer variant, unit height (1 = full tree height), trunk along +y.
function coniferGeometry(seed) {
  const r = rng(seed);
  const trunk = new THREE.CylinderGeometry(0.002, 0.014, 0.9, 10, 8).translate(0, 0.45, 0);
  // gentle lean & kink
  { const p = trunk.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + Math.sin(y * 5 + seed) * 0.004); } }
  const cards = [];
  const whorls = 30 + Math.floor(r() * 6);
  const crownBase = 0.14 + r() * 0.08, width = 0.22 + r() * 0.06;
  for (let k = 0; k < whorls; k++) {
    const f = k / (whorls - 1), y = crownBase + (0.985 - crownBase) * Math.pow(f, 0.92);
    const R = width * Math.pow(1 - (y - crownBase) / (1 - crownBase), 0.85) + 0.012;
    const n = 5 + Math.floor(r() * 3), a0 = r() * TAU;
    for (let b = 0; b < n; b++) {
      const az = a0 + (b / n) * TAU + (r() - 0.5) * 0.5;
      const len = R * (0.85 + r() * 0.35), droop = 0.25 + r() * 0.35 + (1 - f) * 0.25;
      for (const roll of [0.25, -0.9]) {
        const g = new THREE.PlaneGeometry(len, len * 0.62, 3, 1).translate(len / 2, 0, 0);
        // sag the outer end of the branch
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) { const u = p.getX(i) / len; p.setY(i, p.getY(i) - u * u * len * 0.18); }
        g.rotateX(roll);           // roll the card about the branch axis (cross-cards give volume)
        g.rotateZ(-droop);         // droop downward
        g.rotateY(-az);
        g.translate(0, y, 0);
        cards.push(g);
      }
    }
  }
  const crown = mergeGeometries(cards);
  // bent normals: blend the card normal toward "outward + up" from the crown axis
  const p = crown.attributes.position, nn = crown.attributes.normal, v = new THREE.Vector3(), o = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    o.set(p.getX(i), 0, p.getZ(i)).normalize();
    o.y = 0.55;
    v.set(nn.getX(i), nn.getY(i), nn.getZ(i));
    if (v.dot(o) < 0) v.negate();
    v.lerp(o.normalize(), 0.8).normalize();
    nn.setXYZ(i, v.x, v.y, v.z);
  }
  return { trunk, crown };
}

// ── grass: clumps of curved blades swaying in a seamless wind ──
function grassClumpGeometry() {
  const r = rng(5), blades = [];
  for (let i = 0; i < 14; i++) {
    const h = 0.35 + r() * 0.45, w = 0.025 + r() * 0.02, segs = 4;
    const g = new THREE.PlaneGeometry(w, h, 1, segs).translate(0, h / 2, 0);
    const p = g.attributes.position;
    const bend = 0.15 + r() * 0.3;
    for (let k = 0; k < p.count; k++) {
      const t = p.getY(k) / h;
      p.setX(k, p.getX(k) * (1 - t * 0.85));
      p.setZ(k, p.getZ(k) + t * t * bend * h);
    }
    g.rotateY(r() * TAU).translate((r() - 0.5) * 0.35, 0, (r() - 0.5) * 0.35);
    blades.push(g);
  }
  return mergeGeometries(blades);
}

export async function buildForest(terrain, { avoid = [] } = {}) {
  const bark = await loadPBR('pine_bark');
  const branchlet = branchletTexture();
  bark.map.repeat.set(3, 18); bark.normalMap.repeat.set(3, 18);
  const barkMat = new THREE.MeshStandardMaterial({ map: bark.map, normalMap: bark.normalMap, roughness: 0.95, color: lin(0.75, 0.7, 0.68) });
  const needleMat = new THREE.MeshStandardMaterial({ map: branchlet, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.82, color: lin(0.62, 0.72, 0.58) });
  // light filtering through backlit needles (the sun sits behind much of the forest)
  needleMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * vec3(.55, .42, .18) * .35;`);
  };
  const needleDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: branchlet, alphaTest: 0.42, side: THREE.DoubleSide });
  const variants = [101, 202, 303, 404].map(coniferGeometry);

  // placement (terrain-local), then tiled along z
  const r = rng(8), lists = variants.map(() => []);
  const blocked = (x, z) => avoid.some(([ax, az, rad]) => { const dz = Math.abs(((z - az) % P + P * 1.5) % P - P / 2); return Math.hypot(ax - x, dz) < rad; });
  for (let n = 0; n < 4200; n++) {
    const zl = r() * P, side = r() < 0.5 ? -1 : 1;
    const d = 15 + Math.pow(r(), 0.75) * 150;              // distance from the river
    const x = riverX(zl) + side * d;
    const edge = smooth(15, 24, d);                          // sparse, ragged forest edge
    const clump = 0.5 + 0.5 * Math.sin(zl * TAU / P * 5 + side * 2) * Math.sin(d * 0.21 + zl * 0.07);
    if (r() > (0.15 + 0.85 * edge) * (0.55 + 0.45 * clump) || blocked(x, zl)) continue;
    const hgt = (9 + Math.pow(r(), 0.7) * 20) * (0.65 + 0.35 * smooth(15, 40, d));
    lists[Math.floor(r() * variants.length)].push({ x, zl, s: hgt, yaw: r() * TAU, tilt: (r() - 0.5) * 0.05, tone: 0.8 + r() * 0.35 });
  }
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  variants.forEach(({ trunk, crown }, k) => {
    const items = [];
    for (const t of lists[k]) for (let j = -6; j <= 5; j++) { const z = t.zl + P * j; if (Math.abs(z) < 470) items.push({ ...t, z }); }
    const trunks = new THREE.InstancedMesh(trunk, barkMat, items.length);
    const crowns = new THREE.InstancedMesh(crown, needleMat, items.length);
    items.forEach((t, i) => {
      qq.setFromEuler(e.set(t.tilt, t.yaw, t.tilt * 0.7));
      m4.compose(new THREE.Vector3(t.x, height(t.x, t.z) - 0.3, t.z), qq, new THREE.Vector3(t.s * 0.95, t.s, t.s * 0.95));
      trunks.setMatrixAt(i, m4);
      crowns.setMatrixAt(i, m4);
      crowns.setColorAt(i, c.setRGB(t.tone * 0.95, t.tone, t.tone * 0.92));
    });
    for (const im of [trunks, crowns]) { im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; terrain.add(im); }
    crowns.customDepthMaterial = needleDepth;
  });

  // ── meadow grass along both banks ──
  const grassGeo = grassClumpGeometry();
  const grassMat = new THREE.MeshStandardMaterial({ color: lin(0.22, 0.26, 0.1), roughness: 0.9, side: THREE.DoubleSide });
  const wind = { value: 0 };
  grassMat.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = wind;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float hgt = clamp(position.y / .8, 0., 1.);
        vec4 ip = instanceMatrix * vec4(0., 0., 0., 1.);
        float ph = uWind * 6.2831853 * 3. + ip.x * .35 + ip.z * .21;   // 3 gusts per loop → seamless
        transformed.x += sin(ph) * .09 * hgt * hgt;
        transformed.z += cos(ph * .7 + 1.3) * .05 * hgt * hgt;
        vColor = vec3(mix(.55, 1.1, hgt));`)
      .replace('#include <color_pars_vertex>', 'varying vec3 vColor;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_pars_fragment>', 'varying vec3 vColor;').replace('#include <color_fragment>', 'diffuseColor.rgb *= vColor;');
  };
  const clumps = [];
  for (let n = 0; n < 9000; n++) {
    const zl = r() * P, side = r() < 0.5 ? -1 : 1, d = 6.2 + r() * 12;
    const x = riverX(zl) + side * d;
    if (blocked(x, zl) || r() > 1 - smooth(14, 19, d)) continue;
    clumps.push({ x, zl, s: 0.8 + r() * 0.7, yaw: r() * TAU, tone: 0.75 + r() * 0.5 });
  }
  const gItems = [];
  for (const g of clumps) for (let j = -3; j <= 1; j++) { const z = g.zl + P * j; if (z > -250 && z < 90) gItems.push({ ...g, z }); }
  const grass = new THREE.InstancedMesh(grassGeo, grassMat, gItems.length);
  gItems.forEach((g, i) => {
    qq.setFromEuler(e.set(0, g.yaw, 0));
    m4.compose(new THREE.Vector3(g.x, height(g.x, g.z) - 0.04, g.z), qq, new THREE.Vector3(g.s, g.s * (0.8 + g.tone * 0.4), g.s));
    grass.setMatrixAt(i, m4);
    grass.setColorAt(i, c.setRGB(g.tone, g.tone * (0.9 + (g.tone - 0.75) * 0.4), g.tone * 0.8));
  });
  grass.receiveShadow = true;
  grass.frustumCulled = false;
  terrain.add(grass);

  // ── scanned props: mossy rocks, ferns, stumps, fallen trunks ──
  const props = [];
  const scatter = async (path, count, place, scale) => {
    const gltf = await loadGLTF(path);
    const meshes = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
    for (const src of meshes) {
      const items = [];
      for (let n = 0; n < count / meshes.length; n++) {
        const p = place(r);
        if (!p || blocked(p.x, p.zl)) continue;
        for (let j = -3; j <= 1; j++) { const z = p.zl + P * j; if (z > -300 && z < 120) items.push({ ...p, z }); }
      }
      if (!items.length) continue;
      // each part of a scanned set sits at its own offset: recentre it on its footprint
      const geo = src.geometry.clone().applyMatrix4(src.matrixWorld);
      geo.computeBoundingBox();
      const bb = geo.boundingBox;
      geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
      const foot = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2;
      const im = new THREE.InstancedMesh(geo, src.material, items.length);
      items.forEach((p, i) => {
        qq.setFromEuler(e.set((r() - 0.5) * 0.15, p.yaw, (r() - 0.5) * 0.15));
        // sit on the lowest point under the footprint so nothing floats on a slope
        const rr = foot * p.s * scale * 0.8;
        const y = Math.min(height(p.x, p.z), height(p.x + rr, p.z), height(p.x - rr, p.z), height(p.x, p.z + rr), height(p.x, p.z - rr));
        m4.compose(new THREE.Vector3(p.x, y - (p.sink || 0) - rr * 0.08, p.z), qq, new THREE.Vector3().setScalar(p.s * scale));
        im.setMatrixAt(i, m4);
      });
      im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      terrain.add(im);
      props.push(im);
    }
  };
  const bankSpot = (dMin, dMax) => (rr) => { const zl = rr() * P, side = rr() < 0.5 ? -1 : 1, d = dMin + rr() * (dMax - dMin); return { x: riverX(zl) + side * d, zl, yaw: rr() * TAU, s: 0.7 + rr() * 0.9, sink: 0.15 }; };
  await Promise.all([
    scatter('models/rock_moss_set_01/rock_moss_set_01.gltf', 22, bankSpot(7.5, 12), 1.1),
    scatter('models/rock_moss_set_02/rock_moss_set_02.gltf', 40, bankSpot(15, 45), 1.8),
    scatter('models/fern_02/fern_02.gltf', 260, bankSpot(13, 30), 1.4),
    scatter('models/tree_stump_01/tree_stump_01.gltf', 18, bankSpot(16, 45), 1.2),
    scatter('models/dead_tree_trunk/dead_tree_trunk.gltf', 10, bankSpot(17, 40), 1.1),
  ]);

  return { setTime(t) { wind.value = (t / LOOP) % 1; } };
}
