// 슬기로운 배구생활 · 움직임 정밀 분석 (ai.html 에서 사용)
// - 관절 찾기(MediaPipe Pose Landmarker)와 숫자 계산은 모두 연수생 기기에서 함 → API 비용 없음
// - AI 서버(sv-motion)에는 핵심 순간 사진 최대 6장과 계산한 숫자만 보냄
// 사용: SvMotion.open({ blob, motion, onResult(result, frames) })  /  SvMotion.replay({ blob, data })
(function () {
  const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0';
  const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
  const CFG = Object.assign({ lib: LIB + '/vision_bundle.mjs', wasm: LIB + '/wasm', model: MODEL }, window.SV_MOTION_CONFIG || {});

  /* ---------- 동작별 설정 ---------- */
  // 저장하는 관절 (MediaPipe 번호): 코, 어깨, 팔꿈치, 손목, 골반, 무릎, 발목, 발끝
  const KEEP = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32];
  const J = { nose: 0, sh: [1, 2], el: [3, 4], wr: [5, 6], hip: [7, 8], kn: [9, 10], an: [11, 12], toe: [13, 14] };
  const PAIRS = ['sh', 'el', 'wr', 'hip', 'kn', 'an', 'toe'];
  const MO = {
    spike: { label: '스파이크', hit: '공을 때리는 순간', pre: 2.3, post: 0.9, ev: ['toss', 'start', 'takeoff', 'cock', 'hit', 'land'], ball: true },
    serve: { label: '서브', hit: '공을 때리는 순간', pre: 1.8, post: 0.8, ev: ['toss', 'cock', 'hit', 'follow'], ball: true },
    block: { label: '블로킹', hit: '가장 높이 뛴 순간', pre: 1.4, post: 0.9, ev: ['ready', 'takeoff', 'hit', 'land'] },
    toss: { label: '토스', hit: '공이 손에 닿는 순간', pre: 1.2, post: 0.8, ev: ['ready', 'hit', 'follow'] },
    over: { label: '오버 리시브', hit: '공이 손에 닿는 순간', pre: 1.2, post: 0.8, ev: ['ready', 'hit', 'follow'] },
    under: { label: '언더 리시브', hit: '공이 팔에 닿는 순간', pre: 1.2, post: 0.8, ev: ['ready', 'hit', 'follow'] },
  };
  const EV = { toss: '토스', start: '출발', takeoff: '도약', cock: '팔 당김', hit: '타격', land: '착지', ready: '준비', follow: '마무리' };
  const evName = (m, k) => k !== 'hit' ? (m === 'serve' && k === 'toss' ? '공 올림' : EV[k]) : m === 'block' ? '최고점' : m === 'spike' || m === 'serve' ? '타격' : '공 닿음';
  const BONES = [[1, 2], [1, 3], [3, 5], [2, 4], [4, 6], [1, 7], [2, 8], [7, 8], [7, 9], [9, 11], [8, 10], [10, 12], [11, 13], [12, 14]];
  const METRIC = {
    peak_diff: ['타격 시점', v => Math.abs(v) < 0.035 ? '최고점' : `최고점 ${Math.abs(v).toFixed(2)}초 ${v > 0 ? '뒤' : '앞'}`],
    toss_start: ['토스 → 출발', v => v.toFixed(2) + '초'], toss_takeoff: ['토스 → 도약', v => v.toFixed(2) + '초'],
    airtime: ['체공 시간', v => v.toFixed(2) + '초'], jump_cm: ['점프 높이', v => '약 ' + Math.round(v) + 'cm'], jump_v: ['도약 속도', v => '초속 ' + v.toFixed(1) + 'm'],
    hit_elbow: ['팔꿈치 각도', v => Math.round(v) + '°'], land_knee: ['착지 무릎', v => Math.round(v) + '°'],
    ball_front: ['공 위치', v => v >= 0.1 ? '몸 앞' : v > -0.05 ? '머리 위' : '몸 뒤'],
    arm_back: ['팔 당김', v => v >= 0.05 ? '어깨 뒤까지' : '덜 당김'],
    hit_knee: ['무릎 각도', v => Math.round(v) + '°'], ext_elbow: ['끝날 때 팔꿈치', v => Math.round(v) + '°'], lean: ['몸 기울기', v => Math.abs(v) < 4 ? '거의 곧음' : `${v > 0 ? '앞으로' : '뒤로'} ${Math.abs(Math.round(v))}°`],
  };
  const TILES = {
    spike: ['peak_diff', 'toss_start', 'ball_front', 'hit_elbow', 'arm_back', 'airtime', 'jump_cm', 'jump_v', 'land_knee'],
    serve: ['hit_elbow', 'ball_front', 'arm_back', 'airtime', 'jump_cm'], block: ['airtime', 'jump_cm', 'hit_elbow', 'land_knee'],
    toss: ['hit_elbow', 'hit_knee', 'ext_elbow', 'lean'], over: ['hit_elbow', 'hit_knee', 'ext_elbow', 'lean'], under: ['hit_elbow', 'hit_knee', 'lean'],
  };

  /* ---------- 작은 도구 ---------- */
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
  const tick = () => new Promise(r => setTimeout(r, 0));
  const angle = (a, b, c) => {
    const x = Math.atan2(a[1] - b[1], a[0] - b[0]) - Math.atan2(c[1] - b[1], c[0] - b[0]);
    const d = Math.abs(x * 180 / Math.PI) % 360; return d > 180 ? 360 - d : d;
  };

  /* ---------- 관절 찾기 준비 ---------- */
  let lmP = null;
  function loadModel() {
    return lmP ??= (async () => {
      const v = await import(CFG.lib);
      const files = await v.FilesetResolver.forVisionTasks(CFG.wasm);
      const make = delegate => v.PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: CFG.model, delegate }, runningMode: 'IMAGE', numPoses: 2,
        minPoseDetectionConfidence: 0.3, minPosePresenceConfidence: 0.3,
      });
      const warm = lm => { const c = document.createElement('canvas'); c.width = c.height = 64; c.getContext('2d').fillRect(0, 0, 64, 64); lm.detect(c); return lm; };
      if (CFG.delegate !== 'CPU') { try { return warm(await make('GPU')); } catch (e) { console.warn('GPU 사용 불가, CPU로 전환', e); } }
      return warm(await make('CPU'));
    })().catch(e => { lmP = null; throw e; });
  }

  /* ---------- 영상 읽기 ---------- */
  function once(el, ev, ms) {
    return new Promise(res => { let t; const f = () => { clearTimeout(t); el.removeEventListener(ev, f); res(true); }; el.addEventListener(ev, f); if (ms) t = setTimeout(() => { el.removeEventListener(ev, f); res(false); }, ms); });
  }
  async function openVideo(blob, host) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
    v.style.cssText = 'position:absolute;width:2px;height:2px;opacity:.01;pointer-events:none;left:0;top:0';
    host.appendChild(v);
    const url = URL.createObjectURL(blob);
    v.src = url; v._url = url;
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('이 영상은 열 수 없어요. 다른 영상으로 해 보세요.')); v.load(); setTimeout(() => rej(new Error('영상을 여는 데 너무 오래 걸려요.')), 20000); });
    if (!isFinite(v.duration)) { v.currentTime = 1e7; await once(v, 'seeked', 4000); if (!isFinite(v.duration)) v._dur = v.currentTime; }
    v._dur = isFinite(v.duration) ? v.duration : v._dur || 15;
    v._fps = 30;
    if (v.requestVideoFrameCallback) { // 초당 장면 수 재기
      const ts = [];
      try {
        await seek(v, 0); let on = true;
        const cb = (_, m) => { ts.push(m.mediaTime); if (on) v.requestVideoFrameCallback(cb); };
        v.requestVideoFrameCallback(cb); await v.play();
        await new Promise(r => setTimeout(r, 700)); on = false; v.pause();
      } catch { /* 재지 못하면 30 */ }
      const d = ts.slice(1).map((t, i) => t - ts[i]).filter(x => x > 0.004).sort((a, b) => a - b);
      if (d.length > 5) v._fps = clamp(Math.round(1 / d[Math.floor(d.length * 0.3)]), 15, 60);
    }
    return v;
  }
  async function seek(v, t) {
    const seeked = once(v, 'seeked', 3000);
    const painted = v.requestVideoFrameCallback ? new Promise(r => v.requestVideoFrameCallback(r)) : null;
    v.currentTime = clamp(t, 0, Math.max(0, (v._dur || v.duration || 1) - 0.01));
    await seeked;
    if (painted) await Promise.race([painted, new Promise(r => setTimeout(r, 120))]);
  }
  // 분석할 장면을 작은 사진으로 모아 둠 (메모리를 아끼려고 JPEG)
  async function grab(v, times, onp, alive) {
    const k = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    const x = c.getContext('2d'), out = [];
    for (let i = 0; i < times.length; i++) {
      if (!alive()) return null;
      await seek(v, times[i]); x.drawImage(v, 0, 0, c.width, c.height);
      out.push(await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)));
      onp((i + 1) / times.length);
    }
    return { blobs: out, w: c.width, h: c.height };
  }
  const bmp = b => createImageBitmap(b);

  /* ---------- 사람 따라가기 ---------- */
  const work = document.createElement('canvas'); work.width = work.height = 448;
  const wx = work.getContext('2d', { willReadFrequently: true });
  function detectIn(lm, img, cx, cy, side) {
    const W = work.width; wx.fillStyle = '#777'; wx.fillRect(0, 0, W, W);
    const x0 = cx - side / 2, y0 = cy - side / 2;
    wx.drawImage(img, x0, y0, side, side, 0, 0, W, W);
    return (lm.detect(work).landmarks || []).map(p => {
      const pts = KEEP.map(i => [x0 + p[i].x * side, y0 + p[i].y * side, p[i].visibility ?? 1]);
      const hip = mid(pts[7], pts[8]), sh = mid(pts[1], pts[2]);
      const ys = pts.map(q => q[1]), h = Math.max(...ys) - Math.min(...ys);
      const len = dist(sh, hip) + (dist(pts[7], pts[9]) + dist(pts[8], pts[10])) / 2 + (dist(pts[9], pts[11]) + dist(pts[10], pts[12])) / 2;
      const col = (a, b, t) => { const px = clamp(Math.round((a[0] + (b[0] - a[0]) * t - x0) / side * W) - 3, 0, W - 7), py = clamp(Math.round((a[1] + (b[1] - a[1]) * t - y0) / side * W) - 3, 0, W - 7); const d = wx.getImageData(px, py, 7, 7).data; let r = 0, g = 0, bl = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; bl += d[i + 2]; } return [r / 49, g / 49, bl / 49]; };
      const tone = [...col(sh, hip, 0.45), ...col(mid(pts[7], pts[8]), mid(pts[9], pts[10]), 0.3)];
      return { pts, hip, sh, h, len, tone, vis: pts.slice(1, 13).reduce((s, q) => s + q[2], 0) / 12 };
    });
  }
  const toneGap = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length) / 255;
  function findAt(lm, img, tx, ty) { // 손가락으로 짚은 곳의 사람
    const m = Math.min(img.width, img.height), M = Math.max(img.width, img.height); let best = null;
    for (const s of [0.3, 0.45, 0.7, 1, M / m * 1.05]) for (const p of detectIn(lm, img, tx, ty, m * s)) {
      const c = mid(p.sh, p.hip), d = dist(c, [tx, ty]) / Math.max(p.len, 1);
      const cost = d + (1 - p.vis) * 0.6 + (p.h > m * s * 0.97 ? 0.4 : 0);
      if (d < 0.7 && p.len > m * 0.06 && (!best || cost < best.cost)) best = { ...p, cost };
    }
    return best;
  }
  // anchors: { 장면번호: 짚은 사람 }. 짚은 장면에서 앞뒤로 따라가고, 두 번 이상 짚었으면 사이에서 가장 자연스럽게 이어 붙임
  async function track(lm, shots, anchors, onp, alive) {
    const n = shots.blobs.length, ks = Object.keys(anchors).map(Number).sort((a, b) => a - b), out = new Array(n).fill(null); let done = 0;
    const total = ks.length ? ks[0] + (n - 1 - ks[ks.length - 1]) + 2 * (ks[ks.length - 1] - ks[0]) : 1;
    ks.forEach(k => out[k] = { ...anchors[k], cost: 0 });
    async function go(i0, end, step) {
      const first = anchors[i0], res = {}; let last = first, vel = [0, 0], miss = 0, len = first.len; const tone = first.tone;
      for (let i = i0 + step; i !== end; i += step) {
        if (!alive()) return null;
        const img = await bmp(shots.blobs[i]);
        const g = miss + 1, px = last.hip[0] + vel[0] * Math.min(g, 5), py = last.hip[1] + vel[1] * Math.min(g, 5); let best = null;
        const look = (side, ox = 0, wide = 0) => { for (const p of detectIn(lm, img, px + ox, py - len * 0.12, side)) {
          const d = dist(p.hip, [px, py]) / len, sc = Math.abs(Math.log(p.len / len)), tg = toneGap(p.tone, tone);
          if (d > 0.35 + 0.08 * miss + wide || sc > 0.45 || (wide && tg > 0.1)) continue;
          const cost = d * (wide ? 0.4 : 1.2) + sc * 0.7 + tg * 2.4 + (1 - p.vis) * 0.4;
          if (cost < 0.85 && (!best || cost < best.cost)) best = { ...p, cost };
        } };
        look(len * (2.6 + Math.min(miss, 5) * 0.1)); if (!best || best.cost > 0.5) look(len * 2);
        if (!best && miss >= 2) for (const ox of [-0.6, 0.6, -1.1, 1.1]) if (!best) look(len * 1.8, ox * len, 0.7); // 놓쳤으면 옆쪽까지 다시 찾기
        img.close?.();
        if (best) {
          res[i] = best;
          const nv = [(best.hip[0] - last.hip[0]) / g, (best.hip[1] - last.hip[1]) / g];
          vel = [vel[0] * 0.45 + nv[0] * 0.55, vel[1] * 0.45 + nv[1] * 0.55]; len = len * 0.88 + best.len * 0.12; last = best; miss = 0;
        } else miss++;
        onp(++done / total); await tick();
      }
      return res;
    }
    const lastK = ks[ks.length - 1], head = await go(ks[0], -1, -1), tail = head && await go(lastK, n, 1); if (!tail) return null;
    Object.assign(out, head, tail);
    for (let q = 0; q + 1 < ks.length; q++) {
      const a = ks[q], b = ks[q + 1], F = await go(a, b, 1), B = F && await go(b, a, -1); if (!B) return null;
      let bc = a, bs = 1e9;
      for (let c = a; c < b; c++) {
        let sum = 0; for (let i = a + 1; i < b; i++) sum += (i <= c ? F[i] : B[i])?.cost ?? 0.9;
        const l = c === a ? anchors[a] : F[c], r = c + 1 === b ? anchors[b] : B[c + 1];
        sum += l && r ? dist(l.hip, r.hip) / r.len * 4 : 1.5; if (sum < bs) { bs = sum; bc = c; }
      }
      for (let i = a + 1; i < b; i++) out[i] = (i <= bc ? F[i] : B[i]) || null;
    }
    return out;
  }
  // 좌우 뒤바뀜 바로잡기 → 빈 곳 채우기 → 떨림 줄이기.  q: 0 못 찾음(채운 값), 1 찾음
  function clean(raw) {
    const n = raw.length, P = raw.map(r => r ? r.pts.map(p => [...p]) : null);
    let prev = null;
    for (let i = 0; i < n; i++) {
      if (!P[i]) continue;
      if (prev) for (const g of [['sh', 'el', 'wr'], ['hip', 'kn', 'an', 'toe']]) {
        let a = 0, b = 0;
        for (const k of g) { const [l, r] = J[k]; a += dist(P[i][l], prev[l]) + dist(P[i][r], prev[r]); b += dist(P[i][l], prev[r]) + dist(P[i][r], prev[l]); }
        if (b < a * 0.6) for (const k of g) { const [l, r] = J[k];[P[i][l], P[i][r]] = [P[i][r], P[i][l]]; }
      }
      prev = P[i];
    }
    const q = P.map(p => p ? 1 : 0), idx = q.map((v, i) => v ? i : -1).filter(i => i >= 0);
    for (let i = 0; i < n; i++) if (!P[i]) {
      const a = idx.filter(k => k < i).pop(), b = idx.find(k => k > i), A = P[a ?? b], B = P[b ?? a], t = a == null || b == null ? 0 : (i - a) / (b - a);
      P[i] = A.map((p, k) => [p[0] + (B[k][0] - p[0]) * t, p[1] + (B[k][1] - p[1]) * t, 0]);
    }
    const S = P.map((p, i) => p.map((_, k) => {
      const at = d => P[clamp(i + d, 0, n - 1)][k], m = c => med([at(-1)[c], at(0)[c], at(1)[c]]);
      return [at(0)[0] * 0.5 + m(0) * 0.5, at(0)[1] * 0.5 + m(1) * 0.5, p[k][2]];
    }));
    return { pts: S, q };
  }

  /* ---------- 핵심 순간 찾기 ---------- */
  const hipOf = p => mid(p[7], p[8]), shOf = p => mid(p[1], p[2]);
  const footY = p => Math.max(p[11][1], p[12][1], p[13][1], p[14][1]);
  function body(T) { // 키(화면 크기) 추정
    const h = T.pts.map((p, i) => T.q[i] ? (dist(shOf(p), hipOf(p)) + (dist(p[7], p[9]) + dist(p[8], p[10])) / 2 + (dist(p[9], p[11]) + dist(p[10], p[12])) / 2) : NaN).filter(isFinite).sort((a, b) => a - b);
    return (h[Math.floor(h.length * 0.8)] || 1) / 0.77;
  }
  const armAt = p => p[5][1] < p[6][1] ? 0 : 1;
  function hitArm(T, hit) { // 때리는 팔: 타격 앞뒤에서 더 높이 올라간 손 (안 보인 손은 덜 믿음)
    let s = 0; for (let i = Math.max(0, hit - 2); i <= Math.min(T.pts.length - 1, hit + 1); i++) { const p = T.pts[i], w = T.q[i] * (i === hit ? 2 : 1); s += w * ((p[2][1] - p[6][1]) * p[6][2] - (p[1][1] - p[5][1]) * p[5][2]); }
    return s === 0 ? armAt(T.pts[hit]) : s > 0 ? 1 : 0;
  }
  function facing(T, hit, m) { // 화면에서 앞쪽 방향: +1 오른쪽, -1 왼쪽
    const H = body(T), a = Math.max(0, hit - Math.round(0.7 / T.dt)), dx = hipOf(T.pts[hit])[0] - hipOf(T.pts[a])[0];
    if ((m === 'spike' || m === 'serve') && Math.abs(dx) > H * 0.15) return Math.sign(dx);
    let s = 0; for (let i = a; i <= hit; i++) if (T.q[i]) { const p = T.pts[i]; s += (p[0][0] - shOf(p)[0]) + (p[13][0] - p[11][0] + p[14][0] - p[12][0]) / 2; }
    return s >= 0 ? 1 : -1;
  }
  function peakOf(T, hit) {
    const r = Math.round(0.4 / T.dt); let b = hit;
    for (let i = Math.max(0, hit - r); i <= Math.min(T.pts.length - 1, hit + r); i++) if (hipOf(T.pts[i])[1] < hipOf(T.pts[b])[1]) b = i;
    return b;
  }
  function guess(T, m, hit) {
    const n = T.pts.length, H = body(T), f = s => Math.round(s / T.dt), ev = { hit }, pk = peakOf(T, hit), dir = facing(T, hit, m);
    const jump = () => {
      let g1 = pk, g2 = pk;
      for (let i = Math.max(0, pk - f(0.6)); i <= pk; i++) if (footY(T.pts[i]) >= footY(T.pts[g1])) g1 = i;
      let a = pk; while (a > Math.max(0, pk - f(0.6)) && footY(T.pts[g1]) - footY(T.pts[a]) > H * 0.05) a--;
      for (let i = pk; i <= Math.min(n - 1, pk + f(0.6)); i++) if (footY(T.pts[i]) > footY(T.pts[g2])) g2 = i;
      let b = pk; while (b < Math.min(n - 1, pk + f(0.6)) && footY(T.pts[g2]) - footY(T.pts[b]) > H * 0.05) b++;
      if (pk - a < f(0.1)) a = Math.max(0, pk - f(0.27)); if (b - pk < f(0.1)) b = Math.min(n - 1, pk + f(0.27)); // 발이 안 보였으면 흔한 값으로 두고 확인받기
      return [a, b, Math.min(footY(T.pts[g1]), footY(T.pts[g2])) - footY(T.pts[pk])];
    };
    if (m === 'spike' || m === 'block') { const [a, b] = jump(); ev.takeoff = Math.min(a, Math.max(0, hit - 2)); ev.land = Math.max(b, Math.min(n - 1, hit + 1)); }
    if (m === 'serve') { const [a, b, up] = jump(); if (up > H * 0.12) { ev.takeoff = Math.min(a, hit); ev.land = Math.max(b, hit); } }
    if (m === 'spike' || m === 'serve') {
      const arm = hitArm(T, hit), from = ev.takeoff != null && ev.takeoff < hit ? ev.takeoff : Math.max(0, hit - f(0.6)); let c = from, bv = -1e9;
      for (let i = from; i < hit; i++) { const p = T.pts[i], v = (p[J.sh[arm]][0] - p[J.wr[arm]][0]) * dir - Math.max(0, p[J.wr[arm]][1] - p[J.hip[arm]][1]); if (v > bv) { bv = v; c = i; } }
      ev.cock = c;
    }
    if (m === 'spike') { // 출발: 가장 빠르게 달린 때에서 거슬러 올라가 거의 멈춰 있던 때
      const w = Math.max(1, f(0.12)), sp = i => i - w < 0 ? 0 : Math.abs(hipOf(T.pts[i])[0] - hipOf(T.pts[i - w])[0]) / (w * T.dt) / H; let i = Math.max(0, ev.takeoff - f(0.9));
      for (let j = i; j <= ev.takeoff; j++) if (sp(j) > sp(i)) i = j;
      const top = sp(i); while (i > w && sp(i) > Math.max(0.25, top * 0.25)) i--;
      ev.start = Math.max(0, Math.min(i <= w ? 0 : i, ev.takeoff));
    }
    if (['toss', 'over', 'under', 'block'].includes(m)) ev.ready = Math.max(0, (ev.takeoff ?? hit) - f(0.35));
    if (['toss', 'over', 'under', 'serve'].includes(m)) ev.follow = Math.min(n - 1, hit + f(0.3));
    return ev;
  }

  /* ---------- 숫자 계산 (안 보인 관절은 계산하지 않음) ---------- */
  function measure(T, m, ev, ball) {
    const M = {}, H = body(T), hit = ev.hit, dir = facing(T, hit, m), t = k => T.t[ev[k]], f = s => Math.round(s / T.dt);
    const ok = (i, js) => T.q[i] && js.every(k => T.pts[i][k][2] >= 0.5);
    const ang = (i, js) => ok(i, js) ? angle(...js.map(k => T.pts[i][k])) : null;
    const elb = (i, a) => ang(i, [J.sh[a], J.el[a], J.wr[a]]), kne = (i, a) => ang(i, [J.hip[a], J.kn[a], J.an[a]]);
    const avg = a => { a = a.filter(v => v != null); return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null; };
    const put = (k, v) => { if (v != null && isFinite(v)) M[k] = Math.round(v * 1000) / 1000; };
    const arm = hitArm(T, hit);
    if (m === 'spike' || m === 'serve') {
      put('hit_elbow', elb(hit, arm));
      if (ev.cock != null && ok(ev.cock, [J.sh[arm], J.wr[arm]])) { const p = T.pts[ev.cock]; put('arm_back', (p[J.sh[arm]][0] - p[J.wr[arm]][0]) * dir / H); }
      if (ball && T.q[hit]) put('ball_front', (ball[0] - shOf(T.pts[hit])[0]) * dir / H);
    } else put('hit_elbow', avg([elb(hit, 0), elb(hit, 1)]));
    if (ev.takeoff != null && ev.land != null) {
      const air = t('land') - t('takeoff');
      if (air > 0.15 && air < 1.1) { put('airtime', air); put('jump_v', 9.81 * air / 2); put('jump_cm', 9.81 * air * air / 8 * 100); }
      const ks = []; for (let i = ev.land; i <= Math.min(T.pts.length - 1, ev.land + f(0.25)); i++) ks.push(avg([kne(i, 0), kne(i, 1)]));
      const kk = ks.filter(v => v != null); if (kk.length > 1) put('land_knee', Math.min(...kk));
      if (m === 'spike' && M.airtime) { // 최고점: 골반이 가장 높은 때, 추적이 끊겼으면 체공의 한가운데
        const p = peakOf(T, hit), seen = [p - 1, p, p + 1].every(i => T.q[i]), half = (t('takeoff') + t('land')) / 2;
        put('peak_diff', t('hit') - (seen && Math.abs(T.t[p] - half) < 0.09 ? (T.t[p] + half) / 2 : half));
      }
    }
    if (ev.toss != null) { if (ev.start != null) put('toss_start', t('start') - t('toss')); if (ev.takeoff != null) put('toss_takeoff', t('takeoff') - t('toss')); put('toss_hit', t('hit') - t('toss')); }
    if (['toss', 'over', 'under'].includes(m)) {
      put('hit_knee', avg([kne(hit, 0), kne(hit, 1)]));
      if (m !== 'under') { const e = []; for (let i = hit; i <= Math.min(T.pts.length - 1, hit + f(0.35)); i++) e.push(avg([elb(i, 0), elb(i, 1)])); const x = e.filter(v => v != null); if (x.length) put('ext_elbow', Math.max(...x)); }
      if (ok(hit, [1, 2, 7, 8])) { const s = shOf(T.pts[hit]), h = hipOf(T.pts[hit]); put('lean', Math.atan2((s[0] - h[0]) * dir, h[1] - s[1]) * 180 / Math.PI); }
    }
    return M;
  }

  /* ---------- 그리기 ---------- */
  function viewOf(T, w, h) { // 사람을 따라가는 확대 화면 (부드럽게)
    const H = body(T), n = T.pts.length, vh = Math.min(h, H * 2.3), vw = Math.min(w, vh * 0.8), hh = vw / 0.8, r = Math.max(2, Math.round(0.25 / T.dt));
    return T.pts.map((_, i) => {
      let x = 0, y = 0, c = 0; for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) { const p = mid(shOf(T.pts[k]), hipOf(T.pts[k])); x += p[0]; y += p[1]; c++; }
      return [clamp(x / c - vw / 2, 0, Math.max(0, w - vw)), clamp(y / c - hh * 0.55, Math.min(0, h - hh), Math.max(0, h - hh)), vw, hh];
    });
  }
  function drawBones(x, p, seen, arm, k, dashed) {
    x.lineCap = 'round'; x.lineJoin = 'round';
    for (const [a, b] of BONES) {
      const hot = arm != null && ((a === J.sh[arm] && b === J.el[arm]) || (a === J.el[arm] && b === J.wr[arm])), low = !seen || p[a][2] < 0.5 || p[b][2] < 0.5;
      x.beginPath(); x.moveTo(p[a][0], p[a][1]); x.lineTo(p[b][0], p[b][1]);
      x.setLineDash(low ? [5 * k, 5 * k] : []);
      x.strokeStyle = 'rgba(6,18,42,.55)'; x.lineWidth = (hot ? 6.5 : 5) * k; if (!low) x.stroke();
      x.strokeStyle = low ? 'rgba(255,255,255,.55)' : hot ? '#F8BE34' : '#fff'; x.lineWidth = (hot ? 4 : 2.6) * k; x.stroke();
    }
    x.setLineDash([]);
    for (let i = 1; i < 13; i++) { x.beginPath(); x.arc(p[i][0], p[i][1], 3 * k, 0, 7); x.fillStyle = p[i][2] < 0.5 || !seen ? 'rgba(255,255,255,.5)' : '#fff'; x.fill(); }
  }
  function drawAngle(x, a, b, c, k, text) {
    const s = Math.atan2(a[1] - b[1], a[0] - b[0]), e = Math.atan2(c[1] - b[1], c[0] - b[0]); let d = e - s; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    x.beginPath(); x.moveTo(b[0], b[1]); x.arc(b[0], b[1], 20 * k, s, s + d, d < 0); x.closePath(); x.fillStyle = 'rgba(248,190,52,.45)'; x.fill(); x.strokeStyle = '#F8BE34'; x.lineWidth = 2 * k; x.stroke();
    const out = s + d / 2 + Math.PI; tag(x, b[0] + Math.cos(out) * 38 * k, b[1] + Math.sin(out) * 30 * k, text, k);
  }
  function tag(x, cx, cy, text, k) {
    x.font = `700 ${15 * k}px "IBM Plex Sans KR",sans-serif`; const w = x.measureText(text).width + 14 * k, h = 24 * k;
    x.fillStyle = 'rgba(6,18,42,.88)'; x.beginPath(); x.roundRect ? x.roundRect(cx - w / 2, cy - h / 2, w, h, 7 * k) : x.rect(cx - w / 2, cy - h / 2, w, h); x.fill();
    x.fillStyle = '#F8BE34'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, cx, cy + k);
  }

  /* ---------- 화면 틀 ---------- */
  const CSS = `
  .mz{position:fixed;inset:0;z-index:180;background:#07152F;color:#fff;overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:'IBM Plex Sans KR','Noto Sans KR',sans-serif}
  .mz *{box-sizing:border-box}.mz .in{max-width:560px;margin:0 auto;padding:12px 16px calc(28px + env(safe-area-inset-bottom));min-height:100%}
  .mz .bar{display:flex;align-items:center;justify-content:space-between;min-height:44px;margin-bottom:8px}.mz .bar b{font-family:'Jua',sans-serif;font-weight:400;font-size:20px}
  .mz .x{width:44px;height:44px;margin-right:-10px;border:0;background:none;color:#fff;font-size:20px}
  .mz h2{font-size:18px;font-weight:700;line-height:1.4;margin:0 0 4px}.mz p{margin:0;font-size:14px;line-height:1.55;color:#C9D3E8}
  .mz .stage{position:relative;margin:12px 0;border-radius:14px;overflow:hidden;background:#000;display:flex;justify-content:center}.mz .stage canvas{display:block;max-width:100%;max-height:56vh;touch-action:manipulation}
  .mz .ctl{display:flex;align-items:center;gap:8px}.mz .ctl input{flex:1;min-width:0;accent-color:#F8BE34;height:44px}
  .mz .sq{min-width:44px;height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#fff;font-size:14px;font-weight:700;padding:0 10px;white-space:nowrap}
  .mz .go{width:100%;min-height:52px;border:0;border-radius:14px;background:#F8BE34;color:#0B2A5E;font-size:16px;font-weight:700;margin-top:14px}.mz .go:disabled{background:#33456B;color:#8FA0C2}
  .mz .gh{width:100%;min-height:48px;border-radius:14px;border:1px solid rgba(255,255,255,.3);background:none;color:#fff;font-size:15px;font-weight:700;margin-top:10px;display:flex;align-items:center;justify-content:center;text-decoration:none}
  .mz .chips{display:flex;gap:8px;overflow-x:auto;margin:10px -16px 0;padding:0 16px 4px}.mz .chip2{flex:none;min-height:44px;border-radius:12px;border:1.5px solid rgba(255,255,255,.22);background:none;color:#C9D3E8;padding:0 13px;font-size:14px;font-weight:700}
  .mz .chip2.on{background:#fff;color:#0B2A5E;border-color:#fff}.mz .chip2.need{border-color:#F8BE34;color:#F8BE34}.mz .chip2.need.on{color:#0B2A5E;background:#F8BE34}
  .mz .prog{height:8px;border-radius:8px;background:rgba(255,255,255,.15);overflow:hidden;margin:18px 0 10px}.mz .prog i{display:block;height:100%;width:0;background:#F8BE34;transition:width .2s}
  .mz .one{background:#fff;color:#0B2A5E;border-radius:18px;padding:18px;margin-bottom:12px}.mz .one p{color:#0B2A5E;font-size:15px}.mz .one h2{font-family:'Jua',sans-serif;font-weight:400;font-size:23px;margin:10px 0 6px;word-break:keep-all}
  .mz .lv{display:inline-block;border-radius:20px;padding:4px 12px;font-size:13px;font-weight:700}.mz .lv.good{background:#D7F2E3;color:#0F6146}.mz .lv.more{background:#FFF1CC;color:#7A4B00}.mz .lv.practice{background:#EFEBFC;color:#4A35B0}
  .mz .sub{margin-top:12px;padding-top:12px;border-top:1px solid #E3E8F1}.mz .sub b{display:block;font-size:13px;color:#5B6478;margin-bottom:2px}
  .mz .cap{min-height:52px;padding:10px 2px 0}.mz .cap b{color:#F8BE34;font-size:15px}.mz .cap p{color:#fff}
  .mz .nums{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:8px 0}.mz .num{border:1px solid rgba(255,255,255,.16);border-radius:14px;padding:11px 13px}.mz .num span{display:block;font-size:13px;color:#C9D3E8}.mz .num b{font-size:18px;font-weight:700;word-break:keep-all}.mz .num small{display:block;font-size:12.5px;color:#9FB0D0;margin-top:1px}
  .mz details{border-top:1px solid rgba(255,255,255,.16);margin-top:12px}.mz summary{min-height:48px;display:flex;align-items:center;font-weight:700;font-size:15px;cursor:pointer}.mz details li{font-size:14.5px;line-height:1.6;margin:0 0 6px 18px;list-style:disc}.mz details h3{font-size:13px;color:#F8BE34;margin:8px 0 4px}
  .mz .note{font-size:13px;color:#9FB0D0;margin-top:12px}.mz .cmp{border-radius:14px;background:rgba(248,190,52,.13);padding:12px 14px;margin:8px 0;font-size:14.5px;line-height:1.55;color:#fff}
  .mz .graph{width:100%;display:block;margin-top:6px}.mz button:focus-visible,.mz a:focus-visible,.mz input:focus-visible{outline:3px solid #F8BE34;outline-offset:2px}`;
  let root = null, live = 0;
  function shell(title) {
    if (!document.getElementById('mzCss')) { const s = document.createElement('style'); s.id = 'mzCss'; s.textContent = CSS; document.head.appendChild(s); }
    close();
    root = document.createElement('div'); root.className = 'mz'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', title);
    root.innerHTML = `<div class="in"><div class="bar"><b>${esc(title)}</b><button class="x" type="button" aria-label="닫기"><i class="fa-solid fa-xmark"></i></button></div><div class="bd"></div></div>`;
    document.body.appendChild(root); document.body.style.overflow = 'hidden';
    root.querySelector('.x').onclick = () => { if (!root._busy || confirm('지금 닫으면 처음부터 다시 해야 해요. 닫을까요?')) close(); };
    return root.querySelector('.bd');
  }
  function close() {
    live++; if (!root) return;
    root.querySelectorAll('video').forEach(v => { if (v._url) URL.revokeObjectURL(v._url); v.removeAttribute('src'); });
    root.remove(); root = null; document.body.style.overflow = '';
  }
  function errorView(bd, msg, retry) {
    root._busy = false;
    bd.innerHTML = `<h2>분석하지 못했어요</h2><p>${esc(msg)}</p>${retry ? '<button class="go" type="button">다시 해 보기</button>' : ''}<button class="gh" type="button">닫기</button>`;
    if (retry) bd.querySelector('.go').onclick = retry; bd.querySelector('.gh').onclick = close;
  }
  const progress = (bd, title, text) => { bd.innerHTML = `<h2>${title}</h2><p>${text}</p><div class="prog"><i></i></div><p class="pc" aria-live="polite"></p>`; return v => { const i = bd.querySelector('.prog i'); if (i) { i.style.width = Math.round(v * 100) + '%'; bd.querySelector('.pc').textContent = Math.round(v * 100) + '%'; } }; };

  /* ---------- 1단계: 순간과 사람 고르기 ---------- */
  async function open(o) {
    const mo = MO[o.motion]; if (!mo) return;
    const bd = shell('움직임 정밀 분석'), my = live, alive = () => my === live;
    bd.innerHTML = '<h2>영상을 여는 중이에요</h2><p>처음 한 번은 분석 도구(약 25MB)를 받느라 조금 걸려요. 와이파이를 권해요.</p>';
    let lm, v; const mP = loadModel(); mP.catch(() => {});
    try { v = await openVideo(o.blob, root); } catch (e) { return alive() && errorView(bd, e.message); }
    if (!alive()) return;
    bd.innerHTML = `<h2>${mo.hit}으로 옮겨 주세요</h2><p>막대로 대강 맞춘 뒤 화살표로 한 장면씩 맞추면 돼요.</p>
      <div class="stage"><canvas></canvas></div>
      <div class="ctl"><button class="sq" data-d="-1" type="button" aria-label="한 장면 앞으로">◀</button><input type="range" min="0" max="1000" value="500" aria-label="영상 위치"><button class="sq" data-d="1" type="button" aria-label="한 장면 뒤로">▶</button></div>
      <button class="go" type="button">이 순간이에요</button><p class="note">옆에서, 온몸이 나오게, 다른 사람과 겹치지 않게 찍은 영상이 가장 정확해요. 공과 토스하는 사람까지 나오면 타이밍도 볼 수 있어요.</p>`;
    const cv = bd.querySelector('canvas'), x = cv.getContext('2d'), sl = bd.querySelector('input'), go = bd.querySelector('.go');
    const k = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight)); cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
    let cur = v._dur / 2, busy = false, want = null;
    const show = async t => {
      want = clamp(t, 0, v._dur - 0.02); if (busy) return; busy = true;
      while (want != null) { const w = want; want = null; await seek(v, w); cur = w; if (!alive()) return; x.drawImage(v, 0, 0, cv.width, cv.height); }
      busy = false; sl.value = cur / v._dur * 1000;
    };
    sl.oninput = () => show(sl.value / 1000 * v._dur);
    bd.querySelectorAll('[data-d]').forEach(b => b.onclick = () => show((want ?? cur) + b.dataset.d / v._fps));
    const guard = p => p.catch(e => { console.error(e); if (alive()) errorView(bd, '분석 중 문제가 생겼어요. 인터넷 연결을 확인하고 다시 해 보세요.', () => open(o)); });
    go.onclick = () => guard((async () => {
      const tHit = want ?? cur, dt = 1 / v._fps, times = [], before = Math.floor(Math.min(mo.pre, tHit) / dt), after = Math.max(0, Math.floor(Math.min(mo.post, v._dur - 0.03 - tHit) / dt));
      for (let i = -before; i <= after; i++) times.push(tHit + i * dt);
      const shots = await grab(v, times, progress(bd, '장면을 준비하고 있어요', '잠깐이면 돼요.'), alive); if (!shots) return;
      lm = await progressLoad(bd, mP); if (!alive()) return;
      await person(o, mo, bd, lm, shots, { t: times, dt, hit: before }, {}, alive);
    })());
    show(cur);
  }
  async function progressLoad(bd, p) { bd.innerHTML = '<h2>분석 도구를 준비하고 있어요</h2><p>처음 한 번만 받으면 다음부터는 빨라요. 와이파이를 권해요.</p><div class="spinner" style="margin:28px auto"></div>'; return p.catch(() => loadModel()); }

  /* 사람 고르기 (다시 짚기에도 씀) */
  function person(o, mo, bd, lm, shots, base, anchors, alive, back) {
    const again = Object.keys(anchors).length > 0, n = shots.blobs.length;
    bd.innerHTML = `<h2>${again ? '잘못 따라간 장면에서 본인을 다시 눌러 주세요' : '분석할 사람의 몸통을 톡 눌러 주세요'}</h2><p>${again ? '짚은 곳을 기준으로 앞뒤를 다시 이어요. 여러 장면을 짚어도 돼요.' : '다른 사람과 겹치지 않고 혼자 잘 보이는 장면으로 옮겨서 눌러 주세요.'}</p>
      <div class="stage"><canvas></canvas></div>
      <div class="ctl"><button class="sq" data-d="-1" type="button" aria-label="한 장면 앞으로">◀</button><input type="range" min="0" max="${n - 1}" aria-label="장면"><button class="sq" data-d="1" type="button" aria-label="한 장면 뒤로">▶</button></div>
      <p class="st" aria-live="polite" style="min-height:22px;margin-top:6px"></p><button class="go" type="button" disabled>${again ? '다시 따라가기' : '이 사람으로 분석하기'}</button>${back ? '<button class="gh" type="button">그냥 돌아가기</button>' : ''}`;
    const cv = bd.querySelector('canvas'), x = cv.getContext('2d'), sl = bd.querySelector('input'), st = bd.querySelector('.st'), go = bd.querySelector('.go');
    cv.width = shots.w; cv.height = shots.h; const A = again ? { ...anchors } : {}; let cur = again ? base.hit : 0, tok = 0, fresh = 0;
    const draw = async () => {
      const my = ++tok, img = await bmp(shots.blobs[cur]); if (my !== tok || !alive()) return;
      x.drawImage(img, 0, 0); if (A[cur]) drawBones(x, A[cur].pts, true, null, cv.width / (cv.getBoundingClientRect().width || cv.width)); else if (again) drawBones(x, base.T.pts[cur], false, null, cv.width / (cv.getBoundingClientRect().width || cv.width)); sl.value = cur;
    };
    const to = i => { cur = clamp(i, 0, n - 1); draw(); };
    sl.oninput = () => to(+sl.value); bd.querySelectorAll('[data-d]').forEach(b => b.onclick = () => to(cur + +b.dataset.d));
    if (back) bd.querySelector('.gh').onclick = back;
    cv.onclick = async e => {
      const r = cv.getBoundingClientRect(), at = cur, img = await bmp(shots.blobs[at]); st.textContent = '사람을 찾는 중이에요…'; await tick();
      const p = findAt(lm, img, (e.clientX - r.left) / r.width * shots.w, (e.clientY - r.top) / r.height * shots.h);
      if (p) { if (!again) for (const q in A) delete A[q]; A[at] = p; fresh++; go.disabled = false; st.textContent = '뼈대선이 본인과 맞으면 아래 버튼을 눌러 주세요.'; }
      else st.textContent = '여기서는 찾지 못했어요. 몸이 더 잘 보이는 장면으로 옮겨 다시 눌러 주세요.';
      draw();
    };
    draw();
    return new Promise((res, rej) => { go.onclick = () => run(o, mo, bd, lm, shots, base, A, alive).then(res, rej); });
  }

  async function run(o, mo, bd, lm, shots, base, anchors, alive) {
    root._busy = true;
    const raw = await track(lm, shots, anchors, progress(bd, '움직임을 따라가고 있어요', '이 화면을 켜 두세요. 휴대폰에 따라 1분 안팎 걸릴 수 있어요.'), alive); if (!raw) return;
    const T = { t: base.t, dt: base.dt, ...clean(raw) }, seen = T.q.reduce((s, q) => s + q, 0) / T.q.length;
    root._busy = false; base.T = T;
    if (seen < 0.35) return errorView(bd, '사람이 가려지거나 너무 작아서 움직임을 따라가지 못했어요. 옆에서, 온몸이 나오게, 다른 사람과 겹치지 않게 찍은 영상으로 해 보세요.', () => open(o));
    const fix = () => { const keep = [...bd.childNodes]; person(o, mo, bd, lm, shots, base, anchors, alive, () => bd.replaceChildren(...keep)).catch(e => { console.error(e); errorView(bd, '분석 중 문제가 생겼어요.', () => open(o)); }); };
    review(o, mo, bd, shots, T, guess(T, o.motion, base.hit), seen, alive, fix);
  }

  /* ---------- 2단계: 핵심 순간 확인 ---------- */
  function review(o, mo, bd, shots, T, ev, seen, alive, fix) {
    let ball = null, tossTag = '', sel = mo.ball ? 'toss' : 'hit', cur = 0, tok = 0;
    const list = [...mo.ev]; if (mo.ball) list.splice(list.indexOf('hit') + 1, 0, 'ball');
    const nm = k => k === 'ball' ? '공 위치' : evName(o.motion, k);
    bd.innerHTML = `<h2 class="ask"></h2><p class="why"></p><div class="chips" role="group" aria-label="핵심 순간"></div>
      <div class="stage"><canvas></canvas></div>
      <div class="ctl"><button class="sq" data-d="-1" type="button" aria-label="한 장면 앞으로">◀</button><input type="range" min="0" max="${T.pts.length - 1}" aria-label="장면"><button class="sq" data-d="1" type="button" aria-label="한 장면 뒤로">▶</button></div>
      <button class="gh skip" type="button"></button><button class="gh fix" type="button">뼈대선이 다른 사람을 따라갔어요</button>
      ${o.motion === 'spike' ? `<p style="margin-top:16px">토스 높이 <span style="color:#9FB0D0">(선택, 낮은 토스와 높은 토스를 비교할 때)</span></p><div class="chips tt" style="margin-top:6px"><button class="chip2" type="button" data-t="low">낮은 토스</button><button class="chip2" type="button" data-t="high">높은 토스</button></div>` : ''}
      <button class="go" type="button">AI 피드백 받기</button>
      ${seen < 0.8 ? '<p class="note">가려진 장면이 있어 일부는 점선(추정)으로 보여요. 추정한 곳의 각도는 피드백에 쓰지 않아요.</p>' : ''}`;
    const cv = bd.querySelector('.stage canvas'), x = cv.getContext('2d'), sl = bd.querySelector('input'), chips = bd.querySelector('.chips'), skip = bd.querySelector('.skip');
    cv.width = shots.w; cv.height = shots.h;
    const draw = async () => {
      const my = ++tok, img = await bmp(shots.blobs[cur]); if (my !== tok || !alive()) return;
      x.drawImage(img, 0, 0, cv.width, cv.height); const k = cv.width / (cv.getBoundingClientRect().width || cv.width);
      if (sel !== 'ball' && sel !== 'toss') drawBones(x, T.pts[cur], T.q[cur], null, k);
      if (sel === 'ball' && ball) { x.beginPath(); x.arc(ball[0], ball[1], 15 * k, 0, 7); x.strokeStyle = '#F8BE34'; x.lineWidth = 3.5 * k; x.stroke(); }
    };
    const paint = () => {
      chips.innerHTML = list.map(k => { const set = k === 'ball' ? !!ball : ev[k] != null; return `<button class="chip2${k === sel ? ' on' : ''}${set ? '' : ' need'}" type="button" data-k="${k}">${nm(k)}${set ? ' ✓' : ''}</button>`; }).join('');
      chips.querySelectorAll('button').forEach(b => b.onclick = () => pickEv(b.dataset.k));
      const ask = bd.querySelector('.ask'), why = bd.querySelector('.why');
      if (sel === 'toss') { ask.textContent = o.motion === 'serve' ? '공이 손을 떠난 순간으로 옮겨 주세요' : '토스가 세터 손을 떠난 순간으로 옮겨 주세요'; why.textContent = o.motion === 'serve' ? '화살표로 한 장면씩 옮길 수 있어요.' : '출발이 빨랐는지 늦었는지 볼 때 써요.'; }
      else if (sel === 'ball') { ask.textContent = '타격 순간의 공을 톡 눌러 주세요'; why.textContent = '공을 몸 앞에 두고 때렸는지 볼 때 써요.'; }
      else { ask.textContent = `${nm(sel)} 순간이 맞는지 봐 주세요`; why.textContent = '어긋났으면 화살표로 옮겨 주세요. 맞으면 그대로 두면 돼요.'; }
      skip.textContent = sel === 'toss' ? (ev.toss != null ? '이 순간 지우기' : '이 장면이 맞아요') : sel === 'ball' ? '공이 안 보여요' : '다음 순간 보기';
      sl.disabled = sel === 'ball'; bd.querySelectorAll('[data-d]').forEach(b => b.disabled = sel === 'ball');
    };
    const pickEv = k => { sel = k; cur = k === 'ball' ? ev.hit : ev[k] ?? (k === 'toss' ? clamp(Math.round((ev.start ?? ev.cock ?? 0) - 0.2 / T.dt), 0, T.pts.length - 1) : 0); sl.value = cur; paint(); draw(); };
    const next = () => pickEv(list[(list.indexOf(sel) + 1) % list.length]);
    const move = i => { cur = clamp(i, 0, T.pts.length - 1); sl.value = cur; if (sel !== 'ball') { if (sel === 'hit' && cur !== ev.hit) ball = null; ev[sel] = cur; } paint(); draw(); };
    sl.oninput = () => move(+sl.value); bd.querySelectorAll('[data-d]').forEach(b => b.onclick = () => move(cur + +b.dataset.d));
    skip.onclick = () => { if (sel === 'toss') { if (ev.toss != null) { delete ev.toss; paint(); return; } ev.toss = cur; } if (sel === 'ball') ball = null; next(); };
    cv.onclick = e => { if (sel !== 'ball') return; const r = cv.getBoundingClientRect(); ball = [(e.clientX - r.left) / r.width * cv.width, (e.clientY - r.top) / r.height * cv.height]; paint(); draw(); };
    bd.querySelectorAll('.tt button').forEach(b => b.onclick = () => { tossTag = tossTag === b.dataset.t ? '' : b.dataset.t; bd.querySelectorAll('.tt button').forEach(q => q.classList.toggle('on', q.dataset.t === tossTag)); });
    bd.querySelector('.go').onclick = async () => {
      const ord = mo.ev.filter(k => ev[k] != null); // 순서가 뒤집힌 순간 막기
      for (let i = 1; i < ord.length; i++) if (ev[ord[i]] < ev[ord[i - 1]] && ord[i - 1] !== 'toss' ) { pickEv(ord[i]); bd.querySelector('.ask').textContent = `${nm(ord[i])}이(가) ${nm(ord[i - 1])}보다 앞에 있어요. 다시 맞춰 주세요`; root.scrollTop = 0; return; }
      ask(o, mo, bd, shots, T, ev, ball, tossTag, seen, alive);
    };
    bd.querySelector('.fix').onclick = fix;
    pickEv(sel);
  }

  /* ---------- 3단계: AI 피드백 ---------- */
  async function keyShots(shots, T, m, ev) {
    const H = body(T), out = [], side = Math.min(Math.max(shots.w, shots.h), H * 2.6);
    for (const k of MO[m].ev.filter(k => ev[k] != null).sort((a, b) => ev[a] - ev[b]).slice(0, 6)) {
      const img = await bmp(shots.blobs[ev[k]]), c = document.createElement('canvas'), w = Math.min(side, shots.w), h = Math.min(side, shots.h), p = mid(shOf(T.pts[ev[k]]), hipOf(T.pts[ev[k]])), z = Math.min(1.5, 640 / Math.max(w, h));
      c.width = Math.round(w * z); c.height = Math.round(h * z);
      c.getContext('2d').drawImage(img, clamp(p[0] - w / 2, 0, shots.w - w), clamp(p[1] - h * 0.55, 0, shots.h - h), w, h, 0, 0, c.width, c.height); img.close?.();
      out.push({ key: k, label: evName(m, k), time: Math.round(T.t[ev[k]] * 100) / 100, image: c.toDataURL('image/jpeg', 0.72) });
    }
    return out;
  }
  async function ask(o, mo, bd, shots, T, ev, ball, tossTag, seen, alive) {
    const html = [...bd.childNodes]; root._busy = true; // 실패하면 순간 확인 화면으로 그대로 돌아감
    const box = document.createElement('div'); bd.replaceChildren(box);
    box.innerHTML = '<h2>AI 코치가 살펴보고 있어요</h2><p>핵심 순간 사진과 숫자를 보고 있어요. 10~20초쯤 걸려요.</p><div class="spinner" style="margin:28px auto"></div>';
    const metrics = measure(T, o.motion, ev, ball), frames = await keyShots(shots, T, o.motion, ev);
    const track = { v: 1, w: shots.w, h: shots.h, dt: T.dt, t: T.t.map(t => +t.toFixed(4)), q: T.q, p: T.pts.map(p => p.flatMap(j => [Math.round(j[0]), Math.round(j[1]), Math.round(j[2] * 100)])), ev, ball: ball && ball.map(Math.round) };
    const r = await motionApi('analyze', { motion: o.motion, metrics, toss_tag: tossTag, frames, track });
    if (!alive()) return; root._busy = false;
    if (!r.ok) {
      box.innerHTML = `<h2>피드백을 받지 못했어요</h2><p>${esc(r.message || '잠시 후 다시 해 보세요.')}</p><button class="go" type="button">순간 확인으로 돌아가기</button>`;
      box.querySelector('.go').onclick = () => bd.replaceChildren(...html); return;
    }
    const data = { motion: o.motion, metrics, track, feedback: r.feedback, prev: r.prev, compare: r.compare, left: r.left };
    result(bd, data, shots, true); root.scrollTop = 0;
    try { o.onResult && o.onResult(r, frames.map(f => ({ time: f.time, image: f.image }))); } catch (e) { console.error(e); }
  }

  /* ---------- 결과 화면 ---------- */
  const LV = { good: '좋아요', more: '조금 더', practice: '연습 필요' };
  function unpack(k) { return { t: k.t, dt: k.dt, q: k.q, pts: k.p.map(a => { const o = []; for (let i = 0; i < a.length; i += 3) o.push([a[i], a[i + 1], a[i + 2] / 100]); return o; }) }; }
  function result(bd, d, shots, fresh) {
    const f = d.feedback, T = unpack(d.track), ev = d.track.ev, m = d.motion, keys = MO[m].ev.filter(k => ev[k] != null).sort((a, b) => ev[a] - ev[b]);
    const caps = Object.fromEntries((f.moments || []).map(q => [q.key, q.caption])), shown = TILES[m].filter(k => d.metrics[k] != null);
    const tile = k => { const [n, fmt] = METRIC[k], pv = d.prev?.metrics?.[k]; return `<div class="num"><span>${n}</span><b>${fmt(d.metrics[k])}</b>${pv != null ? `<small>지난번 ${fmt(pv)}</small>` : ''}</div>`; };
    bd.innerHTML = `<div class="one"><span class="lv ${esc(f.level)}">${LV[f.level] || ''}</span><h2>${esc(f.focus?.title)}</h2><p>${esc(f.focus?.what)}</p>
        <div class="sub"><b>이렇게 해 보세요</b><p>${esc(f.focus?.how)}</p></div><div class="sub"><b>잘한 점</b><p>${esc((f.good_points || [])[0])}</p></div></div>
      <div class="stage"><canvas></canvas></div>
      <div class="ctl"><button class="sq pl" type="button" aria-label="재생"><i class="fa-solid fa-play"></i></button><input type="range" min="0" max="${T.pts.length - 1}" value="0" aria-label="장면"><button class="sq sp" type="button" aria-label="재생 속도">0.25배</button><button class="sq zm" type="button">전체</button></div>
      <div class="chips ec">${keys.map(k => `<button class="chip2" type="button" data-k="${k}">${evName(m, k)}</button>`).join('')}</div><div class="cap" aria-live="polite"></div>
      ${m === 'spike' || m === 'block' ? '<p style="margin-top:6px;font-size:13px">골반 높이 변화</p><canvas class="graph" height="180"></canvas>' : ''}
      ${d.compare ? `<div class="cmp">${esc(d.compare)}</div>` : ''}
      <div class="nums">${shown.slice(0, 4).map(tile).join('')}</div>
      <details><summary>더 보기</summary>${shown.length > 4 ? `<div class="nums">${shown.slice(4).map(tile).join('')}</div>` : ''}
        ${(f.good_points || [])[1] ? `<h3>잘한 점 하나 더</h3><ul><li>${esc(f.good_points[1])}</li></ul>` : ''}${(f.improve_points || []).length > 1 ? `<h3>그다음에 볼 점</h3><ul>${f.improve_points.slice(1).map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
        ${(f.practice_tips || []).length > 1 ? `<h3>연습 방법</h3><ul>${f.practice_tips.slice(1).map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}${f.comment ? `<h3>AI 코치 한마디</h3><p>${esc(f.comment)}</p>` : ''}</details>
      <p class="note">카메라 한 대로 잰 추정치예요. 촬영 각도에 따라 달라질 수 있어요.${d.left != null ? ` 오늘 ${d.left}번 더 분석할 수 있어요.` : ''}</p>
      ${fresh ? '<a class="go" style="display:flex;align-items:center;justify-content:center;text-decoration:none" href="index.html#diary">배구일기 쓰러 가기</a>' : ''}<button class="gh" type="button">닫기</button>`;
    bd.querySelector('button.gh').onclick = close;
    const go = bd.querySelector('a.go'); if (go) go.onclick = e => { if (window.SvMotion.saving) { e.preventDefault(); (window.showToast || alert)('기록을 저장하는 중이에요. 잠시만요.'); } };
    player(bd, d, T, shots, ev, keys, caps);
  }
  function player(bd, d, T, shots, ev, keys, caps) {
    const my = live, m = d.motion, cv = bd.querySelector('.stage canvas'), x = cv.getContext('2d'), sl = bd.querySelector('.ctl input'), pl = bd.querySelector('.pl'), sp = bd.querySelector('.sp'), zm = bd.querySelector('.zm'), cap = bd.querySelector('.cap'), gr = bd.querySelector('.graph');
    const H = body(T), arm = m === 'spike' || m === 'serve' ? hitArm(T, ev.hit) : null, views = viewOf(T, shots.w, shots.h), n = T.pts.length;
    let zoom = H * 2.3 < shots.h * 0.9, cur = 0, playing = false, tok = 0; const speeds = [0.25, 0.5, 1]; let si = 0;
    const size = () => { const [, , w, h] = zoom ? views[0] : [0, 0, shots.w, shots.h], z = Math.min(2.5, 900 / Math.max(w, h)); cv.width = Math.round(w * z); cv.height = Math.round(h * z); zm.textContent = zoom ? '전체' : '확대'; };
    const at = i => keys.find(k => ev[k] === i);
    const seenJ = (i, js) => T.q[i] && js.every(k => T.pts[i][k][2] >= 0.5);
    async function draw(i) {
      const t = ++tok, img = await bmp(shots.blobs[i]); if (t !== tok || my !== live) return;
      const [vx, vy, vw, vh] = zoom ? views[i] : [0, 0, shots.w, shots.h], z = cv.width / vw, k = vw / 400, p = T.pts[i], e = at(i);
      x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#000'; x.fillRect(0, 0, cv.width, cv.height); x.setTransform(z, 0, 0, z, -vx * z, -vy * z); x.drawImage(img, 0, 0, shots.w, shots.h); img.close?.();
      if (arm != null) { x.beginPath(); let on = false; for (let j = Math.max(0, i - Math.round(0.45 / T.dt)); j <= i; j++) { if (!T.q[j]) { on = false; continue; } const q = T.pts[j][J.wr[arm]]; on ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]); on = true; } x.strokeStyle = 'rgba(248,190,52,.7)'; x.lineWidth = 2.5 * k; x.stroke(); }
      drawBones(x, p, T.q[i], arm, k);
      const an = (js) => { if (seenJ(i, js)) drawAngle(x, ...js.map(q => p[q]), k, Math.round(angle(...js.map(q => p[q]))) + '°'); };
      if (e === 'hit' && d.track.ball) { const b = d.track.ball; x.beginPath(); x.arc(b[0], b[1], 14 * k, 0, 7); x.strokeStyle = '#F8BE34'; x.lineWidth = 3 * k; x.stroke(); }
      if (e === 'hit') { const a = arm ?? (p[5][2] + p[3][2] >= p[6][2] + p[4][2] ? 0 : 1); an([J.sh[a], J.el[a], J.wr[a]]); if (arm == null && m !== 'block') an([J.hip[a], J.kn[a], J.an[a]]); }
      if (e === 'land' || e === 'ready') { const a = p[9][2] + p[11][2] >= p[10][2] + p[12][2] ? 0 : 1; an([J.hip[a], J.kn[a], J.an[a]]); }
      if (e === 'cock' && arm != null) an([J.sh[arm], J.el[arm], J.wr[arm]]);
      sl.value = i; bd.querySelectorAll('.ec button').forEach(b => b.classList.toggle('on', b.dataset.k === e));
      if (e) cap.innerHTML = `<b>${evName(m, e)}</b><p>${esc(caps[e] || '')}</p>`; else if (!playing) cap.innerHTML = '';
      graph(i);
    }
    const hy = T.pts.map(p => hipOf(p)[1]), ref = hy[ev.takeoff ?? 0];
    function graph(i) {
      if (!gr) return; const W = gr.width = Math.max(300, gr.clientWidth * 2), Hh = gr.height = 180, g = gr.getContext('2d'), v = hy.map(y => (ref - y) / H), lo = Math.min(...v, -0.1), hi = Math.max(...v, 0.2), X = j => 8 + j / (n - 1) * (W - 16), Y = q => 122 - (q - lo) / (hi - lo) * 110;
      g.clearRect(0, 0, W, Hh); g.lineWidth = 4; g.lineJoin = 'round';
      for (const [to, c] of [[n - 1, 'rgba(255,255,255,.28)'], [i, '#5EE0B5']]) { g.beginPath(); for (let j = 0; j <= to; j++) j ? g.lineTo(X(j), Y(v[j])) : g.moveTo(X(j), Y(v[j])); g.strokeStyle = c; g.stroke(); }
      g.font = '600 24px "IBM Plex Sans KR",sans-serif'; g.textAlign = 'center'; let lastX = -99;
      for (const k of keys.filter(k => ['takeoff', 'hit', 'land'].includes(k))) { const px = X(ev[k]); g.fillStyle = k === 'hit' ? '#F8BE34' : '#fff'; g.beginPath(); g.arc(px, Y(v[ev[k]]), 7, 0, 7); g.fill(); const tx = clamp(Math.max(px, lastX + 58), 28, W - 28); g.fillText(evName(m, k), tx, 164); lastX = tx; }
      g.fillStyle = '#5EE0B5'; g.beginPath(); g.arc(X(i), Y(v[i]), 9, 0, 7); g.fill();
    }
    const icon = () => { pl.innerHTML = `<i class="fa-solid fa-${playing ? 'pause' : 'play'}"></i>`; pl.setAttribute('aria-label', playing ? '멈춤' : '재생'); };
    async function play() {
      if (playing) { playing = false; icon(); return; }
      playing = true; icon(); if (cur >= n - 1) cur = 0; const run = play.run = {};
      while (playing && my === live && play.run === run) {
        const t0 = performance.now(); await draw(cur);
        const wait = at(cur) ? 1900 : T.dt / speeds[si] * 1000; await new Promise(r => setTimeout(r, Math.max(0, wait - (performance.now() - t0))));
        if (!playing || play.run !== run) return; if (cur >= n - 1) { playing = false; icon(); return; }
        cur = Math.min(n - 1, cur + Math.max(1, Math.round(speeds[si] * 0.034 / T.dt)));
        const skipped = keys.map(k => ev[k]).filter(q => q > +sl.value && q < cur); if (skipped.length) cur = Math.min(...skipped);
      }
    }
    pl.onclick = play; sp.onclick = () => { si = (si + 1) % 3; sp.textContent = speeds[si] + '배'; }; zm.onclick = () => { zoom = !zoom; size(); draw(cur); };
    sl.oninput = () => { playing = false; icon(); cur = +sl.value; draw(cur); };
    bd.querySelectorAll('.ec button').forEach(b => b.onclick = () => { playing = false; icon(); cur = ev[b.dataset.k]; draw(cur); });
    size(); cur = ev.hit; draw(cur);
  }

  /* ---------- 성장 기록에서 다시 보기 ---------- */
  async function replay(recordId, getBlob) {
    const bd = shell('움직임 다시 보기'), my = live, alive = () => my === live;
    const p = progress(bd, '기록을 불러오는 중이에요', '영상 크기에 따라 조금 걸릴 수 있어요.');
    try {
      const r = await motionApi('get', { record_id: recordId }); if (!alive()) return; if (!r.ok) return errorView(bd, r.message);
      const v = await openVideo(await getBlob(), root); if (!alive()) return;
      const shots = await grab(v, r.data.track.t, p, alive); if (!shots) return;
      // 저장할 때와 크기가 다르면 뼈대 좌표 기준으로 맞춤
      shots.w = r.data.track.w; shots.h = r.data.track.h; result(bd, r.data, shots, false);
    } catch (e) { console.error(e); if (alive()) errorView(bd, '영상을 불러오지 못했어요. 잠시 후 다시 해 보세요.'); }
  }
  async function motionApi(action, body) {
    const c = window.SV_CONFIG || {}, url = CFG.api || (c.API_URL || '').replace(/sv-api$/, 'sv-motion');
    try {
      const r = await fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('sv_token') || '') }, body: JSON.stringify({ action, ...body }) });
      return await r.json();
    } catch { return { ok: false, message: '인터넷 연결을 확인해 주세요.' }; }
  }
  window.SvMotion = { open, replay, close, api: motionApi, load: loadModel, saving: false, _t: { guess, measure, unpack, body, facing } };
})();
