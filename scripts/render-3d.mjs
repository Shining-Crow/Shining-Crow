// Renders the Three.js "Crow's Realm" scene frame-by-frame in headless Chrome.
//
//   node scripts/render-3d.mjs              → assets/video/crow-realm.webp (960² seamless loop)
//                                              assets/video/crow-realm-wide.webp (1280×720 loop)
//                                              assets/video/showreel.mp4 + showreel.jpg (1080p cinematic)
//   node scripts/render-3d.mjs --only loop  → just the square WebP loop
//   node scripts/render-3d.mjs --only wide  → just the 1280×720 WebP loop
//   node scripts/render-3d.mjs --only reel  → just the showreel
//   node scripts/render-3d.mjs --preview    → a few stills in .preview/
//
// Needs Chrome/Edge (or CHROME_PATH) and `npm install`.
import { createServer } from 'node:http';
import { readFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import ffmpegPath from 'ffmpeg-static';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const ONLY = arg('only');
const PREVIEW = process.argv.includes('--preview');

// ── static server (ES modules can't load from file://) ──
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json' };
const server = createServer(async (req, res) => {
  const p = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!p.startsWith(ROOT)) return res.writeHead(403).end();
  let body;
  try { body = await readFile(p); } catch { return res.writeHead(404).end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream' }).end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/scripts/3d/stage.html`;

function findBrowser() {
  return [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].find((p) => p && existsSync(p));
}

function ffmpeg(args) {
  const proc = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((ok, bad) => { proc.on('error', bad); proc.on('close', (c) => (c === 0 ? ok() : bad(new Error(`ffmpeg exited ${c}`)))); });
  return { proc, done };
}

const browser = await puppeteer.launch({
  executablePath: findBrowser(),
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=default', '--enable-webgl', '--hide-scrollbars'],
});

// Renders at ss× resolution and screenshots at 1× → the browser downsamples (supersampling),
// which keeps foliage and feather edges clean.
async function open(w, h, ss = 1) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('  page error:', e.message));
  page.on('console', (m) => m.type() === 'error' && console.error('  console:', m.text()));
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.goto(`${BASE}?w=${w}&h=${h}&ss=${ss}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.STAGE, { timeout: 180000 });
  await page.evaluate(() => window.STAGE.ready);
  return page;
}

async function capture(page, fn, t) {
  await page.evaluate((fn, t) => window.STAGE[fn](t), fn, t);
  return page.screenshot({ type: 'png', optimizeForSpeed: true });
}

async function renderSeq({ w, h, ss = 1, fps, dur, fn, out, encode }) {
  const page = await open(w, h, ss);
  const frames = Math.round(dur * fps);
  const { proc, done } = ffmpeg(['-f', 'image2pipe', '-framerate', String(fps), '-i', '-', ...encode, out]);
  const t0 = Date.now();
  for (let f = 0; f < frames; f++) {
    const buf = await capture(page, fn, f / fps);
    if (!proc.stdin.write(buf)) await new Promise((r) => proc.stdin.once('drain', r));
    if ((f + 1) % fps === 0) {
      const rate = (f + 1) / ((Date.now() - t0) / 1000);
      process.stdout.write(`\r  ${fn.padEnd(5)} ${f + 1}/${frames} · ${rate.toFixed(1)} fps · ETA ${Math.round((frames - f - 1) / rate)}s   `);
    }
  }
  proc.stdin.end();
  await done;
  await page.close();
  console.log(`\n  ✓ ${out.replace(ROOT, '.')}  ${((await stat(out)).size / 1048576).toFixed(2)} MB`);
}

// third-party assets (CC0 scans, HDRI, rigged soldier) live in .assets/ — fetch on first run
if (!existsSync(join(ROOT, '.assets', 'three', 'Soldier.glb'))) {
  console.log('» fetching assets');
  await new Promise((ok, bad) => spawn(process.execPath, [join(ROOT, 'scripts', 'fetch-assets.mjs')], { stdio: 'inherit' }).on('close', (c) => (c ? bad(new Error('asset fetch failed')) : ok())));
}

const outDir = join(ROOT, 'assets', 'video');
await mkdir(outDir, { recursive: true });

// Hero portrait: transparent PNG → WebP with alpha, embedded into hero.svg by the build.
async function renderHero() {
  const dir = join(ROOT, 'assets', '3d');
  await mkdir(dir, { recursive: true });
  const page = await open(1000, 1000, 2); // 2× supersampled for clean feather edges
  await page.evaluate(() => window.STAGE.heroStill());
  const png = join(dir, 'crow-hero.png');
  await page.screenshot({ path: png, omitBackground: true });
  await page.close();
  const webp = join(dir, 'crow-hero.webp');
  await ffmpeg(['-i', png, '-c:v', 'libwebp', '-quality', '90', '-lossless', '0', webp]).done;
  console.log(`  ✓ ${webp.replace(ROOT, '.')}  ${((await stat(webp)).size / 1024).toFixed(0)} KB`);
}

if (ONLY === 'hero') {
  console.log('» hero portrait (transparent)');
  await renderHero();
} else if (PREVIEW) {
  const dir = join(ROOT, '.preview');
  await mkdir(dir, { recursive: true });
  const sq = await open(960, 960);
  for (const t of [0, 2.7, 5.3]) { await sq.evaluate((t) => window.STAGE.loop(t), t); await sq.screenshot({ path: join(dir, `3d-loop-${t}.png`) }); }
  const wl = await open(896, 504);
  for (const t of [0, 1.3, 2.7, 4.1, 5.3, 6.6]) { await wl.evaluate((t) => window.STAGE.loop(t), t); await wl.screenshot({ path: join(dir, `3d-wide-${t}.png`) }); }
  const wide = await open(1920, 1080);
  for (const t of [3, 9, 14.5, 20, 25.5, 31.5]) { await wide.evaluate((t) => window.STAGE.reel(t), t); await wide.screenshot({ path: join(dir, `3d-reel-${t}.png`) }); }
  console.log('  ✓ previews in .preview/');
} else {
  if (!ONLY) await renderHero();
  if (!ONLY || ONLY === 'loop') {
    console.log('» seamless loop → animated WebP (720×720, 2× supersampled)');
    await renderSeq({
      w: 720, h: 720, ss: 2, fps: 15, dur: 8, fn: 'loop', out: join(outDir, 'crow-realm.webp'),
      encode: ['-c:v', 'libwebp_anim', '-loop', '0', '-quality', '78', '-compression_level', '6', '-preset', 'photo'],
    });
  }
  if (!ONLY || ONLY === 'wide') {
    console.log('» seamless loop → wide animated WebP (1120×630, 2× supersampled)');
    await renderSeq({
      w: 1120, h: 630, ss: 2, fps: 15, dur: 8, fn: 'loop', out: join(outDir, 'crow-realm-wide.webp'),
      encode: ['-c:v', 'libwebp_anim', '-loop', '0', '-quality', '75', '-compression_level', '6', '-preset', 'photo'],
    });
  }
  if (!ONLY || ONLY === 'reel') {
    console.log('» cinematic showreel → MP4 (1920×1080)');
    const page = await open(1920, 1080);
    const len = await page.evaluate(() => window.STAGE.REEL_LEN);
    await page.close();
    const mp4 = join(outDir, 'showreel.mp4');
    await renderSeq({
      w: 1920, h: 1080, ss: 1.5, fps: 30, dur: len, fn: 'reel', out: mp4,
      // capped bitrate: foliage + grain at CRF would exceed GitHub's 100 MB file limit (~28 MB here)
      encode: ['-c:v', 'libx264', '-preset', 'slow', '-b:v', '6500k', '-maxrate', '9000k', '-bufsize', '13000k', '-tune', 'film', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
    });
    // poster with a play button
    const poster = join(outDir, 'showreel.jpg');
    const pp = await open(1920, 1080);
    await pp.evaluate(() => window.STAGE.reel(24.6));
    await pp.evaluate(() => {
      const d = document.createElement('div');
      d.innerHTML = `<div style="position:fixed;left:50%;top:50%;width:150px;height:150px;margin:-75px;border-radius:50%;background:rgba(10,10,12,.38);border:2px solid rgba(255,255,255,.9);backdrop-filter:blur(6px);box-shadow:0 10px 40px rgba(0,0,0,.35)"><div style="position:absolute;left:58px;top:44px;border-left:46px solid #fff;border-top:31px solid transparent;border-bottom:31px solid transparent"></div></div>`;
      document.body.appendChild(d);
    });
    await pp.screenshot({ path: poster, type: 'jpeg', quality: 88 });
    console.log(`  ✓ ${poster.replace(ROOT, '.')}`);
  }
}

await browser.close();
server.close();
