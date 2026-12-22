#!/usr/bin/env node
// Tool Playwright tự động pha màu trên https://colormixing.aoidevlab.workers.dev/match/
// Cách dùng:
//   node index.js D077A2            -> đặt đề bài bằng HEX rồi pha cho đúng 100%
//   node index.js                   -> giải đề bài đang hiển thị trên trang
//   node index.js E8456B --headless -> chạy ẩn trình duyệt (tự đóng khi xong)
//   node index.js E8456B --close    -> tự đóng trình duyệt khi xong (mặc định: giữ mở)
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
const signature = page => page.evaluate(() => (document.querySelector('#mTarget .hx')?.textContent || '') + '|' +
  [...document.querySelectorAll('#jars .jar img.blob')].map(i => i.dataset.k).join(','));
async function waitStable(page, ms) {
  let last = await signature(page), since = Date.now();
  while (Date.now() - since < ms) {
    await sleep(100);
    const s = await signature(page);
    if (s !== last) { last = s; since = Date.now(); }
  }
}

// Chờ bàn trượt xong (trang xoá `transition` đúng lúc hết bận) và mọi giọt sơn đã rơi xuống bàn
async function waitIdle(page) {
  await page.waitForFunction(() => !document.getElementById('dishBox')?.style.transition && !document.querySelector('.drop'), null, { timeout: 15000 });
}

async function readTarget(page) {
  await page.waitForFunction(() => /#[0-9A-F]{6}/i.test(document.querySelector('#mTarget .hx')?.textContent || ''), null, { timeout: 15000 });
  const txt = await page.$eval('#mTarget .hx', el => el.textContent);
  const m = txt.match(/#[0-9A-Fa-f]{6}/);
  if (!m) throw new Error('Không đọc được màu đề bài trên trang');
  return m[0].toUpperCase();
}

// Số lượng từng sơn đang hiển thị trên nhãn lọ, ví dụ "RED×1.5" -> { pi: 1.5 }
async function jarCounts(page) {
  return page.$$eval('#jars .jar', jars => Object.fromEntries(jars.map(j => {
    const m = j.textContent.match(/×\s*([\d.]+)/);
    return [j.dataset.pi, m ? parseFloat(m[1]) : 0];
  })));
}

// Nhỏ giọt liên tiếp cho tới khi đủ lượng `want` ({pi: lượng}). Game cho nhiều giọt bay cùng lúc nên
// không cần chờ từng giọt; bấm xong thì đếm lại trên nhãn, thiếu lọ nào bấm bù lọ đó.
async function addDabs(page, want) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const have = await jarCounts(page);
    const missing = Object.entries(want).map(([pi, k]) => [pi, Math.round(k - (have[pi] || 0))]);
    if (missing.some(([, k]) => k < 0)) throw new Error('Trên bàn đang thừa sơn so với công thức');
    if (missing.every(([, k]) => k === 0)) { await waitIdle(page); return; }
    if (attempt) await sleep(150);
    for (const [pi, k] of missing) {
      if (!k) continue;
      const jar = page.locator(`#jars .jar[data-pi="${pi}"]`);
      await jar.scrollIntoViewIfNeeded();
      const b = await jar.boundingBox();
      for (let i = 0; i < k; i++) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    }
  }
  throw new Error('Không nhỏ đủ sơn theo công thức');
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
// (S = min(rộng, cao*1.15) của bàn). Dao nghiêng 32°, và nghiêng thêm tối đa ±14° theo tốc độ kéo ngang,
// nên ta tính lại độ nghiêng ở từng bước để mũi dao đi đúng đường dù kéo nhanh.
// Mỗi mouse.move tốn khoảng 1 khung hình, còn game tự nội suy giữa hai điểm -> bước dài thì khuấy nhanh.
const STEP = 250;  // độ dài tối đa mỗi bước kéo (px)
const GAP = 0.7;   // khoảng cách giữa hai đường quét, tính theo bán kính mũi dao
async function stirUntil(page, btnSel) {
  const ready = () => page.$eval(btnSel, b => !b.disabled).catch(() => false);
  const box = await page.locator('#dish').boundingBox();
  const S = Math.min(box.width, box.height * 1.15), d = 0.2779 * S;
  const gap = GAP * box.width * 11 / 128; // 11/128 bề rộng bàn = bán kính mũi dao
  let vx = 0, px = null; // tốc độ kéo ngang (làm mượt như game) và vị trí con trỏ trước đó
  const moveTip = async (tx, ty) => {
    let fx = px ?? tx, a = 0, v = 0;
    for (let i = 0; i < 8; i++) {
      v = px === null ? 0 : vx * 0.7 + (fx - px) / S * 100 * 0.3;
      a = (-32 + Math.max(-14, Math.min(14, v * 1.6))) * Math.PI / 180;
      fx = tx - Math.sin(a) * d;
    }
    vx = v; px = fx;
    await page.mouse.move(box.x + fx, box.y + ty + Math.cos(a) * d);
  };

  for (let round = 0; round < 60; round++) {
    if (await ready()) return;
    const bb = await paintBBox(page);
    if (!bb) throw new Error('Không thấy sơn trên bàn');
    const X0 = Math.max(8, bb.x0), X1 = Math.min(bb.cw - 8, bb.x1);
    const Y0 = Math.max(8, bb.y0), Y1 = Math.min(bb.ch - 8, bb.y1);
    // các đường quét: ngang (lượt chẵn) hoặc dọc (lượt lẻ)
    const horiz = round % 2 === 0, [A0, A1, B0, B1] = horiz ? [X0, X1, Y0, Y1] : [Y0, Y1, X0, X1];
    const lines = Math.max(2, Math.ceil((B1 - B0) / gap) + 1);
    px = null; vx = 0;
    let down = false, done = false;
    for (let r = 0; r < lines && !done; r++) {
      const b = B0 + (B1 - B0) * r / (lines - 1), n = Math.max(1, Math.ceil((A1 - A0) / STEP));
      for (let i = 0; i <= n; i++) {
        const t = r % 2 ? 1 - i / n : i / n, a = A0 + (A1 - A0) * t;
        await (horiz ? moveTip(a, b) : moveTip(b, a));
        if (!down) { await page.mouse.down(); down = true; vx = 0; }
      }
      done = await ready();
    }
    await page.mouse.up();
  }
  await page.screenshot({ path: 'stir-fail.png' });
  throw new Error(`Khuấy mãi mà ${btnSel} vẫn chưa bật (xem stir-fail.png)`);
}

// Mặc định giữ cửa sổ mở (kể cả khi lỗi) cho tới khi người dùng tự đóng. Chạy ẩn thì luôn đóng.
async function main() {
  const headless = flags.has('--headless');
  const browser = await chromium.launch({ headless });
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, locale: 'en-US' });
  const closed = new Promise(r => { page.once('close', r); browser.once('disconnected', r); });
  try {
    await play(page);
  } catch (e) {
    console.error('❌', e.message);
    process.exitCode = 1;
  }
  if (!headless && !flags.has('--close')) {
    console.log('🖥  Trình duyệt vẫn mở – đóng cửa sổ trình duyệt để thoát.');
    await closed;
  }
  await browser.close();
}

async function play(page) {
  const started = Date.now();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#jars .jar', { state: 'visible', timeout: 30000 });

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
  } else {
    await waitStable(page, 2000);
    target = await readTarget(page);
  }

  const sigBefore = await signature(page);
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
  await waitIdle(page);
  if (await signature(page) !== sigBefore) throw new Error('Trang vừa đổi đề/bộ sơn, hãy chạy lại');
  await page.click('#washBtn').catch(() => {}); // dọn bàn cho chắc
  await waitIdle(page);
  await sleep(100); // chờ bàn vẽ lại
  await snapshotSlab(page);
  const { pre, half, post } = sol.plan, want = { ...pre };
  await addDabs(page, want);
  if (half) {
    await stirUntil(page, '#halfBtn');
    await page.click('#halfBtn');
    for (const pi in want) want[pi] /= 2;
    // lượng trên nhãn giảm một nửa đúng lúc game bỏ xong
    for (const end = Date.now() + 10000; ;) {
      const have = await jarCounts(page);
      if (Object.entries(want).every(([pi, k]) => Math.abs(have[pi] - k) < 0.05)) break;
      if (Date.now() > end) throw new Error('"Toss half" không có tác dụng');
      await sleep(50);
    }
    for (const [pi, k] of Object.entries(post)) want[pi] = (want[pi] || 0) + k;
    await addDabs(page, want);
  }
  await stirUntil(page, '#doneBtn');
  await page.click('#doneBtn');

  await page.waitForSelector('#mRes.show', { timeout: 10000 });
  // chờ hiệu ứng đếm % dừng lại
  await page.waitForSelector('#mRes.filled', { timeout: 5000 }).catch(() => {});
  const pct = () => page.$eval('#mPct', el => el.textContent);
  for (let last = await pct(), since = Date.now(); Date.now() - since < 300;) {
    await sleep(50);
    const now = await pct();
    if (now !== last) { last = now; since = Date.now(); }
  }
  const res = await page.evaluate(() => ({
    pct: document.getElementById('mPct')?.textContent,
    hexes: [...document.querySelectorAll('#mRes .h')].map(e => e.textContent),
  }));
  console.log(`✅ Kết quả trên trang: MATCH ${res.pct}% | đề ${res.hexes[0]} | pha được ${res.hexes[1]}`);
  console.log(`⏱ Tổng thời gian: ${((Date.now() - started) / 1000).toFixed(1)} giây`);
  await page.screenshot({ path: 'result.png' });
  console.log('📸 Đã lưu ảnh: result.png');

  if (String(res.pct) !== '100') process.exitCode = 2;
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
