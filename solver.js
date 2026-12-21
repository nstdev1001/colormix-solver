// Bộ giải mix màu – mô phỏng y hệt công thức của game Colormatching.
// Game: mixColors(counts) = 0.82*exp(-Σabs*c/n) + 0.18*Σrgb*c/n  (theo từng kênh R,G,B)
// 100% chỉ khi HEX (đã làm tròn) của màu trộn TRÙNG KHÍT HEX mục tiêu.
// Luật thao tác: tối đa 10 "giọt" trên bàn; "Toss half" nhân mọi lượng với 0.5
// (sau đó lại được thêm giọt tới khi tổng = 10).

const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255);
const toHex = c => '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

function lab(c) {
  const l = c.map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  let x = (l[0] * 0.4124 + l[1] * 0.3576 + l[2] * 0.1805) / 0.95047,
      y = l[0] * 0.2126 + l[1] * 0.7152 + l[2] * 0.0722,
      z = (l[0] * 0.0193 + l[1] * 0.1192 + l[2] * 0.9505) / 1.08883;
  const f = v => v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116;
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const dE = (a, b) => { const A = lab(a), B = lab(b); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); };

// Điểm giống hệt game: 100 chỉ khi HEX trùng, còn lại tối đa 99.
function pctOf(targetHex, mixRgb) {
  const A = targetHex.toLowerCase(), B = toHex(mixRgb);
  if (A === B) return 100;
  return Math.max(0, Math.min(99, Math.round(100 - dE(hex2rgb(A), hex2rgb(B)) * 0.95)));
}

function preparePaints(paints) {
  // paints: [{pi, hex}] – pi là chỉ số trong mảng PAINTS của game (data-pi của lọ sơn)
  return paints
    .map(p => { const rgb = hex2rgb(p.hex.toLowerCase()); return { ...p, hex: p.hex.toLowerCase(), rgb, abs: rgb.map(v => -Math.log(Math.max(v, 0.02))) }; })
    .sort((a, b) => a.pi - b.pi); // game duyệt object counts theo thứ tự key số tăng dần
}

// Tái hiện CHÍNH XÁC phép tính của game (cùng thứ tự cộng dồn số thực).
function exactMix(P, counts) {
  let n = 0; const ab = [0, 0, 0], li = [0, 0, 0];
  for (const p of P) {
    const c = counts[p.pi]; if (!c) continue; n += c;
    for (let j = 0; j < 3; j++) { ab[j] += p.abs[j] * c; li[j] += p.rgb[j] * c; }
  }
  if (!n) return null;
  return ab.map((a, j) => 0.82 * Math.exp(-a / n) + 0.18 * li[j] / n);
}

// Mô phỏng một kế hoạch: pre (giọt) -> [toss half] -> post (giọt). Trả về counts cuối như trong game.
function simulate(P, plan) {
  const counts = {};
  for (const [pi, k] of Object.entries(plan.pre)) counts[pi] = (counts[pi] || 0) + k;
  if (plan.half) for (const k in counts) counts[k] *= 0.5;
  for (const [pi, k] of Object.entries(plan.post || {})) counts[pi] = (counts[pi] || 0) + k;
  return counts;
}

/**
 * Tìm công thức. Trả về { plan, hex, pct, clicks }.
 *  - Bước 1: không dùng "Toss half": mọi tổ hợp ≤ 10 giọt.
 *  - Bước 2: dùng 1 lần "Toss half": trọng số theo đơn vị nửa giọt, tổng ≤ 20.
 * Ưu tiên công thức đạt 100% với ít lần bấm nhất; nếu không có thì trả về công thức gần nhất.
 */
function solve(paintsIn, targetHex) {
  const P = preparePaints(paintsIn);
  const T = targetHex.toLowerCase();
  const TL = lab(hex2rgb(T));
  const m = P.length;
  let best = null; // {plan, hex, pct, clicks, d}

  const consider = plan => {
    const counts = simulate(P, plan);
    const distinct = Object.values(counts).filter(v => v > 0).length;
    if (distinct < 2) return; // game bắt buộc ≥ 2 màu mới bấm "Done!"
    const rgb = exactMix(P, counts);
    const hex = toHex(rgb);
    const pct = pctOf(T, rgb);
    const L = lab(hex2rgb(hex));
    const d = Math.hypot(L[0] - TL[0], L[1] - TL[1], L[2] - TL[2]);
    const clicks = Object.values(plan.pre).reduce((a, b) => a + b, 0) + (plan.half ? 1 : 0) +
      Object.values(plan.post || {}).reduce((a, b) => a + b, 0);
    const better = !best || pct > best.pct || (pct === best.pct && (pct === 100 ? clicks < best.clicks : d < best.d - 1e-9));
    if (better) best = { plan, hex, pct, clicks, d };
  };

  // Liệt kê vector trọng số w (độ dài m) với tổng ≤ maxSum, dùng tổng cộng dồn để nhanh.
  function enumerate(maxSum, onLeaf) {
    const w = new Array(m).fill(0);
    const ab = [0, 0, 0], li = [0, 0, 0];
    const rec = (i, left, n) => {
      if (i === m) { if (n > 0) onLeaf(w, ab, li, n); return; }
      const p = P[i];
      for (let c = 0; c <= left; c++) {
        w[i] = c;
        if (c) for (let j = 0; j < 3; j++) { ab[j] += p.abs[j]; li[j] += p.rgb[j]; }
        rec(i + 1, left - c, n + c);
      }
      // vòng lặp đã cộng dồn `left` lần -> hoàn tác
      w[i] = 0;
      for (let j = 0; j < 3; j++) { ab[j] -= p.abs[j] * left; li[j] -= p.rgb[j] * left; }
    };
    rec(0, maxSum, 0);
  }

  const Tr = hex2rgb(T);
  const quickHex = (ab, li, n) => {
    // so nhanh từng kênh để loại sớm
    let s = '#';
    for (let j = 0; j < 3; j++) {
      const v = Math.round(Math.min(1, Math.max(0, 0.82 * Math.exp(-ab[j] / n) + 0.18 * li[j] / n)) * 255);
      if (Math.abs(v - Math.round(Tr[j] * 255)) > 1) return null;
      s += v.toString(16).padStart(2, '0');
    }
    return s;
  };

  // Bước 1: không Toss half
  enumerate(10, (w, ab, li, n) => {
    if (!quickHex(ab, li, n)) return;
    const pre = {}; w.forEach((c, i) => { if (c) pre[P[i].pi] = c; });
    consider({ pre, half: false, post: {} });
  });

  // Gần đúng tốt nhất của bước 1 (khi chưa có 100%) – duyệt lại thô để có phương án dự phòng
  if (!best || best.pct < 100) {
    enumerate(10, (w, ab, li, n) => {
      const rgb = ab.map((a, j) => 0.82 * Math.exp(-a / n) + 0.18 * li[j] / n);
      const L = lab(rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255) / 255));
      const d = Math.hypot(L[0] - TL[0], L[1] - TL[1], L[2] - TL[2]);
      if (!best || d < best.d - 0.5) {
        const pre = {}; w.forEach((c, i) => { if (c) pre[P[i].pi] = c; });
        consider({ pre, half: false, post: {} });
      }
    });
  }

  // Bước 2: 1 lần Toss half. w tính theo nửa giọt: w = 1*pre + 2*post (pre ≤ 10, pre/2 + post ≤ 10)
  if (!best || best.pct < 100) {
    enumerate(20, (w, ab, li, n) => {
      if (!quickHex(ab, li, n)) return;
      if (w.every(c => c % 2 === 0)) return; // trùng với bước 1
      const pre = {}, post = {};
      w.forEach((c, i) => { const pi = P[i].pi; if (c % 2) pre[pi] = 1; const q = (c - (c % 2)) / 2; if (q) post[pi] = q; });
      if (!Object.keys(post).length) return;
      consider({ pre, half: true, post });
    });
  }

  return best;
}

module.exports = { solve, simulate, exactMix, preparePaints, pctOf, toHex, hex2rgb };
