// Checks every enemy round against the rendered crow: each bullet and shell must land on the
// crow's body (where bullets ricochet and shells detonate), at most a few cm from its surface.
//   npm run check:impacts
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
const T = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = createServer(async (req, res) => { const p = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname))); let b; try { b = await readFile(p); } catch { return res.writeHead(404).end(); } res.writeHead(200, { 'Content-Type': T[extname(p)] || 'application/octet-stream' }).end(b); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist'], protocolTimeout: 600000 });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/scripts/3d/stage.html?w=320&h=180&debug=1`);
await page.waitForFunction(() => window.STAGE && window.__dbg, { timeout: 180000 });
const r = await page.evaluate(async () => {
  const { combat, crow } = window.__dbg;
  const { crowPos, crowRot } = await import('/scripts/3d/crow.js');
  // pose the real crow exactly as the scene does each frame
  const poseAt = (t) => { crowPos(t, crow.group.position); crowRot(t, crow.group.rotation); crow.pose(t, combat.crowAim(t)); crow.group.updateMatrixWorld(true); };
  const out = { shots: 0, ricochet: 0, detonate: 0, worst: 0, };
  for (const s of combat.fire) for (const T of [s.tf]) {
    const e = combat.resolve(s, T);
    if (!e) continue;
    poseAt(T + e.dur);                     // the real crow at the moment of impact
    // distance from the impact point to the nearest vertex of the rendered torso surface
    const torso = crow.rig.children.find((o) => o.isMesh && o.geometry.attributes.position.count > 2000);
    const pos = torso.geometry.attributes.position, v = e.I.clone(), loc = torso.worldToLocal(e.I.clone());
    let best = Infinity;
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); best = Math.min(best, v.distanceTo(loc)); }
    const metres = best * 6;
    out.shots++; out.worst = Math.max(out.worst, metres);
    if (e.W.type === 'tracer') out.ricochet++; else out.detonate++;
  }
  return out;
});
const ok = r.shots > 0 && r.worst < 0.12;
console.log(`${r.ricochet} bullets ricochet, ${r.detonate} shells detonate per loop`);
console.log(ok ? `✓ all ${r.shots} rounds land on the crow (worst ${r.worst.toFixed(3)} m from the surface)` : '✗ some rounds miss the body');
await browser.close(); server.close();
process.exit(ok ? 0 : 1);
