// The world: photographed golden-hour sky (Poly Haven HDRI), sunlight and shadows, a
// river valley textured with scanned PBR ground materials, a reflective river and hazy
// far ridges. Terrain, water and props live in `terrain` (a Group that scrolls along z and
// repeats every P metres); the sky and far ridges are static.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { P, TAU, LOOP, lin, smooth, loadHDR, loadPBR, loadTex, rng } from './core.js';

// The HDRI's sun sits at u≈0.612, 4.6° up. We rotate the sky so the sun is ahead of the
// crow (−z) and a little to the right of the chase camera.
const HDRI_SUN = new THREE.Vector3(0.761, 0.080, 0.644).normalize();
export const SUN_DIR = new THREE.Vector3(0.34, 0.08, -1).normalize();
const SKY_ROT = Math.atan2(SUN_DIR.x, SUN_DIR.z) - Math.atan2(HDRI_SUN.x, HDRI_SUN.z);
export const WATER_Y = -6.2;

const W1 = TAU / P;
/** River centre line x(z): a gentle meander that repeats every P metres. */
export const riverX = (z) => 4.2 * Math.sin(z * W1 + 0.6) + 1.8 * Math.sin(2 * z * W1 + 1.9);
/** Valley height in terrain-local coordinates (periodic in z with period P). */
export function height(x, z) {
  const d = x - riverX(z), ad = Math.abs(d), side = Math.sign(d) || 1;
  // riverbed → cut bank → riverside meadow → forested valley slopes → ridge
  const bed = -7.6 + 1.9 * smooth(3.5, 7.5, ad);
  const meadow = 0.5 * smooth(7, 16, ad) + 0.25 * Math.sin(z * W1 * 4 + side) * smooth(8, 14, ad);
  const slope = 13 * Math.pow(smooth(15, 60, ad), 1.3) + Math.max(0, ad - 60) * 0.22;
  // irregular, non-repeating-looking relief built only from z-harmonics of the period
  const n = Math.sin(x * 0.083 + Math.sin(z * W1 + side) * 1.3) * 1.0
    + Math.sin(z * W1 * 3 + x * 0.051 + 1.3) * 0.7
    + Math.sin(x * 0.19 - z * W1 * 5 + 0.4) * 0.35
    + Math.sin(x * 0.37 + z * W1 * 9 + 2.1) * 0.16;
  const relief = n * (2.2 + ad * 0.06) * smooth(17, 30, ad);
  const micro = (Math.sin(x * 0.9 + z * W1 * 13) * 0.08 + Math.sin(x * 1.9 - z * W1 * 23) * 0.04) * smooth(6, 12, ad);
  return bed + meadow + slope + relief + micro;
}

export async function buildWorld(scene, renderer) {
  // ── sky + image-based light ──
  const hdr = await loadHDR('hdri/kloppenheim_06_puresky.hdr');
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = hdr;
  scene.environment = hdr;
  scene.backgroundRotation.set(0, SKY_ROT, 0);
  scene.environmentRotation.set(0, SKY_ROT, 0);
  scene.backgroundIntensity = 1;
  scene.environmentIntensity = 0.75;
  const horizon = sampleHorizon(hdr);
  scene.fog = new THREE.FogExp2(horizon.clone().multiplyScalar(0.6).multiply(lin(1.08, 0.98, 0.86)), 0.0022);

  // ── sun (a touch higher than the visible disc so the valley floor still catches light) ──
  const sun = new THREE.DirectionalLight(lin(1.0, 0.72, 0.46), 4.2);
  const sunAim = new THREE.Vector3(SUN_DIR.x, 0.16, SUN_DIR.z).normalize();
  sun.target.position.set(0, -4, -30);
  sun.position.copy(sun.target.position).addScaledVector(sunAim, 260);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 60, bottom: -60, near: 40, far: 520 });
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);
  const skyFill = new THREE.HemisphereLight(lin(0.42, 0.55, 0.8), lin(0.09, 0.1, 0.05), 0.35);
  scene.add(skyFill);

  // ── terrain ──
  const terrain = new THREE.Group();
  scene.add(terrain);
  const ground = await buildGround();
  terrain.add(ground);
  const water = await buildWater(renderer, scene);
  terrain.add(water);
  scene.add(buildRidges(horizon));

  return { terrain, sun, water, horizon, sunDir: SUN_DIR };
}

// Average radiance just above the horizon (for fog / haze that matches the photo).
function sampleHorizon(hdr) {
  const { data, width, height: H } = hdr.image;
  const half = data instanceof Uint16Array;
  const f = (v) => (half ? THREE.DataUtils.fromHalfFloat(v) : v);
  const row = Math.round(H * 0.47), c = new THREE.Color(0, 0, 0);
  let n = 0;
  for (let x = 0; x < width; x += 16) {
    const i = (row * width + x) * 4;
    c.r += f(data[i]); c.g += f(data[i + 1]); c.b += f(data[i + 2]); n++;
  }
  c.multiplyScalar(1 / n);
  const m = Math.max(c.r, c.g, c.b);
  return m > 1.2 ? c.multiplyScalar(1.2 / m) : c;
}

// ── ground: splat-blended scanned PBR materials (forest floor, grass, rock, river mud) ──
async function buildGround() {
  const sets = await Promise.all(['forest_ground_04', 'leafy_grass', 'rocky_terrain_02', 'brown_mud_leaves_01'].map(loadPBR));
  const geo = new THREE.PlaneGeometry(360, 960, 240, 640).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, height(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal, splat = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), ax = Math.abs(x - riverX(z)), slope = 1 - nrm.getY(i);
    const n = 0.5 + 0.5 * Math.sin(x * 0.21 + Math.sin(z * TAU / P * 3) * 2) * Math.cos(z * TAU / P * 7 - x * 0.13);
    let mud = 1 - smooth(-6.4, -5.2, y);
    let rock = smooth(0.16, 0.34, slope) * (1 - mud);
    let grass = (1 - smooth(13, 21, ax)) * (1 - rock) * (1 - mud) * (0.6 + 0.4 * n);
    let forest = Math.max(0, 1 - mud - rock - grass);
    const s = mud + rock + grass + forest;
    splat.set([forest / s, grass / s, rock / s, mud / s], i * 4);
  }
  geo.setAttribute('splat', new THREE.BufferAttribute(splat, 4));
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const TILE = [5, 4, 8, 4]; // metres per texture repeat — all divide the 80 m period
  mat.onBeforeCompile = (sh) => {
    sets.forEach((s, k) => { sh.uniforms[`tD${k}`] = { value: s.map }; sh.uniforms[`tN${k}`] = { value: s.normalMap }; sh.uniforms[`tA${k}`] = { value: s.arm }; });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec3 vLocal;\nvarying vec3 vObjNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat;\nvLocal = position;\nvObjNormal = normal;');
    const decl = [0, 1, 2, 3].map((k) => `uniform sampler2D tD${k}, tN${k}, tA${k};`).join('\n');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${decl}\nvarying vec4 vSplat;\nvarying vec3 vLocal;\nvarying vec3 vObjNormal;
        float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
          return mix(mix(hsh(i), hsh(i+vec2(1,0)), u.x), mix(hsh(i+vec2(0,1)), hsh(i+vec2(1,1)), u.x), u.y); }
        vec4 tw; vec3 tArm; vec3 tNrm;`)
      .replace('#include <map_fragment>', `
        vec2 uv0 = vLocal.xz / ${TILE[0].toFixed(1)}, uv1 = vLocal.xz / ${TILE[1].toFixed(1)}, uv2 = vLocal.xz / ${TILE[2].toFixed(1)}, uv3 = vLocal.xz / ${TILE[3].toFixed(1)};
        vec3 d0 = texture2D(tD0, uv0).rgb, d1 = texture2D(tD1, uv1).rgb, d2 = texture2D(tD2, uv2).rgb, d3 = texture2D(tD3, uv3).rgb;
        // height-aware blend: brighter (raised) texels win at the borders
        vec4 hgt = vec4(dot(d0, vec3(.33)), dot(d1, vec3(.33)), dot(d2, vec3(.33)) + .15, dot(d3, vec3(.33)));
        vec4 w4 = vSplat * (0.25 + hgt);
        w4 = pow(w4, vec4(3.0)); tw = w4 / max(1e-4, w4.x + w4.y + w4.z + w4.w);
        vec3 albedo = d0 * tw.x + d1 * tw.y + d2 * tw.z + d3 * tw.w;
        // break up tiling with large-scale variation (periodic: built from local coords)
        float macro = vnoise(vLocal.xz * .045) * .6 + vnoise(vLocal.xz * .17) * .4;
        albedo *= mix(.78, 1.15, macro);
        diffuseColor.rgb *= albedo;
        tArm = texture2D(tA0, uv0).rgb * tw.x + texture2D(tA1, uv1).rgb * tw.y + texture2D(tA2, uv2).rgb * tw.z + texture2D(tA3, uv3).rgb * tw.w;
        tNrm = (texture2D(tN0, uv0).xyz * tw.x + texture2D(tN1, uv1).xyz * tw.y + texture2D(tN2, uv2).xyz * tw.z + texture2D(tN3, uv3).xyz * tw.w) * 2. - 1.;
        diffuseColor.rgb *= mix(1., tArm.r, .6);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(tArm.g * 1.05, .35, 1.);')
      .replace('#include <normal_fragment_maps>', `{
          vec3 N = normalize(vObjNormal);
          vec3 T = normalize(vec3(1., 0., 0.) - N * N.x);
          vec3 B = cross(T, N);
          vec3 n = normalize(T * tNrm.x * 1.3 + B * tNrm.y * 1.3 + N * tNrm.z);
          normal = normalize((viewMatrix * vec4(n, 0.)).xyz);
        }`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

// ── river: planar reflection with seamless flowing ripples and a sun glint ──
async function buildWater(renderer, scene) {
  const normals = await loadTex('three/waternormals.jpg', { srgb: false });
  const shader = {
    name: 'RiverShader',
    uniforms: {
      color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
      tNormal: { value: normals }, uFlow: { value: 0 }, uSun: { value: SUN_DIR.clone() },
      uDeep: { value: lin(0.006, 0.02, 0.022) }, uSunColor: { value: lin(1, 0.72, 0.45) },
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    },
    vertexShader: `
      uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vLocal; varying vec3 vWorld;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vUv = textureMatrix * vec4(position, 1.0);
        vLocal = position;
        vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D tDiffuse, tNormal; uniform float uFlow; uniform vec3 uSun, uDeep, uSunColor;
      varying vec4 vUv; varying vec3 vLocal; varying vec3 vWorld;
      #include <common>
      #include <fog_pars_fragment>
      vec3 ripple(vec2 p) {
        // four layers; offsets advance by whole tiles per loop → seamless
        vec3 n = texture2D(tNormal, p / 9. + vec2(0., uFlow * 2.)).xyz
               + texture2D(tNormal, p / 5.5 + vec2(uFlow, -uFlow * 3.)).xyz
               + texture2D(tNormal, p / 23. + vec2(-uFlow, uFlow)).xyz * 1.4
               + texture2D(tNormal, p / 2.7 + vec2(uFlow * 4., uFlow * 2.)).xyz * .6;
        n = n / 4. * 2. - 1.;
        return normalize(vec3(n.x, n.z * 1.6, -n.y));
      }
      void main() {
        // the plane is rotated flat: local xy → world xz
        vec3 N = ripple(vLocal.xy);
        vec3 V = normalize(cameraPosition - vWorld);
        float fres = .02 + .98 * pow(1. - max(dot(N, V), 0.), 5.);
        vec4 uvp = vUv; uvp.xy += N.xz * 2.2;
        vec3 refl = texture2DProj(tDiffuse, uvp).rgb;
        vec3 R = reflect(-V, N);
        float spec = pow(max(dot(R, uSun), 0.), 700.) * 40. + pow(max(dot(R, uSun), 0.), 60.) * .6;
        vec3 col = mix(uDeep, refl, clamp(fres * 1.15, 0., 1.)) + uSunColor * spec;
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  };
  const size = renderer.getSize(new THREE.Vector2());
  const water = new Reflector(new THREE.PlaneGeometry(30, 960, 1, 1), {
    shader, clipBias: 0.003, textureWidth: Math.round(size.x * 0.75), textureHeight: Math.round(size.y * 0.75), multisample: 4,
  });
  water.material.fog = true;
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_Y;
  water.userData.setTime = (t) => { water.material.uniforms.uFlow.value = (t / LOOP) % 1; };
  return water;
}

// ── far ridges: a static, atmospheric ring of hills beyond the valley ──
function buildRidges(horizon) {
  const r = rng(77), group = new THREE.Group();
  for (const [radius, top, tint, op] of [[1500, 150, 0.55, 1], [1050, 110, 0.4, 1]]) {
    const seg = 512, geo = new THREE.PlaneGeometry(1, 1, seg, 1);
    const pos = geo.attributes.position, phases = Array.from({ length: 6 }, () => r() * TAU);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      let h = 0;
      [3, 7, 13, 23, 41, 67].forEach((f, k) => (h += Math.sin(a * f + phases[k]) / (1 + k * 0.9)));
      h = top * (0.45 + 0.35 * h / 2.2);
      for (const [row, y] of [[0, h], [1, -60]]) {
        const idx = row * (seg + 1) + i;
        pos.setXYZ(idx, Math.sin(a) * radius, y, Math.cos(a) * radius);
      }
    }
    geo.computeVertexNormals();
    const col = horizon.clone().lerp(lin(0.12, 0.15, 0.2), 1 - tint);
    const mat = new THREE.MeshBasicMaterial({ color: col, fog: false, side: THREE.DoubleSide, transparent: op < 1, opacity: op });
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = -1;
    group.add(m);
  }
  return group;
}
