#!/usr/bin/env node
// Tool Playwright tự động pha màu trên https://colormixing.aoidevlab.workers.dev/match/
// Cách dùng:
//   node index.js D077A2            -> đặt đề bài bằng HEX rồi pha cho đúng 100%
//   node index.js                   -> giải đề bài đang hiển thị trên trang
//   node index.js E8456B --headless -> chạy ẩn trình duyệt
//   node index.js E8456B --keep     -> giữ trình duyệt mở sau khi xong
const { chromium } = require('playwright');
const { solve } = require('./solver');

const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const urlFlag = args.find(a => a.startsWith('--url='));
const URL = urlFlag ? urlFlag.slice(6) : 'https://colormixing.aoidevlab.workers.dev/match/';
const hexArg = args.find(a => !a.startsWith('--'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

function normHex(h) {
  const s = String(h).trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) throw new Error(`Mã màu không hợp lệ: "${h}" (cần 6 ký tự HEX, ví dụ D077A2)`);
  return '#' + s.toUpperCase();
}

async function readPaints(page) {
  return page.$$eval('#jars .jar', jars => jars.map(j => ({
    pi: +j.dataset.pi,
    name: (j.querySelector('.nm') || {}).textContent || '',
    hex: ((j.querySelector('img.blob') || {}).dataset || {}).k?.split('|')[1],
  })));
}

// Chờ cho đề bài + bộ sơn không đổi trong `ms` (trang có thể hiện đề tạm rồi mới thay đề thật)
async function waitStable(page, ms = 2000) {
  const sig = () => page.evaluate(() => (document.querySelector('#mTarget .hx')?.textContent || '') + '|' +
    [...document.querySelectorAll('#jars .jar img.blob')].map(i => i.dataset.k).join(','));
  let last = await sig(), since = Date.now();
  while (Date.now() - since < ms) {
    await sleep(250);
    const s = await sig();
    if (s !== last) { last = s; since = Date.now(); }
  }
}

async function readTarget(page) {
  await page.waitForFunction(() => /#[0-9A-F]{6}/i.test(document.querySelector('#mTarget .hx')?.textContent || ''), null, { timeout: 15000 });
  const txt = await page.$eval('#mTarget .hx', el => el.textContent);
  const m = txt.match(/#[0-9A-Fa-f]{6}/);
  if (!m) throw new Error('Không đọc được màu đề bài trên trang');
  return m[0].toUpperCase();
}

// Số lượng sơn đang hiển thị trên nhãn lọ, ví dụ "RED×1.5"
async function jarCount(page, pi) {
  const t = await page.$eval(`#jars .jar[data-pi="${pi}"]`, el => el.textContent);
  const m = t.match(/×\s*([\d.]+)/);
  return m ? parseFloat(m[1]) : 0;
}

async function noFlyingDrops(page) {
  await page.waitForFunction(() => !document.querySelector('.drop'), null, { timeout: 10000 });
}

// Nhỏ 1 giọt sơn, thử lại nếu game đang bận (đang bỏ nửa, đang bay...)
async function addDab(page, pi) {
  const before = await jarCount(page, pi);
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.click(`#jars .jar[data-pi="${pi}"]`);
    await sleep(80);
    if ((await jarCount(page, pi)) > before + 0.01) { await noFlyingDrops(page); return; }
    await sleep(300);
  }
  throw new Error(`Không thêm được sơn #${pi}`);
}

// Ảnh nền bàn trộn khi chưa có sơn – dùng để dò vùng có sơn
async function snapshotSlab(page) {
  await page.evaluate(() => {
    const c = document.getElementById('dish');
    window.__slab = c.getContext('2d').getImageData(0, 0, c.width, c.height).data.slice();
  });
}

// Khung bao vùng có sơn (toạ độ CSS px tương đối canvas)
async function paintBBox(page) {
  return page.evaluate(() => {
    const c = document.getElementById('dish'), W = c.width, H = c.height;
    const d = c.getContext('2d').getImageData(0, 0, W, H).data, b = window.__slab;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) {
      const i = (y * W + x) * 4;
      if (Math.abs(d[i] - b[i]) + Math.abs(d[i + 1] - b[i + 1]) + Math.abs(d[i + 2] - b[i + 2]) > 40) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    const k = c.clientWidth / W;
    return x1 < 0 ? null : { x0: x0 * k, y0: y0 * k, x1: x1 * k, y1: y1 * k, cw: c.clientWidth, ch: c.clientHeight };
  });
}

// Khuấy cho tới khi nút (halfBtn / doneBtn) sáng lên.
// Game dùng MŨI DAO để trộn: mũi dao nằm lệch lên-trái so với con trỏ một đoạn d = 0.278*S
// (S = min(rộng, cao*1.15) của bàn, dao nghiêng 32°). Ta điều khiển con trỏ sao cho mũi dao quét kín vùng sơn.
async function stirUntil(page, btnSel) {
  const ready = () => page.$eval(btnSel, b => !b.disabled).catch(() => false);
  const box = await page.locator('#dish').boundingBox();
  const S = Math.min(box.width, box.height * 1.15), d = 0.2779 * S;
  const off = { x: Math.sin(32 * Math.PI / 180) * d, y: Math.cos(32 * Math.PI / 180) * d };
  const finger = (tx, ty) => [box.x + tx + off.x, box.y + ty + off.y];

  for (let round = 0; round < 40; round++) {
    if (await ready()) return;
    const bb = await paintBBox(page);
    if (!bb) throw new Error('Không thấy sơn trên bàn');
    const pad = 25;
    const X0 = Math.max(8, bb.x0 - pad), X1 = Math.min(bb.cw - 8, bb.x1 + pad);
    const Y0 = Math.max(8, bb.y0 - pad), Y1 = Math.min(bb.ch - 8, bb.y1 + pad);
    // các đường quét: ngang (lượt chẵn) hoặc dọc (lượt lẻ), cách nhau ~45px
    const pts = [];
    if (round % 2 === 0) {
      const rows = Math.max(2, Math.ceil((Y1 - Y0) / 45) + 1);
      for (let r = 0; r < rows; r++) { const y = Y0 + (Y1 - Y0) * r / (rows - 1); pts.push(r % 2 ? [X1, y, X0, y] : [X0, y, X1, y]); }
    } else {
      const cols = Math.max(2, Math.ceil((X1 - X0) / 45) + 1);
      for (let c = 0; c < cols; c++) { const x = X0 + (X1 - X0) * c / (cols - 1); pts.push(c % 2 ? [x, Y1, x, Y0] : [x, Y0, x, Y1]); }
    }
    const [sx, sy] = finger(pts[0][0], pts[0][1]);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (const [ax, ay, bx, by] of pts) {
      const len = Math.hypot(bx - ax, by - ay), n = Math.max(2, Math.ceil(len / 8)); // bước nhỏ để dao không nghiêng nhiều
      for (let i = 0; i <= n; i++) {
        const [fx, fy] = finger(ax + (bx - ax) * i / n, ay + (by - ay) * i / n);
        await page.mouse.move(fx, fy);
      }
      if (await ready()) break;
    }
    await page.mouse.up();
    await sleep(120);
  }
  await page.screenshot({ path: 'stir-fail.png' });
  throw new Error(`Khuấy mãi mà ${btnSel} vẫn chưa bật (xem stir-fail.png)`);
}

async function main() {
  const browser = await chromium.launch({ headless: flags.has('--headless') });
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, locale: 'en-US' });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#jars .jar', { state: 'visible', timeout: 30000 });
  await waitStable(page);

  let target;
  if (hexArg) {
    target = normHex(hexArg);
    // trang có thể chưa khởi tạo xong -> bấm lại cho tới khi hộp thoại mở
    for (let i = 0; ; i++) {
      await page.click('#myQBtn');
      try { await page.waitForSelector('#myQOv.show', { timeout: 1500 }); break; }
      catch (e) { if (i >= 10) throw new Error('Không mở được hộp thoại "Pick a color"'); }
    }
    await page.fill('#mqHex', target.slice(1));
    await page.waitForFunction(() => !document.getElementById('mqGo').disabled &&
      /reach 100%|Too vivid/i.test(document.querySelector('#myQOv .card')?.innerText || ''), null, { timeout: 15000 }).catch(() => {});
    const note = await page.$eval('#myQOv .card', el => el.innerText.replace(/\s+/g, ' '));
    if (/vivid/i.test(note)) console.log(`⚠ Trang báo: "${note.match(/Too vivid[^%]*%/)?.[0] || 'màu quá rực'}" -> chỉ pha được màu gần nhất`);
    else if (/reach 100%/i.test(note)) console.log('ℹ Trang xác nhận màu này pha được 100%');
    await page.click('#mqGo');
    // chờ trang đổi đề bài và bộ sơn
    await page.waitForFunction(t => (document.querySelector('#mTarget .hx')?.textContent || '').toUpperCase().includes(t), target, { timeout: 10000 });
    await waitStable(page, 1200);
  } else {
    target = await readTarget(page);
  }

  const paints = await readPaints(page);
  if (paints.some(p => !p.hex)) throw new Error('Không đọc được mã màu của lọ sơn');
  console.log(`🎯 Màu đề bài: ${target}`);
  console.log('🎨 Bộ sơn:', paints.map(p => `${p.name}=${p.hex}`).join(', '));

  console.time('⏱ Giải');
  const sol = solve(paints, target);
  console.timeEnd('⏱ Giải');
  const name = pi => paints.find(p => p.pi === +pi).name;
  const fmt = o => Object.entries(o).map(([pi, k]) => `${name(pi)}×${k}`).join(', ') || '(không)';
  console.log(`📋 Công thức (${sol.pct}% → ${sol.hex.toUpperCase()}):`);
  console.log(`   1) Nhỏ: ${fmt(sol.plan.pre)}`);
  if (sol.plan.half) { console.log('   2) Khuấy rồi bấm "Toss half"'); console.log(`   3) Nhỏ thêm: ${fmt(sol.plan.post)}`); }

  // ---- Thực hiện trên trang ----
  await page.click('#washBtn').catch(() => {}); // dọn bàn cho chắc
  await sleep(600);
  await snapshotSlab(page);
  for (const [pi, k] of Object.entries(sol.plan.pre)) for (let i = 0; i < k; i++) await addDab(page, pi);
  if (sol.plan.half) {
    await stirUntil(page, '#halfBtn');
    await page.click('#halfBtn');
    await sleep(500);
    for (const [pi, k] of Object.entries(sol.plan.post)) for (let i = 0; i < k; i++) await addDab(page, pi);
  }
  await stirUntil(page, '#doneBtn');
  await page.click('#doneBtn');

  await page.waitForSelector('#mRes.show', { timeout: 10000 });
  await sleep(2500); // chờ hiệu ứng đếm %
  const res = await page.evaluate(() => ({
    pct: document.getElementById('mPct')?.textContent,
    hexes: [...document.querySelectorAll('#mRes .h')].map(e => e.textContent),
  }));
  console.log(`✅ Kết quả trên trang: MATCH ${res.pct}% | đề ${res.hexes[0]} | pha được ${res.hexes[1]}`);
  await page.screenshot({ path: 'result.png' });
  console.log('📸 Đã lưu ảnh: result.png');

  if (flags.has('--keep')) { console.log('Trình duyệt vẫn mở – đóng cửa sổ để thoát.'); await page.waitForEvent('close', { timeout: 0 }); }
  await browser.close();
  if (String(res.pct) !== '100') process.exitCode = 2;
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
