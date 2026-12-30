// 슬기로운 배구생활 · 공 궤적 찾기 (motion.js 에서 사용). 모두 기기에서 계산해 비용이 없음
// - 공 후보 찾기: VballNetFastV1 (MIT, Copyright (c) 2025 Alexander Sigatchov, github.com/asigatchov/fast-volleyball-tracking-inference) → assets/ball.onnx, 고지는 assets/ball-LICENSE.txt
// - 궤적: 장면마다 나온 후보들을 '던져진 물체는 포물선으로 난다'는 규칙으로 이어, 들고 있는 공이나 잘못 잡은 것을 걸러 냄
(function (root) {
  const W = 512, H = 288, SEQ = 9;
  const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
  let sess = null;
  function load() {
    return sess ??= (async () => {
      const cfg = root.SV_BALL_CONFIG || {}, base = cfg.ort || ORT, ort = await import(base + 'ort.wasm.min.mjs');
      ort.env.wasm.wasmPaths = base; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
      const s = await ort.InferenceSession.create(cfg.model || 'assets/ball.onnx?v=1', { executionProviders: ['wasm'] }); return { ort, s };
    })().catch(e => { sess = null; throw e; });
  }
  let cv = null, cx = null; const PAD = 112;
  const place = asp => { const h = Math.min(H, Math.round(W * asp)), w = Math.min(W, Math.round(h / asp)); return [(W - w) >> 1, (H - h) >> 1, w, h]; }; // 비율을 지켜 넣을 자리 (세로 영상은 양옆이 빔)
  function gray(src, asp) { // 그림(영상, 장면 사진)을 모델 크기의 흑백으로
    if (!cv) { cv = document.createElement('canvas'); cv.width = W; cv.height = H; cx = cv.getContext('2d', { willReadFrequently: true }); cx.imageSmoothingQuality = 'high'; }
    cx.fillStyle = `rgb(${PAD},${PAD},${PAD})`; cx.fillRect(0, 0, W, H); cx.drawImage(src, ...place(asp)); const d = cx.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; return g;
  }
  function grayPart(src, x, y, w) { // 그림의 한 부분(가로 w, 16:9)만 크게. 밖으로 나간 곳은 회색
    if (!cv) gray(src, 1); cx.fillStyle = `rgb(${PAD},${PAD},${PAD})`; cx.fillRect(0, 0, W, H); const k = W / w; cx.drawImage(src, -x * k, -y * k, src.width * k, src.height * k); const d = cx.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; return g;
  }
  const half = g => { const o = new Uint8Array(W * H).fill(PAD); for (let r = 0; r < H / 2; r++) for (let c = 0; c < W / 2; c++) { const i = r * 2 * W + c * 2; o[(r + H / 4) * W + c + W / 4] = (g[i] + g[i + 1] + g[i + W] + g[i + W + 1]) >> 2; } return o; };
  // 흑백 장면 여러 장 → 장면마다 공 후보 [점수, x(0~1), y(0~1)]. 가까이 찍어 공이 크면 못 알아보므로 절반 크기로도 한 번 더 찾음
  async function find(frames, asp, onp, alive = () => true) {
    const { ort, s } = await load(), n = frames.length, out = frames.map(() => []), [px, py, pw, ph] = place(asp); if (n < SEQ) return out;
    for (let k = 0; k < n; k += SEQ) for (const small of [0, 1]) {
      if (!alive()) return null; const a = Math.min(k, n - SEQ), x = new Float32Array(SEQ * W * H);
      for (let j = 0; j < SEQ; j++) { const g = small ? half(frames[a + j]) : frames[a + j]; for (let i = 0, o = j * W * H; i < g.length; i++) x[o + i] = g[i] / 255; }
      const y = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, SEQ, H, W]) }))[s.outputNames[0]].data;
      for (let j = 0; j < SEQ; j++) if (a + j >= k) for (const p of peaks(y, j * W * H)) {
        const u = ((small ? (p[1] - W / 4) * 2 : p[1]) - px) / pw, v = ((small ? (p[2] - H / 4) * 2 : p[2]) - py) / ph, L = out[a + j]; if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        const same = L.find(q => Math.abs(q[1] - u) * pw < 7 && Math.abs(q[2] - v) * ph < 7); if (same) same[0] = Math.min(1, same[0] + p[0] * 0.5); else L.push([p[0], u, v]);
      }
      onp?.(Math.min(1, (k + SEQ * (small + 1) / 2) / n)); await new Promise(r => setTimeout(r, 0));
    }
    return out;
  }
  function peaks(y, o) {
    const L = [];
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) { const v = y[o + r * W + c]; if (v < 0.08) continue; const near = L.find(p => Math.abs(p[1] - c) <= 9 && Math.abs(p[2] - r) <= 9); if (!near) L.push([v, c, r]); else if (v > near[0]) { near[0] = v; near[1] = c; near[2] = r; } }
    return L.sort((a, b) => b[0] - a[0]).slice(0, 8).map(p => { // 가운데를 소수점까지
      let s = 0, x = 0, z = 0; for (let r = Math.max(0, p[2] - 4); r <= Math.min(H - 1, p[2] + 4); r++) for (let c = Math.max(0, p[1] - 4); c <= Math.min(W - 1, p[1] + 4); c++) { const v = y[o + r * W + c]; if (v > 0.08) { s += v; x += v * c; z += v * r; } }
      return [p[0], x / s + 0.5, z / s + 0.5];
    });
  }

  /* ---------- 카메라 움직임 ----------
     배경의 또렷한 점들이 다음 장면에서 어디로 갔는지 보고, 가장 많은 점이 함께 움직인 만큼을 카메라가 움직인 것으로 봄.
     영상 위에 얹은 글자(카메라가 움직여도 제자리)는 따로 찾아 뺌. 결과: 장면마다 [x, y] = 첫 장면의 배경이 지금 얼마나 옮겨 가 보이는지 (긴 쪽 1) */
  const CL = 480, camSize = asp => asp > 1 ? [Math.round(CL / asp), CL] : [CL, Math.round(CL * asp)];
  let kv = null, kx = null;
  function camGray(src, asp) { const [w, h] = camSize(asp); if (!kv) { kv = document.createElement('canvas'); kx = kv.getContext('2d', { willReadFrequently: true }); } if (kv.width !== w || kv.height !== h) { kv.width = w; kv.height = h; } kx.imageSmoothingQuality = 'high'; kx.drawImage(src, 0, 0, w, h); const d = kx.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; return g; }
  // 앞 장면과 달라진 점의 수. 편집하거나 메신저로 보낸 영상은 60프레임이라도 같은 그림이 여러 장씩 되풀이됨
  const moved = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 9) n++; return n; };
  function camera(asp) {
    const [w, h] = camSize(asp), w2 = w >> 1, h2 = h >> 1, C = 20, nx = Math.floor((w - 24) / C), ny = Math.floor((h - 24) / C), steps = [], diff = [null]; let was = null, guess = [0, 0];
    const down = g => { const o = new Uint8Array(w2 * h2); for (let r = 0; r < h2; r++) for (let c = 0; c < w2; c++) { const i = r * 2 * w + c * 2; o[r * w2 + c] = (g[i] + g[i + 1] + g[i + w] + g[i + w + 1]) >> 2; } return o; };
    const sad = (A, B, W, x, y, u, v, R, cut) => { let s = 0; for (let r = -R; r <= R; r++) { let i = (y + r) * W + x - R, j = (v + r) * W + u - R; for (let c = -R; c <= R; c++) s += Math.abs(A[i++] - B[j++]); if (s > cut) return s; } return s; };
    const corners = g => { const L = []; for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) { // 칸마다 가로와 세로로 모두 또렷한 점 하나
      let b = null; for (let y = 12 + cy * C; y < 12 + cy * C + C; y += 3) for (let x = 12 + cx * C; x < 12 + cx * C + C; x += 3) { let xx = 0, yy = 0, xy = 0; for (let r = -4; r <= 4; r += 2) for (let c = -4; c <= 4; c += 2) { const i = (y + r) * w + x + c, dx = g[i + 1] - g[i - 1], dy = g[i + w] - g[i - w]; xx += dx * dx; yy += dy * dy; xy += dx * dy; } const e = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy); if (!b || e > b.e) b = { e, x, y, k: cy * nx + cx }; }
      if (b.e > 900) L.push(b); } return L; };
    const vote = (D, tol = 0.9) => { let best = null; for (const a of D) { let n = 0, x = 0, y = 0; for (const b of D) if (Math.abs(a.u - b.u) < tol && Math.abs(a.v - b.v) < tol) { n++; x += b.u; y += b.v; } if (!best || n > best.n) best = { n, u: x / n, v: y / n }; } return best; };
    return {
      add(g) { // 장면을 차례로 넣음
        const s = down(g); if (!was) { was = { g, s }; return; } const mv0 = moved(was.g, g); diff.push(mv0); if (mv0 <= 6) { steps.push(null); return; } const A = was, D = [];
        for (const p of corners(A.g)) {
          const x = p.x >> 1, y = p.y >> 1; let b = null, m2 = 1e9; const tryAt = (u, v) => { if (u < 4 || v < 4 || u > w2 - 5 || v > h2 - 5) return; const e = sad(A.s, s, w2, x, y, u, v, 3, b ? b.e : 1e9); if (!b || e < b.e) b = { e, u, v }; };
          const gx = Math.round(guess[0] / 2), gy = Math.round(guess[1] / 2); for (const [ox, oy, R] of steps.length ? [[gx, gy, 5], [0, 0, 1]] : [[0, 0, 12]]) for (let r = -R; r <= R; r++) for (let c = -R; c <= R; c++) tryAt(x + ox + c, y + oy + r);
          if (!b || b.e > 49 * 14) continue; const U = p.x + (b.u - x) * 2, V = p.y + (b.v - y) * 2, E = {}, at = (c, r) => { const u = U + c, v = V + r; if (u < 6 || v < 6 || u > w - 7 || v > h - 7) return 1e9; return E[c + ',' + r] ??= sad(A.g, g, w, p.x, p.y, u, v, 4, 1e9); };
          let q = null; for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) { const e = at(c, r); if (!q || e < q.e) q = { e, c, r }; } if (!q || q.e > 81 * 12) continue;
          const sub = (l, m, r) => { const d = l + r - 2 * m; return d > 0 && l < 1e8 && r < 1e8 ? Math.max(-0.5, Math.min(0.5, (l - r) / 2 / d)) : 0; };
          D.push({ k: p.k, x: p.x, y: p.y, u: U + q.c - p.x + sub(at(q.c - 1, q.r), q.e, at(q.c + 1, q.r)), v: V + q.r - p.y + sub(at(q.c, q.r - 1), q.e, at(q.c, q.r + 1)) });
        }
        steps.push(D); const mv = vote(D.filter(d => Math.hypot(d.u, d.v) > 0.6)), z = D.filter(d => Math.hypot(d.u, d.v) <= 0.6).length; guess = mv && mv.n >= Math.max(6, z * 0.35) ? [mv.u, mv.v] : [0, 0]; was = { g, s };
      },
      done() {
        const still = new Map(), seen = new Map(); let moving = 0;
        for (const D of steps) { if (!D) continue; // 화면 넓은 곳이 함께 움직인 장면에서 제자리에 남은 칸 = 얹은 글자
          const M = vote(D.filter(d => Math.hypot(d.u, d.v) > 1)), z = D.filter(d => Math.hypot(d.u, d.v) <= 0.3); if (!M || M.n < Math.max(8, z.length * 0.35)) continue;
          const I = D.filter(d => Math.abs(d.u - M.u) < 0.9 && Math.abs(d.v - M.v) < 0.9), X = I.map(d => d.x); if (Math.max(...X) - Math.min(...X) < w * 0.45) continue; moving++; z.forEach(d => still.set(d.k, (still.get(d.k) || 0) + 1)); D.forEach(d => seen.set(d.k, (seen.get(d.k) || 0) + 1));
        }
        const over = new Set(moving >= 5 ? [...still].filter(([k, n]) => n >= 4 && n > seen.get(k) * 0.6).map(q => q[0]) : []), O = [[0, 0]]; let x = 0, y = 0;
        for (const D of steps) { if (!D) { O.push([x / CL, y / CL]); continue; } const L = D.filter(d => !over.has(d.k)), M = vote(L); if (M && M.n >= Math.max(5, L.length * 0.2)) { x += Math.abs(M.u) < 0.06 ? 0 : M.u; y += Math.abs(M.v) < 0.06 ? 0 : M.v; } O.push([x / CL, y / CL]); }
        // key[i]: i번째와 같은 그림이 처음 나온 장면. 똑같거나, 주변 장면들의 변화에 견주어 거의 달라지지 않았으면 되풀이된 그림
        const key = diff.map((v, i) => i); for (let i = 1; i < diff.length; i++) { const L = diff.slice(Math.max(1, i - 7), i + 8).filter(v => v > 6).sort((a, b) => a - b), m = L[L.length >> 1] || 0; if (diff[i] <= 6 || (L.length >= 4 && diff[i] < m * 0.16)) key[i] = key[i - 1]; }
        O.key = key; return O;
      },
    };
  }

  /* ---------- 후보 → 포물선 ---------- 좌표 단위: 화면의 긴 쪽이 1000 */
  const G0 = 1100; // 처음 어림하는 떨어지는 빠르기(긴 쪽 1000 기준). 점이 모이면 점에 맞춤
  function fit(P, G = G0) { // x는 일정한 빠르기(점이 많으면 조금 휘는 것 허용), y는 포물선. 점이 적으면 G0 쪽으로 붙잡음
    const n = P.length, t0 = P[0].t, T = P.map(p => p.t - t0), solve = (v, deg, pull, want) => {
      const S = [0, 0, 0, 0, 0], R = [0, 0, 0]; for (let i = 0; i < n; i++) { let q = 1; for (let k = 0; k < 5; k++) { S[k] += q; if (k < 3) R[k] += q * v[i]; q *= T[i]; } }
      if (deg === 1) { const d = S[0] * S[2] - S[1] * S[1] || 1e-9; return [(R[0] * S[2] - R[1] * S[1]) / d, (S[0] * R[1] - S[1] * R[0]) / d, 0]; }
      const A = [[S[0], S[1], S[2], R[0]], [S[1], S[2], S[3], R[1]], [S[2], S[3], S[4] + pull, R[2] + pull * want]];
      for (let i = 0; i < 3; i++) { let m = i; for (let r = i + 1; r < 3; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;[A[i], A[m]] = [A[m], A[i]]; for (let r = 0; r < 3; r++) if (r !== i) { const f = A[r][i] / (A[i][i] || 1e-12); for (let c = i; c < 4; c++) A[r][c] -= f * A[i][c]; } }
      return [0, 1, 2].map(i => A[i][3] / (A[i][i] || 1e-12));
    };
    const span = T[n - 1], x = solve(P.map(p => p.x), n > 7 && span > 0.3 ? 2 : 1, 2e-3, 0), y = solve(P.map(p => p.y), 2, 6e-5, G / 2);
    return { t0, x, y, at: t => { const d = t - t0; return [x[0] + x[1] * d + x[2] * d * d, y[0] + y[1] * d + y[2] * d * d]; }, vel: t => { const d = t - t0; return [x[1] + 2 * x[2] * d, y[1] + 2 * y[2] * d]; }, g: y[2] * 2 };
  }
  const rms = (P, f) => Math.sqrt(P.reduce((s, p) => { const q = f.at(p.t); return s + (p.x - q[0]) ** 2 + (p.y - q[1]) ** 2; }, 0) / P.length);
  // F: [{ t, c: [[점수, x, y]] }] (x, y 0~1), asp: 세로/가로. 결과: 날아간 구간들 [{ a, b(처음·끝 시각), P, f }]
  // g: 고른 사람의 키로 셈한 '떨어지는 빠르기'(없으면 넓게 봄). 사람 몸 위에서 우연히 이어진 점들은 공처럼 떨어지지 않아 걸러짐
  function arcs(F, asp, g) {
    const N = F.length, w = 1000 / Math.max(1, asp), C = F.map(f => f.c.map(c => ({ t: f.t, s: c[0], x: c[1] * w, y: c[2] * w * asp }))); if (!N) return []; C.forEach((l, i) => l.forEach(p => p.i = i));
    const all = [], lo = g ? g * 0.35 : 350, hi = g ? g * 2.4 : 5000, unit = g ? g / 5.8 : 0; // unit: 사람 키
    const grow = P => {
      let f = fit(P, g);
      for (const dir of [1, -1]) {
        for (;;) {
          const e = dir > 0 ? P[P.length - 1] : P[0]; let best = null;
          for (let i = e.i + dir; i >= 0 && i < N && Math.abs(F[i].t - e.t) < 0.16 && !best; i += dir) {
            const q = f.at(F[i].t), v = f.vel(F[i].t), gap = Math.abs(F[i].t - e.t), tol = 7 + (P.length < 4 ? 14 : 5) + Math.hypot(v[0], v[1]) * gap * (P.length < 4 ? 0.2 : 0.1) + (gap > 0.05 ? 6 : 0);
            for (const c of C[i]) { const d = Math.hypot(c.x - q[0], c.y - q[1]); if (d < tol && (!best || d < best.d)) best = { d, c }; }
          }
          if (!best) break;
          const Q = dir > 0 ? [...P, best.c] : [best.c, ...P], h = fit(Q, g); if (rms(Q, h) > 6 + 0.004 * Math.hypot(...h.vel(best.c.t))) break; P = Q; f = h;
        }
      }
      return { P, f };
    };
    for (let i = 0; i < N; i++) for (const a of C[i]) for (let j = i + 1; j < N && F[j].t - F[i].t < 0.11; j++) for (const b of C[j]) {
      const dt = b.t - a.t, v = Math.hypot(b.x - a.x, b.y - a.y) / dt; if (v > 5000) continue;
      const r = grow([a, b]); if (r.P.length < 3) continue; all.push(r);
    }
    // 맞은 뒤에도 배경의 우연한 점들을 주워 늘어난 꼬리는 잘라 냄: 또렷하던 공이 갑자기 드문드문 흐려지는 곳부터
    const val = (P, a, b) => P.reduce((s, p) => s + 0.1 + p.s, 0) / Math.max(1, Math.round((b - a) / stp)), stp = N > 1 ? (F[N - 1].t - F[0].t) / (N - 1) : 0.033;
    const trim = P => { if (P.length < 10) return P; let c = P.length; for (let k = P.length - 2; k >= Math.max(7, P.length * 0.5); k--) { const T = P.slice(k), a = P[k - 1].t, b = P[P.length - 1].t; if (b - a > 2.5 * stp && val(T, a, b) < 0.35 * val(P.slice(0, k), P[0].t, a)) c = k; } return P.slice(0, c); };
    for (const r of all) {
      const Q = trim(r.P); if (Q.length < r.P.length) { r.P = Q; r.f = fit(Q, g); }
      const P = r.P, X = P.map(p => p.x), Y = P.map(p => p.y); r.a = P[0].t; r.b = P[P.length - 1].t; r.size = Math.hypot(Math.max(...X) - Math.min(...X), Math.max(...Y) - Math.min(...Y)); r.v = r.size / (r.b - r.a); r.e = rms(P, r.f);
      const slow = r.v < 900; r.ok = r.size > 30 && (P.length >= 5 || !slow) && !(r.b - r.a > 0.2 && slow && (r.f.g < lo || r.f.g > hi)) && !(P.length < 6 && slow); // 들고 있는 공(거의 안 움직이거나 휘지 않음)은 뺌
      r.score = P.reduce((s, p) => s + 0.5 + p.s, 0) - r.e * 0.25 * Math.sqrt(P.length);
    }
    // 긴 궤적을 먼저 고르고, 짧고 빠른 궤적(타격 직후 등)은 긴 궤적의 처음이나 끝에 바로 이어질 때만 받아들임
    const step = N > 1 ? (F[N - 1].t - F[0].t) / (N - 1) : 0.033, full = r => r.P.length / Math.max(1, Math.round((r.b - r.a) / step) + 1), used = new Set(), out = [];
    const free = r => { const share = r.P.filter(p => used.has(p)).length; return share <= 1 && share / r.P.length <= 0.34; }, take = r => { r.P.forEach(p => used.add(p)); out.push(r); };
    const long = all.filter(r => r.ok && r.P.length >= 7 && r.b - r.a >= 0.2 && r.size > (unit ? unit * 0.45 : 45) && full(r) >= 0.55).sort((x, y) => y.score - x.score);
    for (const r of long) if (free(r)) take(r);
    for (let more = true, k = 0; more && k < 4; k++) {
      more = false; const near = [];
      for (const r of all) if (!out.includes(r) && r.ok && full(r) >= 0.7 && free(r)) for (const q of out) {
        const m = r.a > q.a ? (r.a - q.b < step * 3.5 && r.a - q.b > -step * 1.5 ? meet(q, r) : null) : (q.a - r.b < step * 3.5 && q.a - r.b > -step * 1.5 ? meet(r, q) : null);
        if (m && m.d < 22 + 0.008 * Math.hypot(...(r.a > q.a ? m.v : m.u))) near.push({ r, s: r.score - m.d * 0.08 - r.e * 0.3 });
      }
      near.sort((x, y) => y.s - x.s); if (near[0] && near[0].s > 0.6) { take(near[0].r); more = true; }
    }
    return out.sort((x, y) => x.a - y.a);
  }
  // 두 궤적이 만나는 때 = 공이 맞은 때. 앞 궤적 끝과 뒤 궤적 시작 사이에서 두 곡선이 가장 가까운 시각
  function meet(p, q) {
    const lo = Math.min(p.b, q.a) - 0.04, hi = Math.max(p.b, q.a) + 0.04; if (q.a - p.b > 0.25 || p.b - q.a > 0.12) return null; let best = null;
    for (let t = lo; t <= hi; t += 0.004) { const a = p.f.at(t), b = q.f.at(t), d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (!best || d < best.d) best = { t, d, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; }
    const u = p.f.vel(best.t), v = q.f.vel(best.t), turn = Math.hypot(u[0] - v[0], u[1] - v[1]); if (best.d > 45 + 0.02 * Math.hypot(...v) || turn < 250) return null;
    return { ...best, from: p, to: q, u, v, turn };
  }
  const contacts = A => { const r = []; for (const p of A) for (const q of A) if (p !== q && q.a > p.a) { const m = meet(p, q); if (m) r.push(m); } return r.sort((a, b) => a.t - b.t); };
  // 사람을 고르기 전에 공만 보고 '공이 맞는 순간' 고르기. 스파이크·서브: 맞고 훨씬 빨라짐, 토스·리시브: 내려오던 공이 올라감
  function hits(A, motion, last = 1e9) { // last: 영상이 끝나는 때
    if (motion === 'block') return []; const sp = v => Math.hypot(v[0], v[1]), over = motion === 'spike' || motion === 'serve';
    // 뚜렷한 공이 있으면 드문드문한 것과, 같은 때에 겹쳐 있는 약한 것은 보지 않음
    const top = Math.max(1, ...A.map(r => r.score)), good = r => r.score >= Math.min(top * 0.5, 14) && !A.some(q => q.score > r.score * 1.6 && Math.min(q.b, r.b) - Math.max(q.a, r.a) > (r.b - r.a) * 0.6);
    const K = contacts(A).filter(k => good(k.from) && (over ? sp(k.v) > 700 && sp(k.v) > sp(k.u) * 1.5 && k.t > k.from.b - 0.12 : k.u[1] > -100 && k.v[1] < -150));
    // 맞고 나서 화면 밖으로 나가거나 몸에 가린 공: 내려오던 궤적이 끊긴 곳
    const ends = A.filter(r => r.P.length >= 8 && good(r) && r.f.vel(r.b)[1] > 80 && r.b < last - 0.06 && !K.some(k => k.from === r)).map(r => ({ t: r.b + 0.02, from: r }));
    return [...K.map(k => ({ ...k, w: k.from.score + (over ? 3 : Math.min(8, k.to.score)) })), ...ends.map(k => ({ ...k, w: k.from.score }))].sort((a, b) => b.w - a.w);
  }
  // 고른 사람의 손 가까이에서 맞은 공을 골라 앞뒤 궤적까지 이음. hand(t): 그때 손 위치, tall: 사람 키 (긴 쪽 1000 기준)
  function choose(A, tHit, hand, tall, motion) {
    const K = contacts(A), gap = (x, y, t) => Math.min(...hand(t).map(h => Math.hypot(h[0] - x, h[1] - y))) / tall, lim = motion === 'block' ? 1.6 : 0.55, over = motion === 'spike' || motion === 'serve'; let hit = null, chain = null;
    // 맞기 전에 있을 수 없는 궤적은 버림. 스파이크·서브: 치기 직전 공이 손보다 한참 아래에 있을 수 없음, 토스·리시브: 아래에서 솟아오르던 공을 받을 수 없음
    const sane = (r, t) => { if (motion === 'block') return true; if (!over) return r.f.vel(t)[1] > -tall * 1.2; const q = Math.max(r.a, t - 0.15), y = r.f.at(q)[1]; return y < Math.min(...hand(t).map(h => h[1])) + tall * 0.25; };
    const sp = v => Math.hypot(v[0], v[1]), sure = r => Math.min(1.6, r.score / 14) * 0.6 + Math.min(2, r.size / tall) * 0.12; // 길고 또렷한 궤적 뒤에 그 동작답게 튀어 나간 곳을 먼저
    const weak = k => { if (!over) return false; const e = k.to.f.at(k.to.b); return sp(k.v) < tall * (motion === 'spike' ? 5 : 3.5) || Math.hypot(e[0] - k.x, e[1] - k.y) < tall * 0.9; }; // 느리거나 몸 가까이서 끝나는 것은 공이 아니라 휘두른 팔
    const soar = k => motion === 'spike' && k.v[1] < -0.25 * sp(k.v);
    for (const k of K) { const d = gap(k.x, k.y, k.t), w = Math.abs(k.t - tHit); if (d < lim && w < 0.35 && sane(k.from, k.t) && !soar(k) && !weak(k)) { // 스파이크한 공이 위로 솟지는 않음
      const s = d + w * 2 - sure(k.from) - (over ? (sp(k.v) > sp(k.u) * 1.4 ? 0.3 : 0) : k.v[1] < 0 ? 0.35 : 0); if (!hit || s < hit.s) hit = { ...k, s }; } }
    if (motion !== 'block') for (const r of A) if (r.P.length >= 8 && r.score >= 7) for (let t = Math.max(r.a + 0.1, tHit - 0.25); t <= Math.min(r.b + 0.04, tHit + 0.25); t += 0.01) { // 맞은 뒤의 공이 안 잡혔으면, 또렷한 궤적이 손 가까이를 지나는 때
      const q = r.f.at(t), u = r.f.vel(t), d = gap(q[0], q[1], t), w = Math.abs(t - tHit), left = Math.max(0, r.b - t); if (u[1] < 60 || d > lim || !sane(r, t)) continue;
      const s = d + w * 2 + left * 1.5 - sure(r) - 0.05; if (!hit || s < hit.s) hit = { t, d: 0, x: q[0], y: q[1], from: r, to: null, u, v: null, s }; // 맞은 뒤로는 그 길로 가지 않으므로 거기서 끝냄
    }
    if (hit) chain = hit.to ? [hit.from, hit.to] : [hit.from];
    else { let best = null; for (const r of A) if (r.a > tHit - 0.05 || sane(r, Math.min(r.b, tHit))) for (let t = Math.max(r.a, tHit - 0.35); t <= Math.min(r.b, tHit + 0.35); t += 0.03) { const q = r.f.at(t), s = gap(q[0], q[1], t) + Math.abs(t - tHit); if (s < lim + 0.25 && (!best || s < best.s)) best = { s, r }; } if (!best) return null; chain = [best.r]; }
    const K2 = K.filter(c => c.t > c.from.b - 0.08 && c.t < c.to.a + 0.08); // 더 이을 때는 앞 궤적의 끝과 뒤 궤적의 처음이 맞닿은 곳만
    for (let k = 0; k < 3; k++) { const p = K2.filter(c => c.to === chain[0] && !chain.includes(c.from) && c.from.size > tall * 0.4 && c.v[1] < 0).sort((a, b) => b.from.score - a.from.score)[0]; if (p) chain.unshift(p.from); const n = K2.filter(c => c.from === chain[chain.length - 1] && !chain.includes(c.to) && !(hit && c.from === hit.from && (soar(c) || weak(c))) && c.to.size > tall * 0.4).sort((a, b) => b.to.score - a.to.score)[0]; if (n) chain.push(n.to); }
    const cut = chain.slice(1).map((q, i) => meet(chain[i], q)?.t ?? (chain[i].b + q.a) / 2);
    return { hit, chain, cut, at: t => { if (hit && !hit.to && t > hit.t + 0.03) return null; const i = cut.findIndex(c => t < c), k = i < 0 ? chain.length - 1 : i, r = chain[k], lo = k ? cut[k - 1] : r.a - 0.02, hi = k < cut.length ? cut[k] : r.b + 0.02; if (t < lo || t > hi) return null; return [...r.f.at(t), r.P.some(p => Math.abs(p.t - t) < 0.04) ? 1 : 0]; } };
  }
  /* 맞은 뒤의 공. 빠르고 흐려 몇 장면에만 잡히므로, 맞은 곳에서 곧게 뻗어 나가는 점들만 찾음.
     Q: [{ t, s, x, y }] (맞은 뒤 후보들), c: choose 결과, g: 떨어지는 빠르기, step: 장면 사이. 찾으면 c에 이어 붙이고 true */
  function after(c, Q, g, step, motion) {
    const h = c?.hit; if (!h || h.to) return false; const tall = g / 5.8, sp = v => Math.hypot(v[0], v[1]), over = motion === 'spike' || motion === 'serve', inS = sp(h.u), still = q => new Set(Q.filter(o => Math.hypot(o.x - q.x, o.y - q.y) < tall * 0.045).map(o => Math.round(o.t * 60))).size >= 4, N = Q.filter(q => q.t > h.t - step * 1.2 && q.t < h.t + 0.5 && !still(q)); // 여러 장면에서 같은 자리에 있는 것은 배경의 얼룩
    let best = null; for (const a of N) for (const b of N) { const d = b.t - a.t; if (d < step * 0.7 || d > 0.14 || a.t > h.t + 0.12) continue;
      const v0 = [(b.x - a.x) / d, (b.y - a.y) / d - g * d / 2], back = h.t - a.t, at = t => { const u = t - a.t; return [a.x + v0[0] * u, a.y + v0[1] * u + g * u * u / 2]; }, s0 = sp(v0);
      if (s0 > tall * 22 || s0 < (over ? Math.max(tall * 5, inS * 1.15) : tall * 0.8)) continue; if (over ? v0[1] < -0.25 * s0 : v0[1] > -tall * 0.5) continue;
      // 맞은 때가 한 장면쯤 어긋날 수 있어, 그 앞뒤에서 맞은 곳을 지나는지 봄
      let miss = 1e9; for (let t = h.t - step * 1.3; t <= h.t + step * 1.3; t += step / 6) { const q = at(t); miss = Math.min(miss, Math.hypot(q[0] - h.x, q[1] - h.y)); } if (miss > tall * 0.16) continue;
      const tol = tall * 0.045 + s0 * 0.004, by = new Map(); for (const q of N) { if (q.t < a.t - 1e-6) continue; const p = at(q.t), e = Math.hypot(p[0] - q.x, p[1] - q.y) / (tol * (1 + (q.t - a.t) * 2)); if (e < 1) { const w = 0.35 + q.s - e * 0.3, k = Math.round(q.t / step * 2); if (!by.has(k) || by.get(k).w < w) by.set(k, { w, q }); } }
      const P = [...by.values()].map(o => o.q).sort((x, y) => x.t - y.t); let n = 1; while (n < P.length && P[n].t - P[n - 1].t < step * 3.3) n++; const L = P.slice(0, n); if (L.length < 3 || (over && Math.hypot(L[L.length - 1].x - h.x, L[L.length - 1].y - h.y) < tall * 0.9)) continue; // 몸 가까이서 끝나면 휘두른 팔
      const score = [...by.values()].filter(o => L.includes(o.q)).reduce((s, o) => s + o.w, 0) - miss / tall * 2; if (score > 2.8 && (!best || score > best.score)) best = { score, P: L, v0, a };
    }
    if (!best) return false; const f = fit([{ t: h.t, x: h.x, y: h.y }, ...best.P.filter(p => p.t > h.t + step * 0.3)], g), r = { P: best.P, f, a: h.t, b: best.P[best.P.length - 1].t, score: best.score, size: 0, e: 0 };
    h.to = r; h.v = f.vel(h.t); c.chain.push(r); c.cut.push(h.t); return true;
  }
  const api = { after, grayPart,  camera, camGray, camSize, load, gray, find, arcs, contacts, hits, choose, W, H };
  if (typeof module !== 'undefined') module.exports = api; else root.SvBall = api;
})(typeof window !== 'undefined' ? window : globalThis);
