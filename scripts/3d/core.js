// Shared timing, math and asset helpers for the Crow's Realm scene.
//
// Everything in the scene is a pure function of time `t` (seconds). The world scrolls
// toward +z at SPEED while the crow holds its position near the origin flying toward −z,
// and every periodic thing (terrain, forest, squad, firing) repeats every LOOP seconds,
// so an 8 s render loops seamlessly.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

export const LOOP = 8;          // seconds — seamless loop length
export const SPEED = 10;        // world scroll speed (m/s)
export const P = SPEED * LOOP;  // spatial period along z (80 m)
export const TAU = Math.PI * 2;

export const rng = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
export const lerp = (a, b, t) => a + (b - a) * t;
export const lerpAngle = (a, b, k) => a + ((((b - a) % TAU) + TAU * 1.5) % TAU - Math.PI) * k;
export const wrap = (x, m) => ((x % m) + m) % m;
export const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b); // linear working-space colour
export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const AXIS_X = V3(1, 0, 0), AXIS_Y = V3(0, 1, 0);
/** Ground scroll offset at time t, in [0, P). */
export const scrollZ = (t) => wrap(t * SPEED, P);
/** Deterministic integer of the number of whole periods scrolled by time t. */
export const scrollWraps = (t) => Math.floor((t * SPEED) / P);

// ── assets (downloaded by scripts/fetch-assets.mjs into /.assets) ──
const gltfLoader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();
export const ASSET = (p) => `/.assets/${p}`;
export const loadGLTF = (p) => gltfLoader.loadAsync(ASSET(p));
export const loadHDR = (p) => new RGBELoader().loadAsync(ASSET(p));
export function loadTex(p, { srgb = true, repeat = true, aniso = 8 } = {}) {
  return texLoader.loadAsync(ASSET(p)).then((t) => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    return t;
  });
}
/** Poly Haven PBR set: diffuse (sRGB), OpenGL normal, ARM (AO / roughness / metal). */
export async function loadPBR(id) {
  const [map, normalMap, arm] = await Promise.all([
    loadTex(`textures/${id}/diff.jpg`),
    loadTex(`textures/${id}/nor.jpg`, { srgb: false }),
    loadTex(`textures/${id}/arm.jpg`, { srgb: false }),
  ]);
  return { map, normalMap, arm };
}
/** A small canvas → texture helper for procedural sprites and cards. */
export function canvasTex(size, draw, { srgb = true, w = size, h = size } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}
