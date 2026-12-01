// Verifies every one of the crow's bolts against the rendered scene: it must leave the
// rendered beak, stay clear of the ground and river, and end inside the target's body.
//   npm run check:strikes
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
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/scripts/3d/stage.html?w=320&h=180&debug=1`);
await page.waitForFunction(() => window.STAGE && window.__dbg, { timeout: 180000 });
const out = await page.evaluate(async () => {
  const { height, riverX } = await import('/scripts/3d/world.js');
  const { scrollWraps, SPEED } = await import('/scripts/3d/core.js');
  const { BEAK_TIP } = await import('/scripts/3d/crow.js');
  const { combat, crow } = window.__dbg;
  const rows = [];
  for (const sh of combat.shots) {
    // 1. bolt leaves the rendered beak
    window.STAGE.loop(sh.T);
    const beak = crow.rig.localToWorld(BEAK_TIP.clone());
    const beakErr = beak.distanceTo(sh.O);
    // 2. clear of ground and river along the path
    let minClear = Infinity;
    for (let s = 0; s <= 0.97; s += 0.01) {
      const p = sh.O.clone().lerp(sh.I, s), tt = sh.T + s * sh.dur, lz = p.z - SPEED * tt;
      minClear = Math.min(minClear, p.y - height(p.x, lz));
    }
    const lzI = sh.I.z - SPEED * sh.Ti, fromRiver = Math.abs(sh.I.x - riverX(lzI));
    // 3. ends inside the target's body at impact
    window.STAGE.loop(sh.Ti);
    const jNow = sh.j + (scrollWraps(sh.Ti) - scrollWraps(sh.T));
    const c = sh.m.copies.find((cc) => cc.j === jNow);
    const P = (n) => c.bones[n].getWorldPosition(sh.I.clone());
    const a = P('Hips'), b = P('Neck'), ab = b.clone().sub(a), k = Math.max(0, Math.min(1, sh.I.clone().sub(a).dot(ab) / ab.lengthSq()));
    const bodyErr = a.clone().addScaledVector(ab, k).distanceTo(sh.I);
    rows.push({ I: sh.I.toArray().map((v) => +v.toFixed(1)).join(','), Ti: +sh.Ti.toFixed(2), shot: sh.i, T: +sh.T.toFixed(2), target: `${sh.m.role}#${sh.m.i}`, flight: +sh.dur.toFixed(2), beakErr: +beakErr.toFixed(3), minClear: +minClear.toFixed(2), fromRiver: +fromRiver.toFixed(1), bodyErr: +bodyErr.toFixed(2), along: +k.toFixed(2) });
  }
  return rows;
});
console.table(out);
const ok = out.length === 6 && out.every((r) => r.beakErr < 0.05 && r.minClear > 0.5 && r.fromRiver > 6 && r.bodyErr < 0.3);
console.log(ok ? `✓ all ${out.length} shots hit` : '✗ some shots miss');
await browser.close(); server.close();
process.exit(ok ? 0 : 1);
