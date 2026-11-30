// Downloads the third-party assets the 3D scene renders with into .assets/ (git-ignored).
//
//   node scripts/fetch-assets.mjs
//
// Poly Haven assets are CC0 (public domain, free for any use, no credit required):
//   https://polyhaven.com/license
// Soldier.glb and waternormals.jpg come from the three.js examples (MIT, three.js authors;
// the soldier character originates from Mixamo).
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.assets');
const THREE_REV = 'r170';
const UA = { 'User-Agent': 'crow-realm-asset-fetch/1.0' };

const POLYHAVEN = {
  hdris: { kloppenheim_06_puresky: '4k' },
  textures: { forest_ground_04: '2k', leafy_grass: '2k', rocky_terrain_02: '2k', brown_mud_leaves_01: '2k', pine_bark: '1k' },
  models: { cannon_01: '2k', bolt_action_rifle_7_62: '2k', rock_moss_set_01: '1k', rock_moss_set_02: '1k', fern_02: '1k', tree_stump_01: '1k', dead_tree_trunk: '1k' },
};
const RAW = {
  'three/Soldier.glb': `https://raw.githubusercontent.com/mrdoob/three.js/${THREE_REV}/examples/models/gltf/Soldier.glb`,
  'three/waternormals.jpg': `https://raw.githubusercontent.com/mrdoob/three.js/${THREE_REV}/examples/textures/waternormals.jpg`,
};

async function exists(p) { try { return (await stat(p)).size > 0; } catch { return false; } }
async function download(url, dest) {
  if (await exists(dest)) return false;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: UA });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, Buffer.from(await res.arrayBuffer()));
      return true;
    } catch (e) {
      if (attempt >= 3) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}
const api = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA })).json();
const jobs = [];

for (const [id, res] of Object.entries(POLYHAVEN.hdris)) {
  const f = (await api(id)).hdri[res].hdr;
  jobs.push([f.url, join(OUT, 'hdri', `${id}.hdr`)]);
}
for (const [id, res] of Object.entries(POLYHAVEN.textures)) {
  const files = await api(id);
  const map = { diff: files.Diffuse, nor: files.nor_gl, arm: files.arm };
  for (const [k, v] of Object.entries(map)) if (v?.[res]?.jpg) jobs.push([v[res].jpg.url, join(OUT, 'textures', id, `${k}.jpg`)]);
}
for (const [id, res] of Object.entries(POLYHAVEN.models)) {
  const g = (await api(id)).gltf[res].gltf;
  const dir = join(OUT, 'models', id);
  jobs.push([g.url, join(dir, `${id}.gltf`)]);
  for (const [rel, v] of Object.entries(g.include || {})) jobs.push([v.url, join(dir, rel)]);
}
for (const [rel, url] of Object.entries(RAW)) jobs.push([url, join(OUT, rel)]);

let fetched = 0;
for (let i = 0; i < jobs.length; i += 6) {
  const got = await Promise.all(jobs.slice(i, i + 6).map(([u, d]) => download(u, d)));
  fetched += got.filter(Boolean).length;
}
console.log(`✓ assets ready in .assets/ (${fetched} downloaded, ${jobs.length - fetched} already present)`);
