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
    spike: { label: '스파이크', hit: '공을 때리는 순간', pre: 2.3, post: 0.9, ev: ['toss', 'start', 'takeoff', 'cock', 'hit', 'land'], tap: ['ball', 'net'] },
    serve: { label: '서브', hit: '공을 때리는 순간', pre: 1.8, post: 0.8, ev: ['toss', 'cock', 'hit', 'follow'], tap: ['ball'] },
    block: { label: '블로킹', hit: '가장 높이 뛴 순간', pre: 1.4, post: 0.9, ev: ['ready', 'takeoff', 'hit', 'land'], tap: ['tip', 'net'] },
    toss: { label: '토스', hit: '공이 손에 닿는 순간', pre: 1.2, post: 0.8, ev: ['ready', 'hit', 'follow'] },
    over: { label: '오버 리시브', hit: '공이 손에 닿는 순간', pre: 1.2, post: 0.8, ev: ['ready', 'hit', 'follow'] },
    under: { label: '언더 리시브', hit: '공이 팔에 닿는 순간', pre: 1.2, post: 0.8, ev: ['ready', 'hit', 'follow'] },
  };
  const EV = { toss: '토스', start: '출발', takeoff: '도약', cock: '팔 당김', hit: '타격', land: '착지', ready: '준비', follow: '마무리' };
  const evName = (m, k) => k !== 'hit' ? (m === 'serve' && k === 'toss' ? '공 올림' : EV[k]) : m === 'block' ? '최고점' : m === 'spike' || m === 'serve' ? '타격' : '공 닿음';
  const BONES = [[1, 2], [1, 3], [3, 5], [2, 4], [4, 6], [1, 7], [2, 8], [7, 8], [7, 9], [9, 11], [8, 10], [10, 12], [11, 13], [12, 14]];
  const NET = { 200: '여자 네트', 230: '남자 네트' };
  const TAP = { ball: '공 위치', tip: '손끝 위치', net: '네트' };
  const METRIC = {
    reach_cm: ['높이', v => '약 ' + Math.round(v / 5) * 5 + 'cm'],
    peak_diff: ['점프 타이밍', v => Math.abs(v) < 0.035 ? '최고점에서 침' : `최고점보다 ${Math.abs(v).toFixed(2)}초 ${v > 0 ? '늦게' : '일찍'} 침`],
    toss_start: ['출발 타이밍', v => `토스 ${Math.abs(v).toFixed(2)}초 ${v < 0 ? '전' : '뒤'}`], toss_takeoff: ['토스 → 도약', v => v.toFixed(2) + '초'],
    airtime: ['체공 시간', v => v.toFixed(2) + '초'], jump_cm: ['점프 높이', v => '약 ' + Math.round(v) + 'cm'], jump_v: ['도약 속도', v => '초속 ' + v.toFixed(1) + 'm'],
    hit_elbow: ['팔꿈치 각도', v => Math.round(v) + '°'], land_knee: ['착지 무릎', v => Math.round(v) + '°'],
    ball_front: ['공 위치', v => v >= 0.1 ? '몸 앞' : v > -0.05 ? '머리 위' : '몸 뒤'],
    ball_up: ['머리 위로 뜬 공 높이', v => `키의 ${v.toFixed(1)}배`], ball_deg: ['공이 나간 방향', v => `위로 ${Math.round(v)}°`],
    arm_back: ['팔 당김', v => v >= 0.05 ? '어깨 뒤까지' : '덜 당김'],
    hit_knee: ['무릎 각도', v => Math.round(v) + '°'], ext_elbow: ['끝날 때 팔꿈치', v => Math.round(v) + '°'], lean: ['몸 기울기', v => Math.abs(v) < 4 ? '거의 곧음' : `${v > 0 ? '앞으로' : '뒤로'} ${Math.abs(Math.round(v))}°`],
  };
  const TILES = {
    spike: ['reach_cm', 'peak_diff', 'toss_start', 'ball_front', 'hit_elbow', 'arm_back', 'airtime', 'jump_cm', 'jump_v', 'land_knee'],
    serve: ['hit_elbow', 'ball_front', 'arm_back', 'airtime', 'jump_cm'], block: ['reach_cm', 'airtime', 'jump_cm', 'hit_elbow', 'land_knee'],
    toss: ['ball_up', 'ball_deg', 'hit_elbow', 'hit_knee', 'ext_elbow', 'lean'], over: ['ball_up', 'ball_deg', 'hit_elbow', 'hit_knee', 'ext_elbow', 'lean'], under: ['ball_up', 'ball_deg', 'hit_elbow', 'hit_knee', 'lean'],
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
  async function openVideo(blob, host, quick) {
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
    if (!quick && v.requestVideoFrameCallback) { // 초당 장면 수 재기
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
    const x = c.getContext('2d'), out = [], B = window.SvBall, asp = c.height / c.width, C = B?.camera(asp);
    for (let i = 0; i < times.length; i++) {
      if (!alive()) return null;
      await seek(v, times[i]); x.drawImage(v, 0, 0, c.width, c.height); C?.add(B.camGray(c, asp));
      out.push(await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)));
      onp((i + 1) / times.length);
    }
    const S = { blobs: out, w: c.width, h: c.height }; if (C) { S.cam = C.done(); S.key = S.cam.key; } return S;
  }
  /* 카메라가 따라 움직인 영상: shots.cam[i] = 첫 장면의 배경이 i번째 장면에서 옮겨 가 보이는 만큼 (긴 쪽 1). 사람과 공의 움직임은 이것을 빼고 봄 */
  async function camOf(shots, onp, alive) { // 저장된 장면에서 다시 구하기
    const B = window.SvBall, n = shots.blobs.length; if (shots.cam?.length === n || !B) return shots.cam; const asp = shots.h / shots.w, C = B.camera(asp);
    for (let i = 0; i < n; i++) { if (alive && !alive()) return null; const img = await pic(shots, i); C.add(B.camGray(img, asp)); img.close?.(); if (i % 8 === 0) { onp?.(i / n); await tick(); } }
    shots.cam = C.done(); shots.key = shots.cam.key; return shots.cam;
  }
  const offs = (cam, w, h) => { const L = Math.max(w, h); return i => cam?.[i] ? [cam[i][0] * L, cam[i][1] * L] : [0, 0]; };
  const camPack = cam => cam?.some(o => Math.hypot(o[0], o[1]) > 0.004) ? cam.map(o => o.map(v => Math.round(v * 1e4) / 1e4)) : null; // 가만히 찍은 영상이면 저장하지 않음
  function steady(T, i) { // 장면 i에서 본 화면으로 모두 옮겨, 카메라가 움직이지 않은 것처럼 만듦
    if (!T.off) return T; const [a, b] = T.off(i); return { ...T, off: null, pts: T.pts.map((p, k) => { const [c, d] = T.off(k); return p.map(q => [q[0] + a - c, q[1] + b - d, q[2]]); }) };
  }
  const bmp = b => createImageBitmap(b);
  const pic = async (s, i) => { while (!s.blobs[i]) { if (s.dead) throw s.dead; await new Promise(r => (s.wait ??= []).push(r)); } return bmp(s.blobs[i]); }; // 아직 안 온 장면이면 기다림
  const wake = s => { const w = s.wait || []; s.wait = []; w.forEach(f => f()); };
  // 다시 보기용: 핵심 순간부터 꺼내고, 나머지는 재생하면서 한꺼번에 담고, 빠진 것만 하나씩 채움
  async function fill(v, times, s, first, alive) {
    const c = document.createElement('canvas'); c.width = s.w; c.height = s.h; const x = c.getContext('2d'), n = times.length, dt = n > 1 ? times[1] - times[0] : 0.033, jobs = [], got = new Set(), exact = 'VideoFrame' in window; // 재생 중에는 화면이 한 장면 앞서 그려질 때가 있어, 그려진 장면의 시각을 직접 읽을 수 있는 기기에서만 재생으로 담음
    const keep = i => { got.add(i); jobs.push(new Promise(r => c.toBlob(b => { s.blobs[i] = b; s.done = (s.done || 0) + 1; s.onp?.(s.done / n); wake(s); r(); }, 'image/jpeg', 0.85))); };
    const one = async i => { await seek(v, times[i]); x.drawImage(v, 0, 0, c.width, c.height); keep(i); };
    for (const i of first) { if (!alive()) return; if (!got.has(i)) await one(i); }
    if (exact && v.requestVideoFrameCallback && n > 12) try {
      await seek(v, Math.max(0, times[0] - 0.08));
      await new Promise((res, rej) => {
        const end = setTimeout(res, (times[n - 1] - times[0]) * 1600 + 2500);
        const cb = () => {
          if (!alive()) { clearTimeout(end); return res(); }
          let at; try { const f = new VideoFrame(v); at = f.timestamp / 1e6; let drew = false;
            for (let i = Math.max(0, Math.floor((at - times[0]) / dt) - 1); i < n && times[i] - at < dt * 0.97; i++) if (times[i] - at > -0.002 && !got.has(i)) { if (!drew) { x.drawImage(f, 0, 0, c.width, c.height); drew = true; } keep(i); }
            f.close(); } catch (e) { clearTimeout(end); return rej(e); }
          if (at >= times[n - 1]) { clearTimeout(end); return res(); }
          v.requestVideoFrameCallback(cb);
        };
        v.requestVideoFrameCallback(cb); v.onended = () => { clearTimeout(end); res(); }; v.play().catch(rej);
      });
    } catch (e) { console.warn('재생하며 담기 안 됨', e); }
    v.pause(); for (let i = 0; i < n; i++) { if (!alive()) return; if (!got.has(i)) await one(i); }
    await Promise.all(jobs);
  }
  /* 한 번 본 기록의 장면은 이 기기에 두고 다시 씀 (최근 12개, 30일) */
  const idb = () => new Promise((res, rej) => { const q = indexedDB.open('sv_motion', 2); q.onupgradeneeded = () => { const d = q.result; if (d.objectStoreNames.contains('shots')) d.deleteObjectStore('shots'); d.createObjectStore('shots', { keyPath: 'id' }); }; // 2: 장면이 어긋나게 담겼을 수 있는 예전 보관분을 버림
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const run1 = (st, f) => new Promise((res, rej) => { const q = f(st); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  async function cache(mode, f) { try { const d = await idb(); try { return await f(d.transaction('shots', mode).objectStore('shots')); } finally { d.close(); } } catch (e) { console.warn('장면 보관 안 됨', e); return null; } }
  const cacheGet = id => cache('readonly', st => run1(st, q => q.get(id)));
  const forget = id => cache('readwrite', st => run1(st, q => q.delete(id)));
  async function cachePut(id, s, t) {
    if (!id || s.blobs.length !== t.length || [...s.blobs].some(b => !b)) return;
    await cache('readwrite', st => run1(st, q => q.put({ id, w: s.w, h: s.h, t0: t[0], n: t.length, blobs: [...s.blobs], at: Date.now() })));
    const old = await cache('readonly', st => new Promise((res, rej) => { const a = [], q = st.openCursor(); q.onsuccess = () => { const c = q.result; if (!c) return res(a); a.push([c.value.at, c.key]); c.continue(); }; q.onerror = () => rej(q.error); })) || [];
    for (const [at, k] of old.sort((a, b) => b[0] - a[0]).filter(([at], i) => i >= 12 || Date.now() - at > 30 * 864e5)) await forget(k);
  }
  let last = null; const remember = id => last && cachePut(id, last.shots, last.t); // 방금 분석한 장면을 기록 번호로 보관
  // 영상 지문: 파일 해시 + 길이 + 장면 3곳의 밝기 무늬(가로 이웃 칸보다 밝은지, 16x16)
  async function sign(blob) {
    const hex = a => [...a].map(b => b.toString(16).padStart(2, '0')).join('');
    const out = { sha: hex(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))), dur: 0, look: '' };
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;pointer-events:none'; document.body.appendChild(host);
    let v;
    try {
      v = await openVideo(blob, host, true); const c = document.createElement('canvas'); c.width = 17; c.height = 16; const x = c.getContext('2d', { willReadFrequently: true });
      const small = document.createElement('canvas'); small.width = 136; small.height = 128; const sx = small.getContext('2d');
      for (const p of [0.2, 0.5, 0.8]) {
        await seek(v, v._dur * p); sx.drawImage(v, 0, 0, 136, 128); x.drawImage(small, 0, 0, 17, 16); const d = x.getImageData(0, 0, 17, 16).data, g = i => d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2], by = new Uint8Array(32);
        for (let r = 0; r < 16; r++) for (let q = 0; q < 16; q++) if (g(r * 17 + q) > g(r * 17 + q + 1) + 20) by[(r * 16 + q) >> 3] |= 1 << (q & 7);
        out.look += hex(by);
      }
      out.dur = Math.round(v._dur * 1000) / 1000;
    } catch { out.look = ''; } finally { if (v) { URL.revokeObjectURL(v._url); v.removeAttribute('src'); } host.remove(); }
    return out;
  }

  /* ---------- 사람 따라가기 ---------- */
  const work = document.createElement('canvas'); work.width = work.height = 448;
  const wx = work.getContext('2d', { willReadFrequently: true });
  function detectIn(lm, img, cx, cy, side, given, only, hide) { // only: 이 네모 밖은 가림(겹친 다른 사람 막기). // given: 저장된 뼈대에서 크기와 옷 색만 다시 구할 때
    const W = work.width; wx.fillStyle = '#777'; wx.fillRect(0, 0, W, W);
    const x0 = cx - side / 2, y0 = cy - side / 2;
    if (only) { const k = W / side; wx.save(); wx.beginPath(); wx.rect((only.x - x0) * k, (only.y - y0) * k, only.w * k, only.h * k); wx.clip(); }
    wx.drawImage(img, x0, y0, side, side, 0, 0, W, W); if (only) wx.restore();
    for (const o of hide || []) { // 앞을 가린 다른 사람을 몸 모양대로 지우고 봄
      const k = W / side, P = j => [(o.pts[j][0] - x0) * k, (o.pts[j][1] - y0) * k], L = o.len * k; wx.save(); wx.strokeStyle = wx.fillStyle = '#777'; wx.lineCap = wx.lineJoin = 'round';
      wx.beginPath(); [1, 2, 8, 7].forEach((j, i) => i ? wx.lineTo(...P(j)) : wx.moveTo(...P(j))); wx.closePath(); wx.lineWidth = L * 0.12; wx.fill(); wx.stroke(); wx.lineWidth = L * 0.13; for (const [a, b] of BONES) { wx.beginPath(); wx.moveTo(...P(a)); wx.lineTo(...P(b)); wx.stroke(); }
      const s0 = mid(P(1), P(2)), h0 = P(0); wx.beginPath(); wx.arc(s0[0] * 0.25 + h0[0] * 0.75, h0[1] - L * 0.02, L * 0.15, 0, 7); wx.fill(); wx.restore();
    }
    return (lm ? (lm.detect(work).landmarks || []).map(p => KEEP.map(i => [x0 + p[i].x * side, y0 + p[i].y * side, p[i].visibility ?? 1])) : [given]).map(pts => {
      const hip = mid(pts[7], pts[8]), sh = mid(pts[1], pts[2]);
      const ys = pts.map(q => q[1]), h = Math.max(...ys) - Math.min(...ys);
      const len = dist(sh, hip) + (dist(pts[7], pts[9]) + dist(pts[8], pts[10])) / 2 + (dist(pts[9], pts[11]) + dist(pts[10], pts[12])) / 2;
      const col = (a, b, t) => { const px = clamp(Math.round((a[0] + (b[0] - a[0]) * t - x0) / side * W) - 3, 0, W - 7), py = clamp(Math.round((a[1] + (b[1] - a[1]) * t - y0) / side * W) - 3, 0, W - 7); const d = wx.getImageData(px, py, 7, 7).data; if (hide && d[96] === 119 && d[97] === 119 && d[98] === 119) return [NaN, NaN, NaN]; let r = 0, g = 0, bl = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; bl += d[i + 2]; } return [r / 49, g / 49, bl / 49]; };
      // 옷 색: 한 점은 팔이나 배경에 걸리기 쉬워, 여러 점의 가운데 값으로 (윗옷, 바지, 종아리)
      const some = L => { const C = L.map(q => col(...q)); return [0, 1, 2].map(z => { const v = C.map(c => c[z]).filter(v => !isNaN(v)); return v.length ? med(v) : NaN; }); };
      const tone = [...some([0.2, 0.35, 0.5, 0.65, 0.8].map(t => [sh, hip, t])), ...some([7, 8].flatMap(k => [0.2, 0.4, 0.6].map(t => [pts[k], pts[k + 2], t]))), ...some([9, 10].flatMap(k => [0.3, 0.5].map(t => [pts[k], pts[k + 2], t])))];
      return { pts, hip, sh, h, len, tone, vis: pts.slice(1, 13).reduce((s, q) => s + q[2], 0) / 12 };
    });
  }
  const toneGap = (a, b) => { const n = Math.min(a.length, b.length); let s = 0, w = 0; for (let i = 0; i < n; i++) { const k = i < 6 ? 1 : 0.3; if (isNaN(a[i]) || isNaN(b[i])) continue; /* 가려서 못 본 곳 */ s += k * (a[i] - b[i]) ** 2; w += k; } return w ? Math.sqrt(s / w) / 255 : 0.2; };
  function findAt(lm, img, tx, ty) { // 손가락으로 짚은 곳의 사람. 여러 크기로 보고, 서로 같은 모습으로 나온 것을 믿음 (너무 좁게 보면 몸을 작게 잘못 읽음)
    const m = Math.min(img.width, img.height), M = Math.max(img.width, img.height), L = [];
    const look = (s, cx = tx, cy = ty) => { const W = m * s; for (const p of detectIn(lm, img, cx, cy, W)) {
      const c = mid(p.sh, p.hip), d = Math.min(dist(c, [tx, ty]), segD([tx, ty], p.sh, p.hip) + p.len * 0.03) / Math.max(p.len, 1), cut = p.pts.slice(0, 13).filter(q => Math.abs(q[0] - cx) > W * 0.485 || Math.abs(q[1] - cy) > W * 0.485).length;
      if (d < 0.7 && p.len > m * 0.06) L.push({ ...p, cost: d * 2.4 + (1 - p.vis) * 0.6 + (p.h > W * 0.9 ? 0.3 : 0) + Math.min(cut, 4) * 0.15 });
    } };
    for (const s of [0.3, 0.45, 0.6, 0.8, 1, M / m * 1.05]) look(s);
    const pick = () => { let b = null; for (const p of L) { const n = L.filter(q => q !== p && samePose(p, q)).length, c = p.cost - Math.min(n, 3) * 0.07; if (!b || c < b.c) b = { p, c }; } return b?.p; };
    const f = pick(); if (!f) return null;
    for (const k of [2.1, 2.7]) look(f.len * k / m, f.hip[0] * 0.5 + tx * 0.5, f.hip[1] - f.len * 0.12); // 찾은 몸에 맞춘 크기로 한 번 더 확인
    return pick();
  }
  const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1); return dist(p, [a[0] + dx * t, a[1] + dy * t]); };
  // anchors: { 장면번호: 짚은 사람 }. 짚은 장면에서 앞뒤로 따라가고, 두 번 이상 짚었으면 사이에서 가장 자연스럽게 이어 붙임
  async function soft(lm, c, f) { // 잠시 기준을 낮춰 흐린 사람도 찾기
    await conf(lm, c); try { return await f(); } finally { await conf(lm, 0.3); }
  }
  const LOW = 0.12;
  async function conf(lm, v) { if ((lm._c ?? 0.3) === v) return; lm._c = v; await lm.setOptions({ minPoseDetectionConfidence: v, minPosePresenceConfidence: v }); }
  const grow = (b, p) => { const d = Math.max(b.w, b.h) * p; return { x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d }; };
  const boxOf = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });
  async function findIn(lm, img, bx) { // 네모 안의 사람: 크기와 자리를 바꾸고 밝게도 해 보며 찾기
    const cx = bx.x + bx.w / 2, cy = bx.y + bx.h / 2, S = Math.max(bx.w, bx.h), pad = S * 0.12; let best = null;
    const lit = document.createElement('canvas'); lit.width = img.width; lit.height = img.height; const lx = lit.getContext('2d'); lx.filter = 'brightness(1.4) contrast(1.25)'; lx.drawImage(img, 0, 0);
    await soft(lm, 0.06, async () => {
      for (const src of [img, lit]) { for (const k of [1.2, 1.5, 2]) for (const oy of [0, -0.12, 0.12]) {
        for (const p of detectIn(lm, src, cx, cy + oy * S, S * k, null, grow(bx, 0.03))) {
          const inn = p.pts.filter(q => q[0] > bx.x - pad && q[0] < bx.x + bx.w + pad && q[1] > bx.y - pad && q[1] < bx.y + bx.h + pad).length / p.pts.length, r = p.h / bx.h;
          if (inn < 0.8 || r < 0.5 || r > 1.3) continue;
          const cost = Math.abs(Math.log(r)) + dist(mid(p.sh, p.hip), [cx, cy]) / S + (1 - p.vis) * 0.6 + (1 - inn);
          if (!best || cost < best.cost) best = { ...p, cost };
        }
        await tick();
      } if (best && best.cost < 0.6) break; }
    });
    return best && { ...best, cost: 0, box: bx };
  }
  function boxMark(img, bx) { // 뼈대는 못 찾았어도 본인이 여기 있다고 기억: 자리, 크기, 옷 색
    const c = document.createElement('canvas'); c.width = c.height = 9; const g = c.getContext('2d', { willReadFrequently: true });
    const col = fy => { const w = bx.w * 0.2, h = bx.h * 0.08; g.drawImage(img, bx.x + bx.w / 2 - w / 2, bx.y + bx.h * fy - h / 2, w, h, 0, 0, 9, 9); const d = g.getImageData(0, 0, 9, 9).data, o = [0, 0, 0]; for (let i = 0; i < d.length; i++) if (i % 4 < 3) o[i % 4] += d[i] / 81; return o; };
    const hip = [bx.x + bx.w / 2, bx.y + bx.h * 0.52]; return { pts: null, box: bx, hip, sh: [hip[0], bx.y + bx.h * 0.2], h: bx.h, len: bx.h * 0.75, tone: [...col(0.33), ...col(0.6)], vis: 0, cost: 0.6 };
  }
  async function findAll(lm, img, go) { // 화면에 보이는 사람 모두
    const m = Math.min(img.width, img.height), out = [];
    for (const s of [1, 0.6, 0.4]) { const side = m * s, st = side * 0.6; for (let y = side / 2; y < img.height + side * 0.1; y += st) for (let x = side / 2; x < img.width + side * 0.1; x += st) {
      if (!go()) return null;
      for (const p of detectIn(lm, img, x, y, side)) {
        if (p.vis < 0.65 || p.len < m * 0.08 || p.h > side * 0.98) continue;
        const i = out.findIndex(q => dist(q.hip, p.hip) < Math.max(q.len, p.len) * 0.6); if (i < 0) out.push(p); else if (p.vis > out[i].vis) out[i] = p;
      }
      await tick();
    } }
    return out;
  }
  // 다음 장면 사진을 미리 열어 둠 (관절을 찾는 동안 뒤에서 열려 기다리지 않음)
  const ahead = new Map(), soon = (s, i) => { if (i < 0 || i >= s.blobs.length || !s.blobs[i]) return; const m = ahead.get(s) || ahead.set(s, new Map()).get(s); if (m.has(i)) return; m.set(i, pic(s, i).catch(() => null)); if (m.size > 3) { const [k, v] = m.entries().next().value; m.delete(k); v.then(b => b?.close?.()); } };
  const take = async (s, i) => { const m = ahead.get(s), q = m?.get(i); if (q) { m.delete(i); const b = await q; if (b) return b; } return pic(s, i); };
  const calm = s => { ahead.get(s)?.forEach(v => v.then(b => b?.close?.())); ahead.delete(s); };
  // 한 장 걸러 따라갔을 때(1초 60장) 사이 장면 채우기. 타격 앞뒤에서는 한 번 직접 보고, 나머지는 앞뒤 모습의 가운데로
  async function between(lm, shots, i, a, b) {
    const pts = a.pts.map((p, k) => [(p[0] + b.pts[k][0]) / 2, (p[1] + b.pts[k][1]) / 2, Math.min(p[2], b.pts[k][2])]), m = { ...a, ...bodyOf(pts), vis: Math.min(a.vis ?? 1, b.vis ?? 1), cost: Math.max(a.cost ?? 0.3, b.cost ?? 0.3), box: undefined };
    if ((shots.eff || shots.dt) < 0.025 && (shots.hit == null || Math.abs(i - shots.hit) * shots.dt > 0.35)) return m; const img = await take(shots, i); let best = null;
    for (const p of detectIn(lm, img, m.hip[0], m.hip[1] - m.len * 0.12, m.len * 2.6)) { if (dist(p.hip, m.hip) > m.len * 0.14 || Math.abs(Math.log(p.len / m.len)) > 0.3) continue; let s = 0; for (let k = 1; k < 13; k++) s += dist(p.pts[k], pts[k]); if (s / 12 < m.len * 0.16 && (!best || s < best.s)) best = { ...p, s }; }
    img.close?.(); return best ? { ...best, cost: m.cost } : m;
  }
  /* 한 장면씩 따라가기. st: 지금까지의 상태(마지막 모습, 빠르기, 놓친 장면 수, 옷 색). goal: 이어질 다음 모습(있으면), end: 그 장면 */
  const begin = (first, k) => ({ first, k, last: first, lastI: k, vel: [0, 0], miss: 0, len: first.len, tone: first.tone, sure: !!first.pts, others: null });
  // 같은 몸을 조금 다르게 본 것인지: 관절 여러 개가 같은 자리면 같은 사람 (겹쳐 선 옆 사람은 관절 자리가 다름)
  const sameBody = (a, b, dx = 0, dy = 0) => { if (!a.pts || !b.pts) return dist(a.hip, b.hip) < b.len * 0.5; let n = 0; for (let k = 1; k < 13; k++) { const t = b.len * 0.13, o = k % 2 ? k + 1 : k - 1, p = [a.pts[k][0] - dx, a.pts[k][1] - dy]; if (dist(p, b.pts[k]) < t || dist(p, b.pts[o]) < t) n++; } return n >= 5; };
  const area = p => { if (p.box) return p.box; const X = p.pts.map(q => q[0]), Y = p.pts.map(q => q[1]), x = Math.min(...X), y = Math.min(...Y); return grow({ x, y, w: Math.max(...X) - x, h: Math.max(...Y) - y }, 0.06); };
  async function advance(lm, shots, st, i, goal, end) {
    const { first, k, last, lastI, vel, miss, len, tone } = st, bare = p => !!p?.box && !p.pts, boxed = bare(first) || bare(goal); await conf(lm, boxed ? LOW : 0.3); // 기준은 뼈대 없이 네모만 표시한 구간에서만 낮춤
    if (miss * (shots.dt || 1 / 30) > 0.3 && miss % 3) { st.miss++; return null; } // 오래 놓쳤으면 세 장면에 한 번만 찾음
    if (!st.others) { // 고른 장면에 함께 있는 옆 사람부터 알아 둠
      const im = await pic(shots, k), L = []; for (const ox of [-1.1, 0, 1.1]) for (const p of detectIn(lm, im, first.hip[0] + ox * len, first.hip[1] - len * 0.12, len * 2.4)) if (p.vis > 0.5 && dist(p.hip, first.hip) > len * 0.2 && !sameBody(p, first) && !L.some(q => dist(q.hip, p.hip) < len * 0.25)) L.push({ n: 2, hip: p.hip, pts: p.pts, len: p.len, tone: p.tone, vel: [0, 0], lastI: k });
      im.close?.(); st.others = L;
    }
    const img = await take(shots, i);
    let only = null; if (boxed && goal) { const f = (i - k) / (end - k), A = area(first), B = area(goal), m = q => A[q] + (B[q] - A[q]) * f; only = grow({ x: m('x'), y: m('y'), w: m('w'), h: m('h') }, 0.06 + 0.12 * Math.sin(Math.PI * f)); } // 앞뒤를 이은 범위 안만 봄
    else if (bare(first) && miss < 6) { const u = offs(shots.cam, shots.w, shots.h), a = u(lastI), b = u(i); only = grow({ ...first.box, x: first.box.x + last.hip[0] - first.hip[0] + b[0] - a[0], y: first.box.y + last.hip[1] - first.hip[1] + b[1] - a[1] }, 0.15); }
    const off = offs(shots.cam, shots.w, shots.h), go = (a, b, p) => { const u = off(a), v = off(b); return [p[0] + v[0] - u[0], p[1] + v[1] - u[1]]; }; // 카메라가 움직인 만큼 옮김
    const dt = shots.dt || 1 / 30, g = Math.abs(i - lastI), lh = go(lastI, i, last.hip), fade = (1 - 0.85 ** Math.min(g, 20)) / 0.15; let px = lh[0] + vel[0] * fade, py = lh[1] + vel[1] * fade, best = null;
    const far = 0.35 + 6 * dt * g; // 놓친 동안 사람이 갈 수 있는 거리(몸 길이 기준). 이보다 먼 사람은 옷이 비슷해도 다른 사람
    if (boxed && goal && miss >= 2) { const f = (i - lastI) / (end - lastI), gh = go(end, i, goal.hip); px = lh[0] + (gh[0] - lh[0]) * f; py = lh[1] + (gh[1] - lh[1]) * f; } // 놓쳤으면 이어질 쪽으로 가며 찾기
    // 옆 사람들도 함께 따라감. 누구인지 헷갈리면 '그 사람 자리에 있던 사람인지'를 견줌
    const W = st.others ? st.others.filter(o => Math.abs(i - o.lastI) * dt < 0.7) : [], at = o => { const q = go(o.lastI, i, o.hip), m = Math.min(Math.abs(i - o.lastI), 6); return [q[0] + o.vel[0] * m, q[1] + o.vel[1] * m]; };
    const C = [], see = (cx, cy, side, lim, hide) => { for (const p of detectIn(lm, img, cx, cy, side, null, lim, hide)) { if (p.len < len * 0.4 || p.vis < 0.3) continue; const q = C.find(q => samePose(p, q)); if (!q) C.push(p); else if (p.vis > q.vis) Object.assign(q, p); } };
    const shape = (p, r) => { let s = 0, w = 0; for (let k = 1; k < 13; k++) { const v = Math.min(p.pts[k][2], r.pts[k][2]); s += v * Math.hypot(p.pts[k][0] - p.hip[0] - r.pts[k][0] + r.hip[0], p.pts[k][1] - p.hip[1] - r.pts[k][1] + r.hip[1]); w += v; } return w ? s / w / len : 0; };
    const match = (p, q, r, n, q2) => { // p가 '전에 q 자리에 있던 r'과 얼마나 다른지: 자리, 크기, 옷 색, 자세
      const d = Math.min(dist(p.hip, q), q2 ? dist(p.hip, q2) + len * 0.05 : 1e9) / len, sc = Math.abs(Math.log(p.len / r.len)), sh = r.pts ? shape(p, r) : 1;
      let tg = toneGap(p.tone, r.tone); for (const t of r.tones || []) tg = Math.min(tg, toneGap(p.tone, t));
      const flow = r.tones && n * dt <= 0.11 && p.vis > 0.6 && d / 0.25 + sc / 0.25 + sh / 0.2 < 1.3; if (flow) tg = Math.min(tg, 0.05); // 바로 전 장면과 자리, 크기, 자세가 매끄럽게 이어지면 옷 색은 따지지 않음 (옆줄, 팔, 그늘에 따라 흔들림)
      return { d, sc, tg, flow, cost: Math.min(d, 1.4) * 1.2 + sc * 0.5 + Math.min(tg, 0.15) * 2.4 + clamp(tg - 0.15, 0, 0.25) * 1.5 + (1 - p.vis) * 0.4 + (r.pts ? Math.min(0.35, Math.max(0, sh - 0.1 - 0.05 * Math.min(n, 8)) * 1.2) : 0) };
    };
    const me = { pts: last.pts, hip: last.hip, len, tone, tones: st.tones || [] }, pick = (wide, tgMax = 1, vis = 0) => { best = null; for (const p of C) {
      const m = match(p, [px, py], me, g, lh), dl = dist(p.hip, lh) / len; const early = (st.n || 0) < 3 && p.vis > 0.8 && m.d < 0.3 && shape(p, me) < 0.17; // 고른 바로 뒤에 자세가 그대로 이어지면, 처음 읽은 옷 색이 틀렸던 것으로 봄
      if ((m.tg > (early ? 0.36 : 0.24) && st.sure) || m.sc > 0.55 || dl > far || m.d > 0.35 + 0.08 * Math.min(miss, 8) + wide || (wide && m.tg > tgMax) || p.vis < vis) continue;
      const cost = wide ? m.cost - Math.min(m.d, 1.4) * 0.8 : m.cost; if (cost > 0.85 + (wide ? 0 : Math.min(miss, 6) * 0.05) + (early ? 0.15 : 0)) continue;
      const rival = W.reduce((b, o) => { const a = Math.abs(i - o.lastI); return o.n < 2 ? b : Math.min(b, match(p, at(o), o, a).cost + Math.max(0, a - 2) * 0.02); }, 9); // 오래 안 보인 옆 사람은 덜 믿음
      if (rival < cost && rival < m.cost) continue; // 옆 사람으로 보는 편이 더 맞음
      if (!best || cost < best.cost) best = { ...p, cost, flow: m.flow };
    } };
    see(px, py - len * 0.12, len * (2.6 + Math.min(miss, 5) * 0.1), only); pick(0);
    if (!only) for (const o of W.map(o => [o, at(o)]).filter(([o, q]) => { const d = dist(q, [px, py]) / len; return d < 0.9 || (d < 1.7 && Math.abs(i - o.lastI) > 3); }).sort((a, b) => dist(a[1], [px, py]) - dist(b[1], [px, py])).slice(0, 2)) { // 가까이 있는 옆 사람 확인
      const [, q] = o; if (!C.some(p => dist(p.hip, q) < o[0].len * 0.25)) see(q[0], q[1] - o[0].len * 0.12, o[0].len * 2, null);
    }
    pick(0);
    if (!best || best.cost > 0.45 || (!best.flow && best.cost > 0.28)) { see(px, py - len * 0.12, len * 2, only); pick(0); }
    if (!best || best.cost > 0.55 || (!best.flow && best.cost > 0.38 && W.length)) { // 겹친 사람이 있으면 그 사람을 지우고 다시 보기
      const them = C.filter(p => p !== best && dist(p.hip, [px, py]) < len * 1.8 && W.some(o => o.n > 1 && match(p, at(o), o, Math.abs(i - o.lastI)).cost < Math.min(0.6, match(p, [px, py], me, g, lh).cost - 0.15)));
      if (them.length) { see(px, py - len * 0.12, len * 2.4, only, them); pick(0); if (!best) { see(px, py - len * 0.2, len * 1.8, only, them); pick(0); } } else { see(px, py - len * 0.12, len * 1.6, only); pick(0); }
    }
    if (!best && miss >= 2) for (const ox of [-0.6, 0.6, -1.1, 1.1]) if (!best) { see(px + ox * len, py - len * 0.12, len * 1.8, only); pick(0.7, 0.1); }
    if (!best && miss >= 6 && miss % 6 === 0) { // 오래 놓쳤으면 갈 수 있는 거리 안에서 옷 색과 크기가 같은 사람 찾기
      for (let ox = -Math.min(far, 3); ox <= Math.min(far, 3); ox += 0.9) for (const oy of [0, 0.6]) see(px + ox * len, py + oy * len, len * 2, only); pick(99, 0.075, 0.6);
    }
    img.close?.(); st.near = W.some(o => dist(at(o), best ? best.hip : [px, py]) < len * 1.2) || C.some(p => p !== best && best && p.vis > 0.6 && !sameBody(p, best) && dist(p.hip, best.hip) < len * 0.9);
    // 옆 사람 자리 새로 적기
    const N = []; for (const p of C) if (p !== best && !(best && samePose(p, best)) && p.vis > 0.5 && (!best || (dist(p.hip, best.hip) > len * 0.2 && !sameBody(p, best)))) {
      let b = null; for (const o of W) { const m = match(p, at(o), o, Math.abs(i - o.lastI)); if (m.d < 0.5 && m.cost < 0.7 && (best || m.cost < match(p, [px, py], me, g, lh).cost - 0.12) && (!b || m.cost < b.c)) b = { c: m.cost, o }; }
      if (b && !N.some(q => q.was === b.o)) { const o = b.o, k = Math.abs(i - o.lastI), q = go(o.lastI, i, o.hip); N.push({ was: o, n: o.n + 1, hip: p.hip, pts: p.pts, len: o.len * 0.8 + p.len * 0.2, tone: o.tone.map((v, z) => isNaN(v) ? p.tone[z] : isNaN(p.tone[z]) ? v : v * 0.8 + p.tone[z] * 0.2), vel: [0, 1].map(z => o.vel[z] * 0.5 + (p.hip[z] - q[z]) / k * 0.5), lastI: i }); }
      else if (!b && /* 본인 가까이서 새로 보인 것은 본인의 다른 모습일 수 있어 적지 않음 */ dist(p.hip, best ? best.hip : [px, py]) > len * (best ? 0.7 : 1 + 0.1 * Math.min(miss, 8))) N.push({ n: 1, hip: p.hip, pts: p.pts, len: p.len, tone: p.tone, vel: [0, 0], lastI: i });
    }
    st.others = [...N.map(({ was, ...o }) => o), ...W.filter(o => !N.some(q => q.was === o) && !(best && o.lastI !== i && Math.abs(i - o.lastI) * dt > 0.25 && dist(at(o), best.hip) < len * 0.25))].slice(0, 6);
    if (best) {
      if (!st.sure && best.vis > 0.6) { st.tone = best.tone; st.sure = true; } // 네모에서 시작했으면 처음 찾은 몸에서 옷 색을 다시 읽음
      const nv = [(best.hip[0] - lh[0]) / g, (best.hip[1] - lh[1]) / g];
      st.vel = [vel[0] * 0.45 + nv[0] * 0.55, vel[1] * 0.45 + nv[1] * 0.55]; st.len = len * 0.88 + best.len * 0.12; st.last = best; st.lastI = i; st.miss = 0; st.n = (st.n || 0) + 1;
      if ((best.flow || best.cost < 0.4 || st.n <= 3) && best.vis > 0.7 && !best.tone.some(isNaN)) { const T = st.tones ||= []; if (!T.some(t => toneGap(t, best.tone) < 0.07)) { T.push(best.tone); if (T.length > 8) T.shift(); } } // 이 사람의 여러 색 모습
    } else st.miss++;
    return best;
  }
  const bodyOf = pts => { const hip = mid(pts[7], pts[8]), sh = mid(pts[1], pts[2]); return { pts, hip, sh, len: dist(sh, hip) + (dist(pts[7], pts[9]) + dist(pts[8], pts[10])) / 2 + (dist(pts[9], pts[11]) + dist(pts[10], pts[12])) / 2 }; };
  const samePose = (a, b) => { let s = 0; for (let i = 1; i < 13; i++) s += dist(a.pts[i], b.pts[i]); return dist(a.hip, b.hip) < a.len * 0.18 && s / 12 < a.len * 0.16; };
  /* 고른 사람 따라가기. P: 장면마다 찾은 모습, A: 직접 고른 장면.
     - 놓친 장면을 고르면 그 빈 구간만 채우고, 이미 따라간 앞뒤는 건드리지 않음
     - 잘못 따라간 장면을 고르면 앞뒤로 고쳐 가다가, 전에 따라간 모습과 다시 같아지면 거기서 멈춤 */
  function chaser(lm, shots, P, A) {
    const n = shots.blobs.length, own = new Array(n).fill(0), jobs = [], off0 = offs(shots.cam, shots.w, shots.h), rel = (p, a, b) => { const u = off0(a), v = off0(b); return [p[0] + v[0] - u[0], p[1] + v[1] - u[1]]; }, snap = {}; // snap: 표시하기 전 모습 (표시를 지우면 되돌림)
    let seq = 0, did = 0;
    const next = (k, d) => { for (let i = k + d; i >= 0 && i < n; i += d) if (P[i] || A[i]) return i; return d > 0 ? n : -1; };
    const start = (k, first, fix) => { seq++; own[k] = seq; for (const d of [1, -1]) jobs.push({ k, d, i: k + d, fix, seq, old: new Map(), run: 0, keep: 0, st: begin(first, k) }); jobs.sort((a, b) => b.seq - a.seq || b.d - a.d); };
    // 고친 길이 다른 표시까지 닿았으면, 그 표시 쪽의 원래 모습과 고친 모습을 가장 자연스럽게 이어지는 곳에서 이어 붙임
    const join = (j, end) => {
      const L = []; for (let i = end - j.d; i !== j.k; i -= j.d) L.push(i); if (!L.length) return; const K = A[j.k] || P[j.k], c = p => p ? p.cost ?? 0.4 : 0.9, was = i => j.old.get(i) || (own[i] === j.seq ? null : P[i]);
      const gap = (a, b) => a && b ? dist(a.hip, b.hip) / b.len * 4 : 1.5; let sum = L.reduce((s, i) => s + c(P[i]), 0), cut = 0, E = A[end] || P[end], best = sum + gap(E, P[L[0]]); // 앞의 cut개는 원래 모습
      for (let q = 1; q <= L.length; q++) { const i = L[q - 1]; sum += c(was(i)) - c(P[i]); const v = sum + gap(was(i), q < L.length ? P[L[q]] : K); if (v < best) { best = v; cut = q; } }
      for (let q = 0; q < cut; q++) { const w = was(L[q]); P[L[q]] = w || null; }
    };
    return {
      mark(k, p) { const fix = !!P[k]; snap[k] ||= { P: [...P], own: [...own] }; for (let q = jobs.length; q--;) if (jobs[q].k === k) jobs.splice(q, 1); P[k] = p.pts ? { ...p, cost: 0 } : null; start(k, p, fix); },
      async unmark(k) { // 그 표시에서 이어 간 곳을 비우고, 남은 앞뒤 모습에서 빈 곳을 다시 채움
        const mine = own[k]; for (let q = jobs.length; q--;) if (jobs[q].k === k) jobs.splice(q, 1); const was = snap[k], live = new Set([0, ...Object.keys(A).map(i => own[i])]); delete snap[k]; for (let i = 0; i < n; i++) if (own[i] === mine && !A[i]) { const ok = was?.P[i] && live.has(was.own[i]); P[i] = ok ? was.P[i] : null; own[i] = ok ? was.own[i] : 0; } if (!Object.keys(A).length && !P.some((p, i) => p && !own[i])) return this.clear(); // 전에 따라간 것이 남아 있으면 그것은 지키고 빈 곳만 다시 채움
        for (const d of [-1, 1]) { const i = next(k, d); if (i < 0 || i >= n || !P[i]) continue; const img = await pic(shots, i), h = P[i].hip, p = detectIn(null, img, h[0], h[1], P[i].len * 2.1, P[i].pts)[0]; img.close?.(); seq++; jobs.push({ k: i, d: -d, i: i - d, fix: false, seq, old: new Map(), run: 0, keep: 0, st: begin(p, i) }); }
      },
      clear() { jobs.length = did = 0; for (const k in snap) delete snap[k]; P.fill(null); own.fill(0); },
      get busy() { return jobs.length > 0; },
      left() { return jobs.reduce((s, j) => s + (j.fix ? (j.d > 0 ? n - j.i : j.i + 1) : Math.abs(next(j.i - j.d, j.d) - j.i)), 0); },
      done: () => did,
      async work(alive, on) { // 다 하면 true, 멈추면 false (이어서 다시 부를 수 있음)
        while (jobs.length) {
          const j = jobs[0], { d, st } = j;
          for (;;) {
            if (!alive()) return false; const i = j.i, had = P[i];
            if (i < 0 || i >= n || A[i]) { if (A[i] && j.fix) join(j, i); break; }
            if (had && own[i] > j.seq) break;
            if (had && !j.fix) { // 빈 구간을 다 채움. 그 뒤는 그대로 두고, 짚은 사람이 거기까지 갈 수 없을 때(=전에 다른 사람을 따라감)만 더 고쳐 감
              const M = A[j.k] || P[j.k], hop = (a, b, f, u, v) => dist(rel(a.hip, u, v), b.hip) / b.len > 0.3 + 4 * (shots.dt || 1 / 30) * Math.abs(f);
              if (M && !hop(M, had, i - j.k, j.k, i)) { if (hop(st.last, had, i - st.lastI, st.lastI, i)) join(j, i); break; } // 채우다 옆으로 샜으면 샌 부분만 뺌
              j.fix = true;
            }
            if (!had && !j.skip && shots.key && shots.key[i] === shots.key[i - d] && P[i - d]?.pts && st.lastI === i - d) { P[i] = { ...P[i - d], box: undefined }; own[i] = j.seq; st.lastI = i; j.i += d; on(i); continue; } // 같은 그림이 되풀이된 장면은 그대로
            const dt1 = (shots.eff ??= shots.key ? (shots.dt || 1 / 30) * n / Math.max(1, shots.key.filter((k, z) => k === z).length) : shots.dt || 1 / 30), fast = dt1 < 0.025 || (dt1 < 0.045 && shots.hit != null && Math.abs(i - shots.hit) * dt1 > 0.6), pv = P[i - d]; // 1초 60장이거나 타격에서 먼 곳: 잘 따라가는 중이면 한 장 건너뜀
            if (fast && !st.near && !had && !j.skip && pv?.pts && (pv.cost ?? 0) < (dt1 < 0.025 ? 0.6 : 0.5) && !st.miss && st.lastI === i - d && i + d >= 0 && i + d < n && !A[i + d] && !P[i + d]) { j.skip = true; j.i += d; soon(shots, j.i); continue; }
            const e = next(i - d, d), goal = j.fix || e < 0 || e >= n ? null : A[e] || P[e], before = st.last, bi = st.lastI; soon(shots, i + d * (fast ? 2 : 1)); const best = await advance(lm, shots, st, i, goal, e); did++;
            if (j.skip) { j.skip = false; if (best && !A[i - d] && !P[i - d] && bi === i - 2 * d && before.pts) { P[i - d] = await between(lm, shots, i - d, before, best); own[i - d] = j.seq; } }
            if (had) j.old.set(i, had);
            if (best) {
              j.run = had && samePose(best, had) ? j.run + 1 : 0; j.keep = 0; if (j.run >= 4) break; // 전에 따라간 사람과 같아짐
              P[i] = best; own[i] = j.seq;
            } else if (had && ++j.keep * (shots.dt || 1 / 30) > 0.3) break; // 여기서도 못 찾으면 전 결과를 그대로 둠
            j.i += d; on(i); await tick();
          }
          const q = jobs.indexOf(j); if (q >= 0) jobs.splice(q, 1);
        }
        calm(shots); on(-1); return true;
      },
    };
  }
  // 좌우 뒤바뀜 바로잡기 → 빈 곳 채우기 → 떨림 줄이기.  q: 0 못 찾음(채운 값), 1 찾음
  /* 따라간 결과 정리. 카메라 움직임을 뺀 자리에서 셈함.
     가려지거나 겹쳐 믿기 어려운 관절은 쓰지 않고, 앞뒤로 또렷했던 관절의 움직임을 이어 예측함 (보임 0.3 = 흐리게 그리고 계산에는 안 씀). 앞뒤가 너무 멀면 표시하지 않음 (보임 0) */
  function clean(raw, off, dt = 1 / 30) {
    off ||= () => [0, 0]; const n = raw.length, K = KEEP.length, P = raw.map((r, i) => { const o = off(i); return r ? r.pts.map(p => [p[0] - o[0], p[1] - o[1], p[2]]) : null; }), q = P.map(p => p ? 1 : 0);
    let prev = null; for (let i = 0; i < n; i++) { if (!P[i]) continue;
      if (prev) for (const g of [['sh', 'el', 'wr'], ['hip', 'kn', 'an', 'toe']]) {
        let a = 0, b = 0; for (const k of g) { const [l, r] = J[k]; a += dist(P[i][l], prev[l]) + dist(P[i][r], prev[r]); b += dist(P[i][l], prev[r]) + dist(P[i][r], prev[l]); }
        if (b < a * 0.6) for (const k of g) { const [l, r] = J[k];[P[i][l], P[i][r]] = [P[i][r], P[i][l]]; }
      }
      prev = P[i];
    }
    const idx = q.map((v, i) => v ? i : -1).filter(i => i >= 0), len = med(idx.map(i => bodyOf(P[i]).len)) || 1, hip = p => mid(p[7], p[8]);
    // 믿을 만한 관절 고르기: 또렷이 보이고, 뼈 길이가 갑자기 늘지 않고, 앞뒤 장면에서 혼자 튀지 않음
    const ok = P.map(p => p ? p.map(j => j[2] >= 0.5) : new Array(K).fill(false)), L = BONES.map(([a, b]) => med(idx.filter(i => ok[i][a] && ok[i][b]).map(i => dist(P[i][a], P[i][b]))));
    for (const i of idx) BONES.forEach(([a, b], z) => { if (z > 0 && a !== 7 && L[z] > 0 && dist(P[i][a], P[i][b]) > L[z] * 1.9 + len * 0.04) ok[i][b] = false; });
    const jump = []; for (const i of idx) for (let k = 0; k < K; k++) if (ok[i][k] && P[i - 1] && P[i + 1] && ok[i - 1][k] && ok[i + 1][k]) { const m = mid(P[i - 1][k], P[i + 1][k]), a = dist(P[i][k], m), b = dist(P[i - 1][k], P[i + 1][k]); if (a > len * 0.16 && a > b * 1.6) jump.push([i, k]); } jump.forEach(([i, k]) => { ok[i][k] = false; });
    const bent = []; for (const [a, b, c] of [[1, 3, 5], [2, 4, 6], [7, 9, 11], [8, 10, 12]]) { const an = i => P[i] && ok[i][a] && ok[i][b] && ok[i][c] ? angle(P[i][a], P[i][b], P[i][c]) : null; for (const i of idx) { const v = an(i); if (v != null && v < (b < 7 ? 28 : 32)) { bent.push([i, b, c]); continue; } /* 사람 관절이 접힐 수 없는 각도 */ const near2 = d => { for (let k = 1; k <= 2; k++) { const u = i + d * k >= 0 && i + d * k < n ? an(i + d * k) : null; if (u != null) return u; } return null; }, u = near2(-1), w = near2(1); if (v != null && u != null && w != null && Math.abs(v - u) > 45 && Math.abs(v - w) > 45 && Math.sign(v - u) === Math.sign(v - w)) bent.push([i, b, c]); } } bent.forEach(([i, b, c]) => { ok[i][b] = ok[i][c] = false; }); // 팔이나 다리가 한 장면만 확 꺾인 것
    // 두 점과 그 바깥의 빠르기로 매끈하게 잇기
    const curve = (get, a, b, i) => { const A = get(a), B = get(b), t = (i - a) / (b - a), w = b - a, lim = len * 0.5, va = get(a - 1) ? [0, 1].map(z => clamp((A[z] - get(a - 1)[z]) * w * 0.6, -lim, lim)) : [0, 0], vb = get(b + 1) ? [0, 1].map(z => clamp((get(b + 1)[z] - B[z]) * w * 0.6, -lim, lim)) : [0, 0], t2 = t * t, t3 = t2 * t; return [0, 1].map(z => { const D = B[z] - A[z], u = va[z] || D, v = vb[z] || D; return A[z] * (2 * t3 - 3 * t2 + 1) + u * (t3 - 2 * t2 + t) + B[z] * (3 * t2 - 2 * t3) + v * (t3 - t2); }); };
    const near = (f, i, d, far) => { for (let k = i + d; k >= 0 && k < n && Math.abs(k - i) * dt <= far; k += d) if (f(k)) return k; return null; }, C = P.map(p => p && hip(p)), solid = P.map((p, i) => !!p && (ok[i][7] || ok[i][8]) && ok[i].filter(Boolean).length >= 6);
    const mids = P.map((p, i) => { if (solid[i]) return C[i]; const a = near(k => solid[k], i, -1, 0.6), b = near(k => solid[k], i, 1, 0.6); return a != null && b != null && (b - a) * dt <= 0.8 ? curve(k => solid[k] ? C[k] : null, a, b, i) : p ? C[i] : null; });
    const S = P.map((p, i) => {
      if (!mids[i]) { const a = near(k => P[k], i, -1, 1e9), b = near(k => P[k], i, 1, 1e9), A = P[a ?? b], B = P[b ?? a], t = a == null || b == null ? 0 : (i - a) / (b - a); return A.map((v, k) => [v[0] + (B[k][0] - v[0]) * t, v[1] + (B[k][1] - v[1]) * t, 0]); } // 자리만 채우고 그리지 않음
      return new Array(K).fill(0).map((_, k) => {
        if (p && ok[i][k]) return p[k]; const good = z => ok[z]?.[k] && mids[z], a = near(good, i, -1, 0.5), b = near(good, i, 1, 0.5), get = z => good(z) ? [P[z][k][0] - mids[z][0], P[z][k][1] - mids[z][1]] : null;
        if (a != null && b != null && (b - a) * dt <= 0.7) { const c = curve(get, a, b, i); return [mids[i][0] + c[0], mids[i][1] + c[1], 0.3]; }
        if (p) return [p[k][0], p[k][1], p[k][2] < 0.2 ? 0 : 0.3]; const z = a ?? b, c = z != null && Math.abs(z - i) * dt < 0.15 ? get(z) : null; return c ? [mids[i][0] + c[0], mids[i][1] + c[1], 0.3] : [mids[i][0], mids[i][1], 0];
      });
    });
    const at = (i, k) => S[clamp(i, 0, n - 1)][k];
    return { q, pts: S.map((p, i) => { const o = off(i); return p.map((j, k) => { const m = c => med([at(i - 1, k)[c], j[c], at(i + 1, k)[c]]), hid = at(i - 1, k)[2] < 0.1 || at(i + 1, k)[2] < 0.1; return [(hid ? j[0] : j[0] * 0.5 + m(0) * 0.5) + o[0], (hid ? j[1] : j[1] * 0.5 + m(1) * 0.5) + o[1], j[2]]; }); }) };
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
    T = steady(T, hit);
    const n = T.pts.length, H = body(T), f = s => Math.round(s / T.dt), unsure = new Set(), lost = (a, b) => { let c = 0; a = clamp(a, 0, n - 1); b = clamp(b, a, n - 1); for (let i = a; i <= b; i++) c += !T.q[i]; return c / (b - a + 1); }, ev = { hit }, pk = peakOf(T, hit), dir = facing(T, hit, m);
    const jump = () => {
      let g1 = pk, g2 = pk;
      for (let i = Math.max(0, pk - f(0.6)); i <= pk; i++) if (footY(T.pts[i]) >= footY(T.pts[g1])) g1 = i;
      let a = pk; while (a > Math.max(0, pk - f(0.6)) && footY(T.pts[g1]) - footY(T.pts[a]) > H * 0.05) a--;
      for (let i = pk; i <= Math.min(n - 1, pk + f(0.6)); i++) if (footY(T.pts[i]) > footY(T.pts[g2])) g2 = i;
      let b = pk; while (b < Math.min(n - 1, pk + f(0.6)) && footY(T.pts[g2]) - footY(T.pts[b]) > H * 0.05) b++;
      if (pk - a < f(0.1)) { a = Math.max(0, pk - f(0.27)); unsure.add('takeoff'); } if (b - pk < f(0.1)) { b = Math.min(n - 1, pk + f(0.27)); unsure.add('land'); } // 발이 안 보였으면 대강의 자리만 보여 주고 꼭 확인받기 (확인 전에는 계산에 쓰지 않음)
      if (lost(a - f(0.07), pk) > 0.25) unsure.add('takeoff'); if (lost(pk, b + f(0.07)) > 0.25) unsure.add('land');
      return [a, b, Math.min(footY(T.pts[g1]), footY(T.pts[g2])) - footY(T.pts[pk])];
    };
    if (m === 'spike' || m === 'block') { const [a, b] = jump(); ev.takeoff = Math.min(a, Math.max(0, hit - 2)); ev.land = Math.max(b, Math.min(n - 1, hit + 1)); if (hit - ev.takeoff < f(0.12) || (ev.land - ev.takeoff) * T.dt > 1) unsure.add('takeoff'); } // 사람 점프로 보기 어려운 간격이면 확인 전에는 쓰지 않음
    if (m === 'serve') { const [a, b, up] = jump(); if (up > H * 0.12) { ev.takeoff = Math.min(a, hit); ev.land = Math.max(b, hit); } }
    if (m === 'spike' || m === 'serve') {
      const arm = hitArm(T, hit), from = ev.takeoff != null && ev.takeoff < hit ? ev.takeoff : Math.max(0, hit - f(0.6)); let c = from, bv = -1e9;
      for (let i = from; i < hit; i++) { const p = T.pts[i], v = (p[J.sh[arm]][0] - p[J.wr[arm]][0]) * dir - Math.max(0, p[J.wr[arm]][1] - p[J.hip[arm]][1]); if (v > bv) { bv = v; c = i; } }
      ev.cock = c; if (!T.q[c] || unsure.has('takeoff') || lost(from, hit) > 0.4) unsure.add('cock');
    }
    if (m === 'spike') { // 출발: 가장 빠르게 달린 때에서 거슬러 올라가 거의 멈춰 있던 때
      const w = Math.max(1, f(0.12)), sp = i => i - w < 0 ? 0 : Math.abs(hipOf(T.pts[i])[0] - hipOf(T.pts[i - w])[0]) / (w * T.dt) / H; let i = Math.max(0, ev.takeoff - f(0.9));
      for (let j = i; j <= ev.takeoff; j++) if (sp(j) > sp(i)) i = j;
      const top = sp(i); while (i > w && sp(i) > Math.max(0.25, top * 0.25)) i--;
      ev.start = Math.max(0, Math.min(i <= w ? 0 : i, ev.takeoff)); if (i <= w || unsure.has('takeoff') || lost(ev.start - w, ev.takeoff) > 0.2) unsure.add('start');
    }
    if (['toss', 'over', 'under', 'block'].includes(m)) ev.ready = Math.max(0, (ev.takeoff ?? hit) - f(0.35));
    if (['toss', 'over', 'under', 'serve'].includes(m)) ev.follow = Math.min(n - 1, hit + f(0.3));
    return { ev, unsure: new Set([...unsure].filter(k => ev[k] != null)) };
  }

  /* ---------- 공 궤적 (assets/ball.js) ---------- */
  // 저장된 장면에서 공 후보 찾기 (1초에 30장이면 충분)
  const fresh = (s, i) => !s.key || s.key[i] === i; // 앞 장면과 같은 그림이 되풀이된 것이 아닌, 새 그림인지
  async function ballLook(shots, t, dt, onp, alive) {
    const B = window.SvBall, asp = shots.h / shots.w, F = [], G = [], I = []; await camOf(shots, null, alive); if (!alive()) return null;
    for (let i = 0; i < t.length; i++) if (fresh(shots, i) && (!I.length || t[i] - t[I[I.length - 1]] > 0.024)) I.push(i); if (I.length < 9) return null; // 1초 30장 간격에 맞춰 배운 모델
    for (const [z, i] of I.entries()) { if (!alive()) return null; const img = await pic(shots, i); G.push(B.gray(img, asp)); img.close?.(); F.push({ t: t[i], c: [] }); if (z % 6 === 0) { onp?.(z / I.length * 0.4); await tick(); } }
    const c = await B.find(G, asp, v => onp?.(0.4 + v * 0.6), alive); if (!c) return null; F.forEach((f, i) => f.c = c[i]); return airOf(F, asp, shots.cam && I.map(i => shots.cam[i]));
  }
  // 공 후보를 카메라가 움직인 만큼 빼서 옮김. cam: F와 같은 순서. air.off(t): 그 시각에 카메라가 옮겨 간 만큼 (긴 쪽 1000)
  function airOf(F, asp, cam) {
    const M = Math.max(1, asp), at = t => { if (!cam) return [0, 0]; let i = 0; while (i < F.length - 2 && F[i + 1].t <= t) i++; const a = F[i], b = F[i + 1] || a, u = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0; return [0, 1].map(k => (cam[i][k] + ((cam[i + 1] || cam[i])[k] - cam[i][k]) * u) * 1000); };
    if (cam) F.forEach((f, i) => { f.keep = f.c.filter(c => { let n = 0, mv = 0; for (let j = Math.max(0, i - 8); j <= Math.min(F.length - 1, i + 8); j++) if (j !== i && F[j].c.some(q => Math.hypot(q[1] - c[1], (q[2] - c[2]) * asp) < 0.012)) { n++; mv = Math.max(mv, Math.hypot(cam[i][0] - cam[j][0], cam[i][1] - cam[j][1])); } return !(n >= 4 && mv > 0.03); }); }); // 카메라가 도는데 화면 제자리에 있는 것은 얹은 글자나 그림
    return { asp, off: at, F: cam ? F.map((f, i) => ({ t: f.t, c: f.keep.map(c => [c[0], c[1] - cam[i][0] * M, c[2] - cam[i][1] * M / asp]) })) : F };
  }
  // 고른 사람이 친 공을 골라 장면마다 위치로. 결과를 T.fl 에 둠
  // 맞은 뒤 0.5초를 맞은 자리 둘레만 크게 보며 공을 한 번 더 찾음
  async function lookAfter(shots, T, h, O, k, alive) {
    const B = window.SvBall, n = T.t.length, i0 = clamp(Math.round((h.t - T.t[0]) / T.dt), 0, n - 1), st = Math.max(1, Math.round(1 / 30 / T.dt)), a = Math.max(0, i0 - 2 * st), b = Math.min(n - 1, i0 + Math.round(0.5 / T.dt)), Q = [], M = Math.max(shots.w, shots.h);
    const o0 = O(h.t), hx = (h.x + o0[0]) / k, hy = (h.y + o0[1]) / k, w = M * 0.62, x0 = hx - w / 2, y0 = hy - w * 9 / 32 + w * 0.06;
    const U = []; for (let i = 0; i <= b; i++) if (fresh(shots, i)) U.push(i); const near = U.filter(i => i >= a), ph2 = near.length > 1 && (near[near.length - 1] - near[0]) * T.dt / (near.length - 1) < 0.024 ? 2 : 1;
    for (let ph = 0; ph < ph2; ph++) { // 1초에 60장이면 홀수, 짝수 장면으로 나눠 봄 (공 찾기는 30장 간격에 맞춰 배운 모델)
      const W = U.filter((_, z) => z % ph2 === ph), I = W.filter(i => i >= a), G = []; for (const i of W.filter(i => i < a).reverse()) { if (I.length >= 9) break; I.unshift(i); } if (I.length < 9) continue;
      for (const i of I) { if (!alive()) return Q; const img = await pic(shots, i); G.push(B.grayPart(img, x0, y0, w)); img.close?.(); }
      const c = await B.find(G, 9 / 16, null, alive); if (!c) return Q;
      c.forEach((L, j) => { const t = T.t[I[j]], o = O(t); for (const q of L) Q.push({ t, s: q[0], x: (x0 + q[1] * w) * k - o[0], y: (y0 + q[2] * w * 9 / 16) * k - o[1] }); });
    }
    return Q;
  }
  async function flight(T, air, m, hit, shots, alive = () => true) { // 궤적은 고른 사람의 키를 자로 삼아 '공답게 떨어지는 것'만 남김 (키 1.7m에 중력 9.81)
    const B = window.SvBall, k = 1000 / Math.max(shots.w, shots.h), H = body(T), near = t => clamp(Math.round((t - T.t[0]) / T.dt), 0, T.t.length - 1), O = air.off || (() => [0, 0]), sc = (p, t) => { if (!p) return p; const o = O(t); return [(p[0] + o[0]) / k, (p[1] + o[1]) / k, p[2] ?? 1]; }; // O: 카메라가 옮겨 간 만큼. 궤적은 이것을 빼고 셈한 뒤 화면 자리로 되돌림
    const c = B.choose(B.arcs(air.F, air.asp, H * k * 5.8), T.t[hit], t => { const p = T.pts[near(t)], o = O(t); return [[p[5][0] * k - o[0], p[5][1] * k - o[1]], [p[6][0] * k - o[0], p[6][1] * k - o[1]]]; }, H * k, m); if (!c) return null;
    if (c.hit && !c.hit.to && m !== 'block') try { // 맞은 뒤 공이 안 이어졌으면 자세히 다시 봄
      const Q = await lookAfter(shots, T, c.hit, O, k, alive); for (const f of air.F) if (f.t > c.hit.t - 0.05 && f.t < c.hit.t + 0.5) for (const q of f.c) { const M = Math.max(1, air.asp); Q.push({ t: f.t, s: q[0], x: q[1] * 1000 / M, y: q[2] * 1000 / M * air.asp }); }
      if (window.__q) window.__q = { hit: { ...c.hit, from: null }, Q, g: H * k * 5.8 };
      B.after(c, Q, H * k * 5.8, Math.max(1 / 30, T.dt), m);
    } catch (e) { console.warn('맞은 뒤 공 찾기 안 됨', e); }
    const fl = { p: T.t.map(t => sc(c.at(t), t)) }; if (fl.p.filter(Boolean).length < 4) return null;
    const h = c.hit; if (h && m !== 'block') {
      fl.hit = near(h.t); fl.ball = (fl.p[fl.hit] || sc([h.x, h.y], h.t)).slice(0, 2);
      if (m === 'spike' || m === 'serve') { const i = c.chain.indexOf(h.from), a = i > 0 ? c.cut[i - 1] : h.from.a; if ((i > 0 || a > T.t[0] + 0.08) && h.from.f.vel(a)[1] < -120 && h.t - a > 0.2) fl.toss = near(a); }
      else if (h.v && h.v[1] < 0) {
        fl.deg = Math.atan2(-h.v[1], Math.abs(h.v[0])) * 180 / Math.PI; const top = h.t - h.v[1] / h.to.f.g, p = T.pts[fl.hit];
        if (h.to.f.g > 300 && top < h.to.b + 0.15 && p[0][2] >= 0.5) fl.up = (p[0][1] - H * 0.09 - (h.to.f.at(top)[1] + O(h.t)[1]) / k) / H;
      }
    }
    return fl;
  }
  async function addFlight(o, shots, base, T, bd, alive) { // 공을 못 찾아도 분석은 그대로 이어 감
    if (!window.SvBall) return;
    try {
      if (!base.air) {
        const S = o.scan, a = T.t[0], b = T.t[T.t.length - 1]; const ts = S ? S.all.filter(t => t > a - 0.06 && t < b + 0.06) : [], holes = ts.filter((t, i) => i && t - ts[i - 1] > 0.05).length; // 재생하며 볼 때 빠진 장면이 있으면 담아 둔 장면으로 다시 찾음
        if (S && S.from <= a + 0.05 && S.to >= b - 0.05 && holes <= ts.length * 0.03) base.air = S.air;
        else { const pr = progress(bd, '공을 따라가고 있어요', '공이 날아간 길과 맞은 순간을 찾아요.'); let on = true; base.air = await Promise.race([ballLook(shots, T.t, T.dt, pr, () => on && alive()), new Promise(r => setTimeout(() => { on = false; r(null); }, 60000))]); }
      }
      if (base.air) T.fl = await flight(T, base.air, o.motion, base.kept?.hit ?? base.hit, shots, alive);
    } catch (e) { console.warn('공 궤적 찾기 안 됨', e); }
  }
  // 공 보기 방법: all 궤적 전체보기, tail 공 잔상 보기, off 끄기 (기기에 기억)
  const ballView = { get: () => { try { return { 0: 'off', 2: 'tail' }[localStorage.getItem('sv_ball')] || 'all'; } catch { return 'all'; } }, set: v => { try { localStorage.setItem('sv_ball', { off: '0', all: '1', tail: '2' }[v]); } catch { /* 저장 안 돼도 이번에는 바뀜 */ } } };
  function drawTail(x, P, i, k, len) { // 공이 막 지나온 자리만. 뒤로 갈수록 가늘고 흐려지다 사라짐. 늦게 시작하는 선을 겹쳐 그려 앞쪽이 진해짐
    x.lineCap = x.lineJoin = 'round'; const N = 9;
    for (const [c, w0, w1] of [['rgba(6,18,42,.1)', 4, 11], ['rgba(127,227,255,.26)', 1.6, 7]]) for (let q = 0; q < N; q++) {
      x.beginPath(); let on = false; for (let j = Math.max(0, Math.round(i - len * (1 - q / N))); j <= i; j++) { const p = P[j]; if (!p) { on = false; continue; } on ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); on = true; }
      x.strokeStyle = c; x.lineWidth = (w0 + (w1 - w0) * q / (N - 1)) * k; x.stroke();
    }
    const p = P[i]; if (p) { x.beginPath(); x.arc(p[0], p[1], 9 * k, 0, 7); x.strokeStyle = '#E8FBFF'; x.lineWidth = 2.4 * k; x.stroke(); }
  }
  function drawFlight(x, P, i, k) { // 지나온 길은 진하게, 앞으로 갈 길은 흐리게
    const line = (a, b, c, w, dash) => { x.beginPath(); let on = false; for (let j = a; j <= b; j++) { const p = P[j]; if (!p) { on = false; continue; } on ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); on = true; } x.setLineDash(dash || []); x.strokeStyle = c; x.lineWidth = w * k; x.stroke(); x.setLineDash([]); };
    x.lineCap = x.lineJoin = 'round'; line(i, P.length - 1, 'rgba(6,18,42,.45)', 5, [5 * k, 7 * k]); line(i, P.length - 1, 'rgba(160,236,255,.9)', 2.4, [5 * k, 7 * k]); line(0, i, 'rgba(6,18,42,.5)', 6); line(0, i, '#7FE3FF', 3);
    const p = P[i]; if (p) { x.beginPath(); x.arc(p[0], p[1], 9 * k, 0, 7); x.strokeStyle = 'rgba(6,18,42,.6)'; x.lineWidth = 5 * k; x.stroke(); x.strokeStyle = '#7FE3FF'; x.lineWidth = 2.6 * k; x.stroke(); }
  }
  // 영상을 한 번 재생하며 공만 먼저 따라가 '공이 맞는 순간'을 미리 찾음
  async function scan(blob, motion, alive) {
    const B = window.SvBall; if (!B || !('VideoFrame' in window) || !HTMLVideoElement.prototype.requestVideoFrameCallback) return null;
    const loaded = B.load(), host = document.createElement('div'); loaded.catch(() => {}); host.style.cssText = 'position:absolute;left:0;top:0'; root.appendChild(host); let v;
    try {
      v = await openVideo(blob, host, true); const len = 12, from = Math.max(0, v._dur / 2 - len / 2), to = Math.min(v._dur, from + len), asp = v.videoHeight / v.videoWidth, F = [], G = [], C = B.camera(asp); if (from) await seek(v, from);
      await new Promise((res, rej) => {
        const rate = to - from < 4 ? 0.5 : to - from < 8 ? 0.75 : 1; v.playbackRate = rate; // 짧은 영상은 천천히 재생해 빠지는 장면 없이
        const end = setTimeout(res, (to - from) / rate * 1600 + 3000), fin = () => { clearTimeout(end); res(); };
        const cb = () => { if (!alive()) return fin(); let t; try { const f = new VideoFrame(v); t = f.timestamp / 1e6; if (!F.length || t - F[F.length - 1].t > 0.024) { G.push(B.gray(f, asp)); C.add(B.camGray(f, asp)); F.push({ t, c: [] }); } f.close(); } catch (e) { clearTimeout(end); return rej(e); } if (t >= to) return fin(); v.requestVideoFrameCallback(cb); };
        v.requestVideoFrameCallback(cb); v.onended = fin; v.play().catch(rej);
      });
      v.pause(); if (!alive() || F.length < 12) return null; await loaded; const cam = C.done(), U = F.map((_, i) => i).filter(i => cam.key[i] === i), F2 = U.map(i => F[i]); if (U.length < 12) return null; const c = await B.find(U.map(i => G[i]), asp, null, alive); if (!c) return null; F2.forEach((f, i) => f.c = c[i]);
      const air = airOf(F2, asp, U.map(i => cam[i])), arcs = B.arcs(air.F, asp); return { air, from: F[0].t, to: F[F.length - 1].t, all: F.map(f => f.t), hits: B.hits(arcs, motion, v._dur || 1e9) };
    } catch (e) { console.warn('공 미리 찾기 안 됨', e); return null; } finally { if (v) { URL.revokeObjectURL(v._url); v.removeAttribute('src'); } host.remove(); }
  }

  /* ---------- 숫자 계산 (안 보인 관절은 계산하지 않음) ---------- */
  // 높이 재기. 1) 네트를 자로: 네트 위끝과 바닥(도약 전 본인 발 위치, 또는 직접 짚은 곳) 사이가 200 또는 230cm  2) 키를 자로: 화면 속 몸 크기와 도약 전 발 위치
  const netFit = (T, mk) => mk.net && mk.net.length === 2 && mk.netH ? body(T) * mk.netH / (mk.net[1][1] - mk.net[0][1]) : null; // 네트 기준으로 본 몸 크기(cm)
  const fitOk = (v, tall) => tall ? Math.abs(v / tall - 1) < 0.12 : v > 145 && v < 200; // 저장된 키와 많이 다르거나 사람 키로 보기 어려우면 네트가 사람보다 훨씬 멀거나 가까운 것
  function groundOf(T, i) { // 도약 직전 본인 발 높이 = 바닥
    if (i == null) return null; const ys = [];
    for (let j = Math.max(0, i - Math.round(0.2 / T.dt)); j <= i; j++) if (T.q[j]) ys.push(footY(T.pts[j]));
    return ys.length ? med(ys) : null;
  }
  function reachOf(T, ev, mk) {
    const pt = mk.tip || mk.ball || mk.hand, fit = netFit(T, mk); if (!pt) return null;
    if (fit && fitOk(fit, mk.tall)) { const [a, b] = mk.net; return { by: 'net', cm: mk.netH + (a[1] - pt[1]) * mk.netH / (b[1] - a[1]) }; }
    const gy = mk.tall ? groundOf(T, ev.takeoff) : null;
    return gy == null ? null : { by: 'tall', gy, tall: mk.tall, cm: (gy - pt[1]) * mk.tall / body(T) };
  }
  function reachOk(T, ev, mk) { // 높이를 재고, 사람이 닿기 어려운 값이면 빼기
    mk.odd = false; mk.reach = reachOf(T, ev, mk); if (!mk.reach) return mk;
    const h = mk.reach.by === 'net' ? netFit(T, mk) : mk.tall; if (mk.reach.cm > h * 1.35 + 80 || mk.reach.cm < h * 0.95) { mk.reach = null; mk.odd = true; }
    return mk;
  }
  function handOf(T, m, i) { // 누르지 않아도 되게 손 위치 어림: 블로킹은 손끝, 스파이크는 공이 닿는 손바닥. 손이 또렷이 얼굴 위로 보일 때만
    const r = m === 'block' ? 0.1 : 0.035, k = m === 'block' ? 0.74 : 0.6; // 그 장면을 놓쳤으면 바로 옆 장면에서 (블로킹 최고점은 천천히 움직여 조금 더 넓게)
    for (const d of [0, -1, 1, -2, 2, -3, 3]) {
      const j = i + d; if (Math.abs(d) * T.dt > r || !T.q[j]) continue;
      const p = T.pts[j], a = m === 'block' ? armAt(p) : hitArm(T, j), w = p[J.wr[a]], e = p[J.el[a]];
      if (w[2] >= 0.5 && e[2] >= 0.5 && w[1] < p[0][1] && w[1] < e[1]) return [w[0] + (w[0] - e[0]) * k, w[1] + (w[1] - e[1]) * k];
    }
    return null;
  }
  const nearSeen = (T, i) => { const r = Math.floor(0.051 / T.dt); for (let d = 0; d <= r; d++) if (T.q[i - d] || T.q[i + d]) return true; return false; }; // 그 장면이나 0.05초 안에 몸이 보였는지 (어깨 위치는 그 사이 거의 같음)
  function measure(T, m, ev, mk) {
    T = steady(T, ev.hit);
    const ball = mk.ball;
    const M = {}, H = body(T), hit = ev.hit, dir = facing(T, hit, m), t = k => T.t[ev[k]], f = s => Math.round(s / T.dt);
    const ok = (i, js) => T.q[i] && js.every(k => T.pts[i][k][2] >= 0.5);
    const ang = (i, js) => ok(i, js) ? angle(...js.map(k => T.pts[i][k])) : null;
    const elb = (i, a) => ang(i, [J.sh[a], J.el[a], J.wr[a]]), kne = (i, a) => ang(i, [J.hip[a], J.kn[a], J.an[a]]);
    const avg = a => { a = a.filter(v => v != null); return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null; };
    const put = (k, v) => { if (v != null && isFinite(v)) M[k] = Math.round(v * 1000) / 1000; };
    if (m === 'spike' || m === 'block') { const r = mk.reach; if (r && r.cm > 140 && r.cm < 360) { put('reach_cm', r.cm); if (mk.netH) put('net_cm', mk.netH); } }
    const arm = hitArm(T, hit);
    if (m === 'spike' || m === 'serve') {
      put('hit_elbow', elb(hit, arm));
      if (ev.cock != null && ok(ev.cock, [J.sh[arm], J.wr[arm]])) { const p = T.pts[ev.cock]; put('arm_back', (p[J.sh[arm]][0] - p[J.wr[arm]][0]) * dir / H); }
      if (ball && nearSeen(T, hit)) put('ball_front', (ball[0] - shOf(T.pts[hit])[0]) * dir / H);
    } else put('hit_elbow', avg([elb(hit, 0), elb(hit, 1)]));
    if (['toss', 'over', 'under'].includes(m) && T.fl && Math.abs((T.fl.hit ?? -9) - hit) * T.dt < 0.1) { if (T.fl.up > 0 && T.fl.up < 5) put('ball_up', T.fl.up); if (T.fl.deg != null) put('ball_deg', T.fl.deg); }
    if (ev.takeoff != null && ev.land != null) {
      const air = t('land') - t('takeoff');
      if (air > 0.15 && air < 0.82) { put('airtime', air); put('jump_v', 9.81 * air / 2); put('jump_cm', 9.81 * air * air / 8 * 100); }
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
      const v = Math.min(p[a][2], p[b][2]); if (v < 0.1) continue; // 어디 있는지 모르는 관절은 그리지 않음
      const hot = arm != null && ((a === J.sh[arm] && b === J.el[arm]) || (a === J.el[arm] && b === J.wr[arm])), low = !seen || v < 0.5; // low: 가려져서 앞뒤 움직임으로 예측한 관절
      x.beginPath(); x.moveTo(p[a][0], p[a][1]); x.lineTo(p[b][0], p[b][1]);
      x.strokeStyle = 'rgba(6,18,42,.55)'; x.lineWidth = (hot ? 6.5 : 5) * k; if (!low) x.stroke();
      x.strokeStyle = low ? (hot ? 'rgba(248,190,52,.4)' : 'rgba(255,255,255,.35)') : hot ? '#F8BE34' : '#fff'; x.lineWidth = (hot ? 4 : 2.6) * k; x.stroke();
    }
    for (let i = 1; i < 13; i++) if (p[i][2] >= 0.1) { x.beginPath(); x.arc(p[i][0], p[i][1], 3 * k, 0, 7); x.fillStyle = p[i][2] < 0.5 || !seen ? 'rgba(255,255,255,.35)' : '#fff'; x.fill(); }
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
  .mz h2,.mz p{word-break:keep-all}.mz h2{font-size:18px;font-weight:700;line-height:1.4;margin:0 0 4px}.mz p{margin:0;font-size:14px;line-height:1.55;color:#C9D3E8}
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
  .mz .cap{position:absolute;left:8px;right:8px;bottom:8px;padding:7px 11px 8px;border-radius:11px;background:rgba(5,14,33,.66);pointer-events:none;opacity:0;transition:opacity .18s}.mz .cap.up{bottom:auto;top:8px}.mz .cap.on{opacity:1}.mz .cap p{color:#fff;font-size:14.5px;font-weight:600;line-height:1.4;word-break:keep-all;text-wrap:balance}.mz .cap b{color:#F8BE34;margin-right:6px}
  @media (prefers-reduced-motion:reduce){.mz .cap{transition:none}}
  .mz .nums{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:8px 0}.mz .num{border:1px solid rgba(255,255,255,.16);border-radius:14px;padding:11px 13px}.mz .num span{display:block;font-size:13px;color:#C9D3E8}.mz .num b{font-size:18px;font-weight:700;word-break:keep-all}.mz .num small{display:block;font-size:12.5px;color:#9FB0D0;margin-top:1px}
  .mz details{border-top:1px solid rgba(255,255,255,.16);margin-top:12px}.mz summary{min-height:48px;display:flex;align-items:center;font-weight:700;font-size:15px;cursor:pointer}.mz details li{font-size:14.5px;line-height:1.6;margin:0 0 6px 18px;list-style:disc}.mz details h3{font-size:13px;color:#F8BE34;margin:8px 0 4px}
  .mz .note{font-size:13px;color:#9FB0D0;margin-top:12px}.mz .cmp{border-radius:14px;background:rgba(248,190,52,.13);padding:12px 14px;margin:8px 0;font-size:14.5px;line-height:1.55;color:#fff}
  .mz .tlb{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:15px;font-weight:700}.mz .tlb input{width:84px;height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.35);background:#fff;color:#0B2A5E;font-size:16px;font-weight:700;text-align:center}.mz .tb.on{background:#fff;color:#0B2A5E}
  .mz .mor{margin-top:4px}.mz .num.new{border-color:#F8BE34;background:rgba(248,190,52,.14)}
  .mz .mis{border-top:1px solid rgba(255,255,255,.16);margin-top:14px;padding-top:14px}.mz .mis h3{font-size:16px;font-weight:700;margin:0 0 2px}.mz .mi{display:flex;align-items:center;gap:12px;border:1.5px dashed rgba(255,255,255,.28);border-radius:14px;padding:12px 12px 12px 14px;margin-top:8px}.mz .mi>div{flex:1;min-width:0}.mz .mi b{font-size:15.5px}.mz .mi .it{flex:none;height:auto;min-height:48px;padding:6px 12px;line-height:1.3;background:#F8BE34;border-color:#F8BE34;color:#0B2A5E}.mz .mx{margin-top:10px;font-size:13px;color:#9FB0D0}
  .mz .seg{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:13px;background:rgba(255,255,255,.1);margin-top:12px}.mz .seg button{min-height:42px;border:0;border-radius:10px;background:none;color:#C9D3E8;font-size:14.5px;font-weight:700}.mz .seg.bl{grid-template-columns:1.2fr 1.2fr .8fr}.mz .seg.bl button{font-size:14px;padding:0 4px}.mz .seg button:disabled{opacity:.5}.mz .seg [aria-checked=true]{background:#fff;color:#0B2A5E}.mz .mk{margin-top:14px}.mz .mk span{color:#9FB0D0}.mz .mk .chips{margin-top:6px}.mz .clr{color:#FFB4A8;border-color:rgba(255,180,168,.5)}
  .mz .ld{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);text-align:center;font-size:14.5px;font-weight:600;color:#fff}
  .mz .tline{display:block;width:calc(100% - 104px);height:6px;margin:0 52px;border-radius:3px;image-rendering:pixelated}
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
  let onClose = null;
  function close() {
    live++; if (!root) return; const f = onClose; onClose = null; if (f) setTimeout(f, 0);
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
  const tallOk = v => v >= 130 && v <= 220;
  async function loadTall() {
    const r = await motionApi('prefs', {}); if (!r.ok || r.tall) return r;
    let v = 0; try { v = Math.round(+localStorage.getItem('sv_tall')); } catch { /* 없음 */ }
    if (!tallOk(v)) return r;
    const w = await motionApi('prefs', { tall: v }); if (w.ok) try { localStorage.removeItem('sv_tall'); } catch { /* 지우지 못해도 계속 */ }
    return { ok: true, tall: v };
  }
  async function open(o) {
    const mo = MO[o.motion]; if (!mo) return;
    const bd = shell('동작 정밀분석'); onClose = o.onClose || null; o.prefs = loadTall(); const my = live, alive = () => my === live;
    bd.innerHTML = '<h2>영상을 여는 중이에요</h2><p>처음 한 번은 분석 도구(약 25MB)를 받느라 조금 걸려요. 와이파이를 권해요.</p>';
    let lm, v; const mP = loadModel(); mP.catch(() => {});
    if (typeof o.blob === 'function') { // 성장 기록에 저장된 영상으로 분석할 때
      try { o.blob = await o.blob(); } catch (e) { console.error(e); return alive() && errorView(bd, '저장된 영상을 불러오지 못했어요. 잠시 후 다시 해 보세요.', () => open(o)); }
      if (!alive()) return;
    }
    try { v = await openVideo(o.blob, root); } catch (e) { return alive() && errorView(bd, e.message); }
    if (!alive()) return;
    bd.innerHTML = `<h2>${mo.hit}으로 옮겨 주세요</h2><p class="bh">막대로 대강 맞춘 뒤 화살표로 한 장면씩 맞추면 돼요.</p>
      <div class="stage"><canvas></canvas></div>
      <div class="ctl"><button class="sq" data-d="-1" type="button" aria-label="한 장면 앞으로">◀</button><input type="range" min="0" max="1000" value="500" aria-label="영상 위치"><button class="sq" data-d="1" type="button" aria-label="한 장면 뒤로">▶</button></div>
      <p class="bf" aria-live="polite" style="margin-top:8px"></p><div class="chips bc" style="display:none"></div>
      <button class="go" type="button">이 순간이에요</button><p class="note">옆에서, 온몸이 나오게, 다른 사람과 겹치지 않게 찍은 영상이 가장 정확해요. 공과 토스하는 사람까지 나오면 타이밍도 볼 수 있어요.${mo.tap && mo.tap.includes('net') ? ' 높이는 네트 기둥 쪽에서 네트와 나란히 보고 찍을 때 가장 정확해요.' : ''}</p>`;
    const cv = bd.querySelector('canvas'), x = cv.getContext('2d'), sl = bd.querySelector('input'), go = bd.querySelector('.go');
    const k = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight)); cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
    let cur = v._dur / 2, busy = false, want = null;
    const show = async t => {
      want = clamp(t, 0, v._dur - 0.02); if (busy) return; busy = true;
      while (want != null) { const w = want; want = null; await seek(v, w); cur = w; if (!alive()) return; x.drawImage(v, 0, 0, cv.width, cv.height); }
      busy = false; sl.value = cur / v._dur * 1000;
    };
    let moved = false, scanning = true; const jump = t => show(Math.round(t * v._fps) / v._fps + 0.3 / v._fps);
    sl.oninput = () => { moved = true; show(sl.value / 1000 * v._dur); };
    bd.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { moved = true; show((want ?? cur) + b.dataset.d / v._fps); });
    if (window.SvBall && o.motion !== 'block') (async () => { // 공을 먼저 따라가 맞는 순간을 골라 줌. 기다리지 않아도 됨
      const bf = bd.querySelector('.bf'), bc = bd.querySelector('.bc'); bf.textContent = '공이 맞는 순간을 찾는 중이에요… 기다리지 않고 직접 맞춰도 돼요.';
      const S = await scan(o.blob, o.motion, () => scanning && alive()); if (!scanning || !alive() || !bd.contains(bf)) return; o.scan = S;
      const hs = []; for (const h of S?.hits || []) if (hs.length < 4 && hs.every(q => Math.abs(q.t - h.t) > 0.25)) hs.push(h);
      if (!hs.length) { bf.textContent = S ? '공이 맞는 순간은 찾지 못했어요. 직접 맞춰 주세요.' : ''; return; }
      bf.textContent = hs.length > 1 ? '공이 맞는 순간을 여러 곳 찾았어요. 본인 순간을 골라 주세요.' : moved ? '공이 맞는 순간을 찾았어요. 누르면 그 장면으로 가요.' : '공이 맞는 순간을 찾아 맞춰 두었어요. 맞으면 아래 버튼을 눌러 주세요.';
      if (hs.length > 1 || moved) { bc.style.display = ''; bc.innerHTML = hs.map((h, i) => [h, i]).sort((a, b) => a[0].t - b[0].t).map(([h, i]) => `<button class="chip2" type="button" data-h="${i}">${h.t.toFixed(1)}초</button>`).join(''); bc.querySelectorAll('button').forEach(b => b.onclick = () => { moved = true; jump(hs[b.dataset.h].t); }); }
      if (!moved) jump(hs[0].t);
    })();
    const guard = p => p.catch(e => { console.error(e); if (alive()) errorView(bd, '분석 중 문제가 생겼어요. 인터넷 연결을 확인하고 다시 해 보세요.', () => open(o)); });
    go.onclick = () => guard((async () => {
      scanning = false; go.disabled = true;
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
  function person(o, mo, bd, lm, shots, base, anchors, alive, back, mode) {
    const again = !!base.T, n = shots.blobs.length;
    bd.innerHTML = `<h2>${again ? '본인을 다시 짚어 주세요' : '분석할 사람의 몸통을 톡 눌러 주세요'}</h2><p>${again ? '놓친 곳이나 다른 사람으로 바뀐 장면에서 본인을 고르면, 그 부분만 고치고 잘 따라간 곳은 그대로 둬요.' : '혼자 잘 보이는 장면에서 한 번 고르면, 나머지 장면은 앱이 따라가요.'}</p>
      <div class="seg" role="radiogroup" aria-label="고르는 방법"><button type="button" role="radio" data-w="tap">톡 눌러 고르기</button><button type="button" role="radio" data-w="box">네모로 감싸기</button></div>
      <div class="stage"><canvas></canvas></div>
      <div class="ctl"><button class="sq" data-d="-1" type="button" aria-label="한 장면 앞으로">◀</button><input type="range" min="0" max="${n - 1}" aria-label="장면"><button class="sq" data-d="1" type="button" aria-label="한 장면 뒤로">▶</button></div>
      <canvas class="tline" width="${n}" height="1" aria-hidden="true"></canvas><p class="now" style="min-height:22px;margin-top:6px;color:#fff;font-weight:600"></p>
      <p class="st" aria-live="polite" style="min-height:22px;margin-top:2px"></p>
      <button class="gh only" type="button" style="display:none">뼈대선이 틀려요 · 네모만 쓰기</button><button class="gh del" type="button" style="display:none"><i class="fa-solid fa-eraser" style="margin-right:7px"></i>이 장면에 찍은 것 지우기</button>
      <div class="mk" style="display:none"><p>찍은 장면 <span>(누르면 그 장면으로 가요)</span></p><div class="chips"></div></div>
      <button class="go" type="button" disabled>${again ? '이대로 다시 분석하기' : '이 사람으로 분석하기'}</button>${back ? '<button class="gh bk2" type="button">그냥 돌아가기</button>' : ''}`;
    const $ = q => bd.querySelector(q), cv = $('.stage canvas'), x = cv.getContext('2d'), sl = $('.ctl input'), st = $('.st'), go = $('.go'), hitAt = base.kept?.hit ?? base.hit, A = { ...anchors }, P = base.raw ? [...base.raw] : again ? base.T.pts.map((p, i) => base.T.q[i] ? bodyOf(p) : null) : new Array(n).fill(null); shots.dt = base.dt; shots.hit = hitAt; const C = chaser(lm, shots, P, A);
    cv.width = shots.w; cv.height = shots.h; let cur = again ? (base.T.q[hitAt] ? gapOf(base.T.q) ?? hitAt : hitAt) : 0, tok = 0, touched = false, crowd = null, way = 'tap', from = null, drag = null, busy = false;
    const scale = () => cv.width / (cv.getBoundingClientRect().width || cv.width), marks = () => Object.keys(A).map(Number).sort((p, q) => p - q);
    const rect = (b, on) => { const k = scale(); x.setLineDash([7 * k, 5 * k]); x.lineWidth = 2.5 * k; x.strokeStyle = on ? '#F8BE34' : '#5EE0B5'; x.strokeRect(b.x, b.y, b.w, b.h); x.setLineDash([]); };
    let shown = null, shownAt = -1, changed = false, full = again, finishing = null, turn = 0, line = Promise.resolve();
    // 고른 사람을 바로 따라가며 보여 줌. 표시가 바뀌면 멈췄다가 남은 일만 이어서 함
    const halt = async () => { turn++; await line; await conf(lm, 0.3); };
    const follow = () => {
      const my = ++turn, prev = line; changed = true; full = false; now();
      return line = (async () => {
        await prev; if (my !== turn) return; if (!marks().length && !P.some(Boolean)) { ui(); return paint(); }
        const ok = await C.work(() => my === turn && alive() && (finishing || bd.contains(cv)), i => { if (finishing) return finishing(C.done() / Math.max(1, C.done() + C.left())); now(); if (i === cur) paint(); });
        if (ok && my === turn) { full = true; await conf(lm, 0.3); if (!finishing) { ui(); paint(); } }
      })().catch(e => { console.error(e); });
    };
    const losts = () => { const r = []; let a = -1; for (let i = 0; i <= n; i++) if (i < n && !P[i] && !A[i]) { if (a < 0) a = i; } else if (a >= 0) { if ((i - a) * base.dt > 0.12) r.push(a); a = -1; } return r; };
    const now = () => {
      const el = $('.now'), any = marks().length || P.some(Boolean); if (!el) return; const left = full ? 0 : C.left(), go2 = left ? ` 따라가는 중 ${Math.round(C.done() / Math.max(1, C.done() + left) * 100)}%` : '';
      el.textContent = !any ? '' : (A[cur] ? '이 장면은 직접 골랐어요.' : P[cur] ? '앱이 따라간 장면이에요.' : full ? '이 장면은 놓쳤어요. 본인을 고르면 놓친 부분만 채워요.' : '아직 못 찾은 장면이에요.') + go2;
      const c = $('.tline').getContext('2d'); c.clearRect(0, 0, n, 1); for (let i = 0; i < n; i++) { c.fillStyle = A[i] ? '#F8BE34' : P[i] ? '#5EE0B5' : full ? '#E5735F' : 'rgba(255,255,255,.15)'; c.fillRect(i, 0, 1, 1); }
    };
    const paint = () => { if (!shown) return; const a = A[cur], k = scale(); x.drawImage(shown, 0, 0, cv.width, cv.height); if (crowd && cur === 0 && !a) crowd.forEach(p => drawBones(x, p.pts, true, null, k)); if (a?.pts) drawBones(x, a.pts, true, null, k); else if (!a && P[cur]?.pts) drawBones(x, P[cur].pts, true, null, k); now(); if (a?.box) rect(a.box); if (drag) rect(drag, true); };
    const draw = async () => { const my = ++tok; sl.value = cur; ui(); const img = await pic(shots, cur); if (my !== tok || !alive()) return; shown?.close?.(); shown = img; shownAt = cur; paint(); };
    const ui = () => {
      const ks = marks(), a = A[cur]; go.disabled = !(ks.length || P.some(Boolean)) || (again && !changed) || busy; $('.del').style.display = a ? '' : 'none'; $('.only').style.display = a?.pts && a.box ? '' : 'none'; $('.mk').style.display = ks.length || (full && losts().length) || (again && P.some(Boolean)) ? '' : 'none';
      $('.mk .chips').innerHTML = ks.map(i => `<button class="chip2${i === cur ? ' on' : ''}" type="button" data-i="${i}">${(base.t[i] - base.t[0]).toFixed(1)}초${A[i].auto ? ' · 앱이 고름' : A[i].pts ? '' : ' · 네모'}</button>`).join('') + (ks.length > 1 || (again && P.some(Boolean)) ? '<button class="chip2 clr" type="button">모두 지우기</button>' : '') + (full ? losts().slice(0, 4).map(i => `<button class="chip2 need${i === cur ? ' on' : ''}" type="button" data-i="${i}">놓친 곳 ${(base.t[i] - base.t[0]).toFixed(1)}초</button>`).join('') : '');
      bd.querySelectorAll('.mk [data-i]').forEach(b => b.onclick = () => to(+b.dataset.i)); const c = $('.clr'); if (c) c.onclick = () => { edit(async () => { for (const q in A) delete A[q]; C.clear(); changed = true; st.textContent = '모두 지웠어요. 본인을 다시 골라 주세요.'; }); };
      bd.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.w === way))); cv.style.touchAction = way === 'box' ? 'none' : 'manipulation';
    };
    const to = i => { touched = true; if (busy) return; cur = clamp(i, 0, n - 1); draw(); };
    const at = e => { const r = cv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1) * cv.width, clamp((e.clientY - r.top) / r.height, 0, 1) * cv.height]; };
    const setMark = (i, p) => { let auto = false; for (const q in A) if (A[q].auto) { delete A[q]; auto = true; } if (auto) C.clear(); A[i] = p; C.mark(i, p); setAt = Date.now(); }; // 앱이 미리 고른 사람은 직접 고르면 버림
    const edit = f => work2(f);
    // 찍은 것을 한 번 더 누르면 지움. 처음 화면에서 앱이 미리 고른 사람은 첫 번째 누름을 '이 사람이 맞음'으로 봄
    let setAt = 0; const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1); return dist(p, [a[0] + dx * t, a[1] + dy * t]); };
    const again2 = (p, same) => {
      const a = A[cur]; if (!a) return false; const b = a.box;
      if (!same && !(b && p[0] > b.x && p[0] < b.x + b.w && p[1] > b.y && p[1] < b.y + b.h) && !(a.pts && Math.min(dist(p, a.pts[0]), ...BONES.map(([u, v]) => segD(p, a.pts[u], a.pts[v]))) < a.h * 0.1)) return false;
      if (Date.now() - setAt < 500) return true; // 빠르게 두 번 눌린 것은 한 번으로 봄
      if (a.auto && !again) { delete a.auto; setAt = Date.now(); st.textContent = '이 사람으로 정했어요. 한 번 더 누르면 지워져요.'; }
      else { const k = cur; edit(async () => { delete A[k]; await C.unmark(k); st.textContent = '지웠어요. 본인을 다시 짚어 주세요.'; }); }
      ui(); paint(); return true;
    };
    const work2 = async f => { busy = true; ui(); await tick(); try { await halt(); await f(); } catch (e) { console.error(e); st.textContent = '찾는 중에 문제가 생겼어요. 다시 해 보세요.'; } busy = false; if (alive() && bd.contains(cv)) { if (C.busy || changed) follow(); ui(); paint(); } };
    sl.oninput = () => to(+sl.value); bd.querySelectorAll('[data-d]').forEach(b => b.onclick = () => to(cur + +b.dataset.d));
    if (back) $('.bk2').onclick = async () => { await halt(); back(); };
    bd.querySelectorAll('.seg button').forEach(b => b.onclick = () => { way = b.dataset.w; touched = true; st.textContent = way === 'box' ? '머리부터 발끝까지 손가락으로 끌어서 감싸 주세요.' : '본인의 몸통을 눌러 주세요.'; ui(); });
    $('.del').onclick = () => { if (busy) return; const k = cur; edit(async () => { delete A[k]; await C.unmark(k); changed = true; st.textContent = '지웠어요. 본인을 다시 골라 주세요.'; }); };
    $('.only').onclick = () => { if (busy) return; const k = cur, m = boxMark(shown, A[k].box); edit(async () => { A[k] = m; C.mark(k, m); st.textContent = '이 네모만 기억할게요. 앞뒤 두세 장면도 감싸 주면 더 잘 따라가요.'; }); };
    cv.onclick = e => {
      if (way !== 'tap' || busy || shownAt !== cur) return; touched = true; const i = cur, [tx, ty] = at(e); if (again2([tx, ty])) return; st.textContent = '사람을 찾는 중이에요…';
      work2(async () => {
        const p = findAt(lm, shown, tx, ty) || await soft(lm, 0.1, () => findAt(lm, shown, tx, ty));
        const o = A[i]; if (p && o?.pts && dist(p.hip, o.hip) < o.len * 0.35) { if (Date.now() - setAt > 500) { delete A[i]; await C.unmark(i); st.textContent = '지웠어요. 본인을 다시 짚어 주세요.'; } } // 몸에서 조금 빗나가게 눌러도 같은 사람이면 지움
        else if (p) { setMark(i, p); st.textContent = "골랐어요. 다른 사람으로 바뀐 곳이 있으면 그 장면에서 본인을 다시 골라 주세요."; }
        else st.textContent = "여기서는 찾지 못했어요. '네모로 감싸기'로 본인을 감싸 주세요.";
      });
    };
    cv.onpointerdown = e => { if (way !== 'box' || busy || shownAt !== cur) return; touched = true; from = at(e); drag = null; cv.setPointerCapture?.(e.pointerId); e.preventDefault(); };
    cv.onpointermove = e => { if (!from) return; drag = boxOf(from, at(e)); paint(); };
    cv.onpointercancel = () => { from = drag = null; paint(); };
    cv.onpointerup = () => {
      const b = drag, i = cur, p0 = from; from = drag = null; if (p0 && (!b || Math.max(b.w, b.h) < shots.h * 0.03) && again2(p0)) return paint(); if (!b) return;
      if (b.h < shots.h * 0.06 || b.w < shots.h * 0.02) { st.textContent = '네모가 너무 작아요. 머리부터 발끝까지 크게 감싸 주세요.'; return paint(); }
      st.textContent = '네모 안에서 찾는 중이에요…'; drag = b; paint(); drag = null;
      work2(async () => {
        const p = await findIn(lm, shown, b); setMark(i, p || boxMark(shown, b));
        if (p) st.textContent = '네모 안에서 찾았어요. 다른 사람으로 바뀐 곳이 있으면 그 장면에서 본인을 다시 골라 주세요.';
        else st.textContent = '뼈대선은 못 찾았지만 이 자리를 본인으로 기억했어요. 앞뒤 두세 장면도 감싸 주면 더 잘 따라가요.';
      });
    };
    draw();
    if (!again) (async () => {
      const img = await pic(shots, 0), on = () => !touched && alive() && bd.contains(cv); st.textContent = '사람을 찾는 중이에요… 기다리지 않고 바로 눌러도 돼요.'; await tick();
      const all = await findAll(lm, img, on).catch(() => null); if (!all || !on()) return;
      if (all.length === 1) { A[0] = { ...all[0], auto: true }; C.mark(0, A[0]); follow(); st.textContent = '이 사람이 맞으면 바로 아래 버튼을 눌러 주세요. 아니면 본인을 눌러 주세요.'; }
      else { crowd = all.length ? all : null; st.textContent = all.length ? `${all.length}명이 보여요. 본인을 눌러 주세요.` : "본인을 눌러 주세요. 안 되면 '네모로 감싸기'를 써 보세요."; }
      ui(); paint();
    })();
    return new Promise((res, rej) => { go.onclick = async () => {
      touched = true; go.disabled = true; root._busy = true;
      try { if (C.busy) { await halt(); finishing = progress(bd, '남은 장면을 따라가고 있어요', '이 화면을 켜 두세요.'); await follow(); } else await halt(); if (alive()) res(await run(o, mo, bd, lm, shots, base, A, alive, mode, back, P)); } catch (e) { rej(e); }
    }; });
  }

  // 가장 오래 놓친 구간의 한가운데 (0.15초보다 짧으면 없음)
  function gapOf(q) { let b = null, L = 0, s = -1; for (let i = 0; i <= q.length; i++) { if (i < q.length && !q[i]) { if (s < 0) s = i; } else if (s >= 0) { if (i - s > L) { L = i - s; b = (s + i - 1) >> 1; } s = -1; } } return L > 4 ? b : null; }
  async function run(o, mo, bd, lm, shots, base, anchors, alive, mode, back, raw) {
    root._busy = true; const was = back && base.T, share = T => T.q.reduce((s, q) => s + q, 0) / T.q.length;
    const T = { t: base.t, dt: base.dt, off: offs(shots.cam, shots.w, shots.h), ...(raw.some(Boolean) ? clean(raw, offs(shots.cam, shots.w, shots.h), base.dt) : { pts: raw.map(() => KEEP.map(() => [-99, -99, 0])), q: raw.map(() => 0) }) }, seen = T.q.reduce((s, q) => s + q, 0) / T.q.length;
    root._busy = false; const wasRaw = base.raw; base.T = T; base.raw = raw;
    if (was && share(was) > seen + 0.03) { // 다시 짚었는데 전보다 못 따라갔으면 앞 결과를 덮어쓰기 전에 물어봄
      const go2 = await new Promise(r => {
        bd.innerHTML = `<h2>이번에는 전보다 덜 따라갔어요</h2><p>본인을 찾은 장면이 전에는 ${Math.round(share(was) * 100)}%, 이번에는 ${Math.round(seen * 100)}%예요. 전에 다른 사람을 따라갔던 것이면 이번 것을 쓰세요.</p><button class="go" type="button">전 결과 그대로 두기</button><button class="gh" type="button">이번 것으로 바꾸기</button>`;
        bd.querySelector('.go').onclick = () => r(false); bd.querySelector('.gh').onclick = () => r(true);
      });
      if (!alive()) return; if (!go2) { base.T = was; base.raw = wasRaw; return back(); }
    }
    if (seen < 0.35) { // 짚은 것은 그대로 두고 더 짚게 함
      bd.innerHTML = `<h2>본인을 ${Math.round(seen * 100)}% 장면에서만 찾았어요</h2><p>'네모로 감싸기'로 서너 장면을 더 표시하면 이어질 수 있어요. 그래도 안 되면 간단분석을 쓰거나, 옆에서 온몸이 나오게 다시 찍어 주세요.</p><button class="go" type="button">몇 장면 더 표시하기</button><button class="gh" type="button">닫기</button>`;
      bd.querySelector('.gh').onclick = close; return new Promise((res, rej) => { bd.querySelector('.go').onclick = () => person(o, mo, bd, lm, shots, base, anchors, alive, null, mode).then(res, rej); });
    }
    root._busy = true; await addFlight(o, shots, base, T, bd, alive); if (!alive()) return; root._busy = false;
    if (base.kept?.hit == null && T.fl?.hit != null && Math.abs(T.fl.hit - base.hit) * T.dt <= 0.2) base.hit = T.fl.hit; // 공이 맞은 순간으로 맞춤
    const kept = base.kept ??= { ev: {}, mk: {} }, next = steps(o, mo, bd, shots, base, { lm, anchors }, seen, alive);
    if (mode === 'review') return next.more();
    await quick(o, mo, bd, shots, T, guess(T, o.motion, kept.hit ?? base.hit), seen, alive, next, kept);
  }
  // 결과 화면에서 이어 할 수 있는 일: 위치 지정하기, 본인 다시 짚기. ctx.ready 는 성장 기록에서 열었을 때 분석 도구를 그때 준비함
  function steps(o, mo, bd, shots, base, ctx, seen, alive) {
    const T = base.T, kept = base.kept, bad = e => { console.error(e); if (alive()) errorView(bd, '분석 중 문제가 생겼어요. 인터넷 연결을 확인하고 다시 해 보세요.'); };
    const repick = md => async () => {
      const keep = [...bd.childNodes], y = root.scrollTop; root.scrollTop = 0;
      try { if (ctx.ready) { await ctx.ready(); ctx.ready = null; } if (!alive()) return; await person(o, mo, bd, ctx.lm, shots, base, ctx.anchors, alive, () => { bd.replaceChildren(...keep); root.scrollTop = y; }, md); } catch (e) { bad(e); }
    };
    const next = { fix: repick('quick') }, more = (only, focus) => {
      const h = guess(T, o.motion, kept.hit ?? base.hit), keep = [...bd.childNodes], y = root.scrollTop; root.scrollTop = 0;
      next.back = () => { bd.replaceChildren(...keep); root.scrollTop = y; };
      review(o, mo, bd, shots, T, h.ev, h.unsure, seen, alive, repick('review'), next, kept, only, focus);
    };
    next.more = () => more(); next.item = (k, only) => more(only, k);
    return next;
  }
  // 바로 분석: 또렷이 잡힌 순간만 쓰고, 나머지는 묻지 않고 뺌
  async function quick(o, mo, bd, shots, T, g, seen, alive, next, kept) {
    Object.assign(g.ev, kept.ev); for (const k in kept.ev) g.unsure.delete(k); // 본인을 다시 짚어도 앞서 확인한 것은 그대로 씀
    const m = o.motion, E = {}; if (mo.ev.includes('toss') && g.ev.toss == null && T.fl?.toss != null) g.ev.toss = T.fl.toss;
    for (const k of mo.ev) if (g.ev[k] != null && !g.unsure.has(k)) E[k] = g.ev[k];
    for (let ok = false; !ok;) { ok = true; const ks = mo.ev.filter(k => E[k] != null); for (let i = 1; i < ks.length; i++) if (E[ks[i]] < E[ks[i - 1]]) { delete E[ks[i] === 'hit' ? ks[i - 1] : ks[i]]; ok = false; break; } }
    const p = await Promise.race([o.prefs, new Promise(r => setTimeout(r, 4000))]); if (!alive()) return;
    const seenBall = (m === 'spike' || m === 'serve') && T.fl?.ball && Math.abs(T.fl.hit - E.hit) * T.dt < 0.05 ? T.fl.ball : null, M = { ball: kept.mk.ball || seenBall, tip: kept.mk.tip || null, hand: null, net: kept.netH ? kept.mk.net || null : null, netH: kept.netH || 0, tall: tallOk(p?.tall) ? p.tall : 0 };
    if (m === 'block') M.tip ||= handOf(T, m, E.hit); else if (m === 'spike' && !M.ball) M.hand = handOf(T, m, E.hit);
    await ask(o, mo, bd, shots, T, E, reachOk(T, E, M), kept.tag || '', seen, alive, next);
  }

  /* ---------- 2단계: 핵심 순간 확인 ---------- */
  // todo: 아직 확인하지 않은 것. 확인하거나 짚은 것만 계산과 피드백에 쓰고, 건너뛴 것은 뺌
  function review(o, mo, bd, shots, T, ev, unsure, seen, alive, fix, nextStep, kept, only, focus) {
    const m = o.motion, taps = mo.tap || [], isTap = k => taps.includes(k), mk = { ball: null, tip: null, net: [], netH: 0, tall: 0 }, skipped = new Set();
    // kept: 앞서 확인하거나 짚은 것. only: 결과 화면에서 고른 항목에 필요한 것만 묻기
    Object.assign(ev, kept.ev); for (const k in kept.ev) unsure.delete(k); for (const k of taps) if (kept.mk[k]) mk[k] = kept.mk[k];
    if (T.fl) { if (mo.ev.includes('toss') && ev.toss == null && T.fl.toss != null) ev.toss = T.fl.toss; if (taps.includes('ball') && !mk.ball && T.fl.ball) mk.ball = T.fl.ball; } // 공 궤적으로 찾은 곳을 먼저 보여 줌
    try { mk.netH = +localStorage.getItem('sv_net_h') || 0; } catch { /* 저장 못 읽으면 고르게 함 */ }
    if (mk.net.length === 2 && kept.netH) mk.netH = kept.netH;
    const list = [...mo.ev]; list.splice(list.indexOf('hit') + 1, 0, ...taps);
    const todo = new Set([...unsure, ...taps.filter(k => !kept.mk[k])]); if (mo.ev.includes('toss') && kept.ev.toss == null) todo.add('toss');
    if (only) { for (const k of todo) if (!only.includes(k)) { todo.delete(k); skipped.add(k); } only.forEach(k => todo.add(k)); }
    const asks = only ? list.filter(k => only.includes(k)) : list;
    let tossTag = kept.tag || '', sel = null, cur = 0, tok = 0, tallOn = false, editTall = false, farNet = false, autoFloor = !!kept.auto; // tallOn: 키로 재는 중
    if (m === 'block' && !mk.tip) mk.tip = handOf(T, m, ev.hit);
    const nm = k => TAP[k] || evName(m, k), ground = () => todo.has('takeoff') || skipped.has('takeoff') ? null : groundOf(steady(T, ev.hit), ev.takeoff), done = k => k === 'net' ? (tallOn ? tallOk(mk.tall) && !editTall : !!mk.netH && mk.net.length === 2) : isTap(k) ? !!mk[k] : true;
    bd.innerHTML = `<h2 class="ask"></h2><p class="why"></p><div class="chips" role="group" aria-label="핵심 순간"></div>
      <div class="chips nh" style="display:none" role="group" aria-label="네트 높이">${Object.entries(NET).map(([h, n]) => `<button class="chip2" type="button" data-h="${h}">${n} ${h}cm</button>`).join('')}</div>
      <div class="stage"><canvas></canvas></div>
      <div class="ctl"><button class="sq" data-d="-1" type="button" aria-label="한 장면 앞으로">◀</button><input type="range" min="0" max="${T.pts.length - 1}" aria-label="장면"><button class="sq" data-d="1" type="button" aria-label="한 장면 뒤로">▶</button></div>
      <div class="tl" style="display:none"><label class="tlb">내 키 <input type="number" inputmode="numeric" min="130" max="220" aria-label="내 키"> cm</label></div>
      <button class="go" type="button"></button><button class="gh te" type="button" style="display:none">저장된 키 고치기</button><button class="gh skip" type="button"></button><button class="gh all" type="button">남은 확인 건너뛰고 피드백 받기</button>
      ${!only && gapOf(T.q) != null ? '<p class="cmp" style="margin-top:16px">움직임을 놓친 구간이 있어요. 놓친 장면에서 본인을 한 번 더 눌러 주면 더 정확해져요.</p>' : ''}
      ${only ? '<button class="gh bk" type="button">결과로 돌아가기</button>' : '<button class="gh fix" type="button">본인 다시 짚기</button>'}
      ${m === 'spike' && (!only || only.includes('toss')) ? `<p style="margin-top:16px">토스 높이 <span style="color:#9FB0D0">(선택, 낮은 토스와 높은 토스를 비교할 때)</span></p><div class="chips tt" style="margin-top:6px"><button class="chip2" type="button" data-t="low">낮은 토스</button><button class="chip2" type="button" data-t="high">높은 토스</button></div>` : ''}
      ${seen < 0.8 ? '<p class="note">점선은 가려져서 추정한 곳이에요. 추정한 각도와 확인하지 않은 순간은 피드백에 쓰지 않아요.</p>' : ''}`;
    const $ = q => bd.querySelector(q), cv = $('.stage canvas'), x = cv.getContext('2d'), sl = $('.ctl input'), chips = $('.chips'), go = $('.go'), skip = $('.skip'), all = $('.all');
    cv.width = shots.w; cv.height = shots.h;
    const draw = async () => {
      const my = ++tok, img = await pic(shots, cur); if (my !== tok || !alive()) return;
      x.drawImage(img, 0, 0, cv.width, cv.height); img.close?.(); const k = cv.width / (cv.getBoundingClientRect().width || cv.width);
      if (!isTap(sel) && sel !== 'toss') drawBones(x, T.pts[cur], T.q[cur], null, k);
      if (isTap(sel)) drawMarks(x, m, mk, k, sel);
    };
    const paint = () => {
      chips.style.display = asks.length > 1 ? '' : 'none'; chips.innerHTML = asks.filter(k => !skipped.has(k)).map(k => `<button class="chip2${k === sel ? ' on' : ''}${todo.has(k) ? ' need' : ''}" type="button" data-k="${k}">${nm(k)}${todo.has(k) ? '' : ' ✓'}</button>`).join('');
      chips.querySelectorAll('button').forEach(b => b.onclick = () => pick(b.dataset.k)); chips.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
      const t = { toss: m === 'serve' ? ['공이 손을 떠난 순간으로 옮겨 주세요', '화살표로 한 장면씩 옮길 수 있어요.'] : ['토스가 세터 손을 떠난 순간으로 옮겨 주세요', '출발이 빨랐는지 늦었는지 볼 때 써요.'],
        start: ['첫발을 내딛는 순간으로 옮겨 주세요', '제자리에서 움찔한 것은 빼고, 달리기 시작한 때예요.'], takeoff: ['두 발이 바닥에서 떨어진 순간으로 옮겨 주세요', '체공 시간과 점프 높이를 재는 데 써요.'], land: ['발이 바닥에 다시 닿은 순간으로 옮겨 주세요', '체공 시간과 점프 높이를 재는 데 써요.'],
        ball: ['타격 순간의 공을 눌러 주세요', m === 'spike' ? '공 위치와 타점 높이를 재는 데 써요.' : '공을 몸 앞에 두고 때렸는지 볼 때 써요.'], tip: ['가장 높은 손끝을 눌러 주세요', mk.tip ? '노란 표시가 손끝에 있으면 그대로 두면 돼요.' : '블로킹 손끝 높이를 재는 데 써요.'],
        net: tallOn ? (done('net') ? [`저장된 키 ${mk.tall}cm로 높이를 재요`, (farNet ? '누른 네트가 본인과 너무 멀거나 가까워서 키로 재요. ' : '') + '본인 바로 옆 네트가 보이면 위끝을 눌러 네트로 잴 수도 있어요.'] : ['내 키를 한 번만 적어 주세요', (farNet ? '누른 네트가 본인과 너무 멀거나 가까워서 키로 재요. ' : '') + '계정에 저장되어 다음부터는 묻지 않아요.'])
          : !mk.netH ? ['영상 속 네트가 몇 cm인지 골라 주세요', '실제로 걸려 있던 네트 높이예요. 성별과 상관없어요.'] : mk.net.length === 0 ? ['본인과 가장 가까운 네트의 위끝을 눌러 주세요', '한 번만 누르면 돼요. 바닥은 앱이 찾아요.'] : mk.net.length === 1 ? ['그 자리 바로 아래 바닥을 눌러 주세요', '바닥을 찾지 못해서 한 번만 더 눌러야 해요.'] : ['초록 선이 바닥까지 닿는지 봐 주세요', '네트 위끝에서 본인이 뛴 바닥까지예요. 어긋났으면 위끝이나 바닥을 다시 눌러 고치면 돼요.'] }[sel] || [`${nm(sel)} 순간이 맞는지 봐 주세요`, '어긋났으면 화살표로 옮겨 주세요.'];
      $('.ask').textContent = t[0]; $('.why').textContent = t[1];
      const tl = sel === 'net' && tallOn; $('.nh').style.display = sel === 'net' && !tallOn ? 'flex' : 'none'; $('.tl').style.display = tl && !done('net') ? 'block' : 'none'; $('.te').style.display = tl && done('net') ? '' : 'none'; bd.querySelectorAll('.nh button').forEach(b => { b.classList.toggle('on', +b.dataset.h === mk.netH); });
      const pend = todo.has(sel); go.disabled = pend && !done(sel) && !tl;
      go.textContent = pend ? (tl ? (done('net') ? '키로 재기' : '저장하고 키로 재기') : isTap(sel) ? '여기가 맞아요' : '이 장면이 맞아요') : todo.size ? `다음 확인하기 (${todo.size}개 남음)` : 'AI 피드백 받기';
      skip.style.display = pend ? '' : 'none'; skip.textContent = tl ? '높이는 재지 않기' : isTap(sel) ? `${{ ball: '공이', tip: '손끝이', net: '네트가' }[sel]} 안 보여요` : '이 순간이 안 보여요';
      all.style.display = !only && todo.size > 1 ? '' : 'none'; sl.disabled = isTap(sel); bd.querySelectorAll('[data-d]').forEach(b => b.disabled = isTap(sel));
    };
    const pick = k => { sel = k; cur = isTap(k) ? ev.hit : ev[k] ?? (k === 'toss' ? clamp(Math.round((ev.takeoff ?? ev.cock ?? ev.hit) - 0.7 / T.dt), 0, T.pts.length - 1) : 0); sl.value = cur; paint(); draw(); };
    const next = () => { if (only && !todo.size) return send(); const i = list.indexOf(sel), k = [...list.slice(i + 1), ...list.slice(0, i + 1)].find(q => todo.has(q)); pick(k || 'hit'); };
    const move = i => { if (isTap(sel)) return; cur = clamp(i, 0, T.pts.length - 1); sl.value = cur; if (sel === 'hit' && cur !== ev.hit) for (const k of ['ball', 'tip']) if (isTap(k)) { mk[k] = null; if (!skipped.has(k)) todo.add(k); } if (sel !== 'toss' || !todo.has('toss')) ev[sel] = cur; paint(); draw(); };
    sl.oninput = () => move(+sl.value); bd.querySelectorAll('[data-d]').forEach(b => b.onclick = () => move(cur + +b.dataset.d));
    bd.querySelectorAll('.nh button').forEach(b => b.onclick = () => { mk.netH = +b.dataset.h; try { localStorage.setItem('sv_net_h', mk.netH); } catch { /* 저장 안 돼도 계속 */ } paint(); draw(); });
    cv.onclick = e => {
      if (!isTap(sel)) return; const r = cv.getBoundingClientRect(), p = [(e.clientX - r.left) / r.width * cv.width, (e.clientY - r.top) / r.height * cv.height];
      if (sel !== 'net') mk[sel] = p;
      else if (!mk.netH) { if (tallOn) { tallOn = farNet = false; todo.add('net'); } else return; }
      else {
        const n = mk.net; tallOn = farNet = false; todo.add('net');
        if (n.length === 1 || (n.length === 2 && p[1] > (n[0][1] + n[1][1]) / 2)) { // 바닥 짚기 또는 고치기
          if (p[1] - n[0][1] < shots.h * 0.05) { $('.why').textContent = '바닥은 네트 위끝보다 아래예요. 다시 눌러 주세요.'; return; }
          mk.net = [n[0], [n[0][0], p[1]]]; autoFloor = false;
        } else { const g = ground(); autoFloor = g != null && g - p[1] > shots.h * 0.05; mk.net = autoFloor ? [p, [p[0], g]] : [p]; }
      }
      paint(); draw();
    };
    const inp = $('.tl input');
    Promise.resolve(o.prefs).then(r => { if (tallOk(r?.tall)) { mk.tall = r.tall; inp.value = r.tall; } if (alive() && sel === 'net') paint(); });
    const saveTall = async () => { // 저장하면 true
      const v = Math.round(+inp.value); if (!tallOk(v)) { $('.why').textContent = '키를 130에서 220 사이 숫자로 적어 주세요.'; return false; }
      go.disabled = true; const r = await motionApi('prefs', { tall: v }); if (!alive()) return false; go.disabled = false;
      mk.tall = v; editTall = false; o.prefs = Promise.resolve({ ok: true, tall: v });
      if (!r.ok && window.showToast) showToast('⚠️ 키를 계정에 저장하지 못해 이번 분석에만 써요'); return true;
    };
    $('.te').onclick = () => { editTall = true; todo.add('net'); paint(); inp.focus(); };
    const badNet = () => { const f = tallOn ? null : netFit(T, mk); return f != null && !fitOk(f, mk.tall); };
    const toTall = far => { // 네트로 잴 수 없으면 키로. 발 위치를 모르면 네트를 다시 누르게 함
      mk.net = []; todo.add('net'); skipped.delete('net'); tallOn = ground() != null; farNet = far; pick('net'); root.scrollTop = 0;
      if (!tallOn) $('.why').textContent = '누른 네트가 본인과 너무 멀거나 가까워요. 본인 바로 옆 네트를 눌러 주세요.';
    };
    skip.onclick = () => { if (sel === 'net' && !tallOn && ground() != null) return toTall(false); todo.delete(sel); skipped.add(sel); next(); };
    if (only) $('.bk').onclick = nextStep.back; else $('.fix').onclick = fix;
    bd.querySelectorAll('.tt button').forEach(b => b.classList.toggle('on', b.dataset.t === tossTag));
    bd.querySelectorAll('.tt button').forEach(b => b.onclick = () => { tossTag = tossTag === b.dataset.t ? '' : b.dataset.t; bd.querySelectorAll('.tt button').forEach(q => q.classList.toggle('on', q.dataset.t === tossTag)); });
    const send = () => {
      const E = {}; for (const k of mo.ev) if (ev[k] != null && !todo.has(k) && !skipped.has(k)) E[k] = ev[k];
      const M = { ball: null, tip: null, net: null, netH: 0, tall: 0 }; for (const k of taps) if (!todo.has(k) && !skipped.has(k) && done(k)) M[k] = mk[k];
      if (M.net) { M.netH = mk.netH; M.tall = mk.tall; if (tallOn) M.net = null; else if (autoFloor) { const g = ground(); if (g != null && g - M.net[0][1] > shots.h * 0.05) M.net = mk.net = [M.net[0], [M.net[0][0], g]]; } } // 도약 순간을 나중에 고쳤으면 바닥도 다시
      const ord = mo.ev.filter(k => E[k] != null && k !== 'toss');
      for (let i = 1; i < ord.length; i++) if (E[ord[i]] < E[ord[i - 1]]) { pick(ord[i]); $('.ask').textContent = `${nm(ord[i])} 순간이 ${nm(ord[i - 1])} 순간보다 앞에 있어요. 다시 맞춰 주세요`; root.scrollTop = 0; return; }
      if (M.net && badNet()) return toTall(true);
      if (!M.net && !M.tall && !(tallOn && skipped.has('net'))) M.tall = mk.tall;
      if (m === 'spike' && !M.ball) M.hand = handOf(T, m, E.hit); if (m === 'block' && !M.tip) M.tip = skipped.has('tip') ? null : handOf(T, m, E.hit);
      reachOk(T, E, M);
      for (const k in E) if (k !== 'hit') kept.ev[k] = E[k]; for (const k of taps) kept.mk[k] = M[k] || null; kept.tag = tossTag; if (M.net) kept.netH = M.netH; kept.auto = autoFloor; kept.hit = E.hit;
      o.focus = focus || ''; ask(o, mo, bd, shots, T, E, M, tossTag, seen, alive, nextStep);
    };
    all.onclick = send;
    go.onclick = async () => { if (sel === 'net' && todo.has('net') && tallOn && !done('net') && !(await saveTall())) return; if (sel === 'net' && todo.has('net') && badNet()) return toTall(true); if (todo.has(sel)) { if (!isTap(sel)) ev[sel] = cur; todo.delete(sel); next(); } else if (todo.size) next(); else send(); if (!only) root.scrollTop = 0; };
    pick(list.find(k => todo.has(k)) || 'hit');
  }
  function drawMarks(x, m, mk, k, sel) { // 공·손끝·네트 표시와 높이
    const Y = '#F8BE34', pt = m === 'block' ? mk.tip : mk.ball || mk.hand;
    if (pt) { x.beginPath(); if (m === 'block' || !mk.ball) { x.moveTo(pt[0] - 16 * k, pt[1]); x.lineTo(pt[0] + 16 * k, pt[1]); x.moveTo(pt[0], pt[1] - 6 * k); x.lineTo(pt[0], pt[1] + 6 * k); } else x.arc(pt[0], pt[1], 15 * k, 0, 7); x.strokeStyle = Y; x.lineWidth = 3.5 * k; x.stroke(); }
    const n = mk.net; if (n && n.length) {
      const [a, b] = n; x.strokeStyle = '#5EE0B5'; x.lineWidth = 3 * k; x.beginPath(); x.moveTo(a[0] - 14 * k, a[1]); x.lineTo(a[0] + 14 * k, a[1]);
      if (b) { x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.moveTo(b[0] - 14 * k, b[1]); x.lineTo(b[0] + 14 * k, b[1]); } x.stroke();
      if (b && mk.netH && sel) tag(x, a[0], (a[1] + b[1]) / 2, mk.netH + 'cm', k);
    }
    const r = !sel && mk.reach; if (r && pt) {
      x.setLineDash([5 * k, 5 * k]); x.strokeStyle = Y; x.lineWidth = 2 * k; x.beginPath(); x.moveTo(pt[0], pt[1]);
      if (r.by === 'net') { x.lineTo(n[0][0], pt[1]); x.lineTo(n[0][0], n[0][1]); } else x.lineTo(pt[0], r.gy);
      x.stroke(); x.setLineDash([]); tag(x, pt[0] + (r.by === 'net' && pt[0] < n[0][0] ? -48 : 48) * k, pt[1] - 26 * k, METRIC.reach_cm[1](r.cm), k * 1.1);
    }
  }

  /* ---------- 3단계: AI 피드백 ---------- */
  async function keyShots(shots, T, m, ev) {
    const H = body(T), out = [], side = Math.min(Math.max(shots.w, shots.h), H * 2.6);
    const pick = MO[m].ev.filter(k => ev[k] != null).map(k => [k, ev[k]]).slice(0, 6), f = v => Math.round(v / T.dt); let q = 0;
    for (const r of [-0.8, -0.45, 0.3, -0.2, -1.2, 0.12]) { const i = ev.hit + f(r); if (pick.length < 6 && i >= 0 && i < T.pts.length && pick.every(([, j]) => Math.abs(j - i) >= f(0.09))) pick.push(['x' + ++q, i]); }
    for (const [k, i] of pick.sort((a, b) => a[1] - b[1])) {
      const img = await pic(shots, i), c = document.createElement('canvas'), w = Math.min(side, shots.w), h = Math.min(side, shots.h), p = mid(shOf(T.pts[i]), hipOf(T.pts[i])), z = Math.min(1.5, 640 / Math.max(w, h));
      c.width = Math.round(w * z); c.height = Math.round(h * z);
      c.getContext('2d').drawImage(img, clamp(p[0] - w / 2, 0, shots.w - w), clamp(p[1] - h * 0.55, 0, shots.h - h), w, h, 0, 0, c.width, c.height); img.close?.();
      out.push({ key: k, rel: Math.round((T.t[i] - T.t[ev.hit]) * 100) / 100, time: Math.round(T.t[i] * 100) / 100, image: c.toDataURL('image/jpeg', 0.72) });
    }
    return out;
  }
  function tallHook(o, bd, shots, T, ev, mk, data, id, alive) { // 키만 있으면 높이를 잴 수 있는 결과인지, 적으면 그 자리에서 더하기
    const track = data.track;
    data.needTall = (o.motion === 'spike' || o.motion === 'block') && !mk.tall && !data.metrics.reach_cm && !!(mk.tip || mk.ball || mk.hand) && groundOf(T, ev.takeoff) != null;
    data.setTall = async v => {
      mk.tall = v; reachOk(T, ev, mk); Object.assign(data, { metrics: measure(T, o.motion, ev, mk), needTall: false, odd: mk.odd, noTall: !mk.reach && !mk.odd }); track.reach = data.metrics.reach_cm ? mk.reach : null;
      const w = await motionApi('prefs', { tall: v, id, reach: track.reach }); if (!alive()) return; if (w.ok) o.prefs = Promise.resolve(w); else if (window.showToast) showToast('⚠️ 키를 계정에 저장하지 못했어요');
      const y = root.scrollTop; result(bd, data, shots, true); root.scrollTop = y;
    };
  }
  async function ask(o, mo, bd, shots, T, ev, mk, tossTag, seen, alive, next) {
    const html = [...bd.childNodes]; root._busy = true; // 실패하면 같은 내용으로 다시 부를 수 있음
    const box = document.createElement('div'); bd.replaceChildren(box);
    box.innerHTML = '<h2>AI 코치가 살펴보고 있어요</h2><p>핵심 순간 사진과 숫자를 보고 있어요. 10~20초쯤 걸려요.</p><div class="spinner" style="margin:28px auto"></div>';
    const metrics = measure(T, o.motion, ev, mk), frames = await keyShots(shots, T, o.motion, ev);
    last = { shots, t: T.t };
    const track = { v: 1, w: shots.w, h: shots.h, dt: T.dt, t: T.t.map(t => +t.toFixed(4)), q: T.q, p: T.pts.map(p => p.flatMap(j => [Math.round(j[0]), Math.round(j[1]), Math.round(j[2] * 100)])), ev, ball: mk.ball && mk.ball.map(Math.round), tip: mk.tip && mk.tip.map(Math.round), hand: mk.hand && mk.hand.map(Math.round), net: mk.net && mk.net.map(q => q.map(Math.round)), netH: mk.netH, reach: metrics.reach_cm ? mk.reach : null };
    const cm = camPack(shots.cam); if (cm) track.cam = cm;
    if (T.fl) track.fl = { p: T.fl.p.map(p => p ? [Math.round(p[0]), Math.round(p[1]), p[2]] : 0), hit: T.fl.hit, toss: T.fl.toss };
    const r = await motionApi('analyze', { motion: o.motion, metrics, toss_tag: tossTag, frames, track, redo: o.redo || 0, sig: o.sig ? await o.sig() : null });
    if (!alive()) return; root._busy = false;
    if (!r.ok) {
      box.innerHTML = `<h2>피드백을 받지 못했어요</h2><p>${esc(r.message || '잠시 후 다시 해 보세요.')}</p><button class="go" type="button">다시 해 보기</button><button class="gh" type="button">앞 화면으로</button>`;
      box.querySelector('.go').onclick = () => { bd.replaceChildren(...html); ask(o, mo, bd, shots, T, ev, mk, tossTag, seen, alive, next); }; const back = box.querySelector('.gh'); if (o.redo || html.some(q => q.classList?.contains('chips'))) back.onclick = () => bd.replaceChildren(...html); else { back.textContent = '닫기'; back.onclick = close; } return;
    }
    const data = { motion: o.motion, metrics, track, odd: !!mk.odd, feedback: r.feedback, prev: r.prev, compare: r.compare, left: r.left };
    data.next = next; tallHook(o, bd, shots, T, ev, mk, data, r.id, alive);
    result(bd, data, shots, true); root.scrollTop = 0;
    const hit = o.focus && bd.querySelector(`[data-m="${o.focus}"]`); o.focus = ''; if (hit) { const dt = hit.closest('details'); if (dt) dt.open = true; hit.classList.add('new'); setTimeout(() => hit.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80); } // 방금 표시한 항목을 바로 보여 줌
    const redo = !!o.redo; if (r.id) o.redo = r.id;
    try { o.onResult && o.onResult(r, frames.map(f => ({ time: f.time, image: f.image })), redo); } catch (e) { console.error(e); }
  }

  /* ---------- 결과 화면 ---------- */
  const LV = { good: '좋아요', more: '조금 더', practice: '연습 필요' };
  function unpack(k) { return { off: k.cam ? offs(k.cam, k.w, k.h) : null, t: k.t, dt: k.dt, q: k.q, pts: k.p.map(a => { const o = []; for (let i = 0; i < a.length; i += 3) o.push([a[i], a[i + 1], a[i + 2] / 100]); return o; }) }; }
  // 안 나온 항목: [항목, 이름, 표시하면 알 수 있는 것, 필요한 표시들(없으면 이 영상으로는 잴 수 없음)]
  function missing(m, d, T) {
    const ev = d.track.ev, tr = d.track, M = d.metrics, out = [], no = k => M[k] == null, has = k => TILES[m].includes(k), lack = ks => ks.filter(k => ev[k] == null), jump = lack(['takeoff', 'land']);
    if (has('reach_cm') && no('reach_cm')) out.push(['reach_cm', m === 'block' ? '블로킹 손끝 높이' : '타점 높이', `${m === 'block' ? (tr.tip ? '' : '손끝과 ') : tr.ball || tr.hand ? '' : '공과 '}네트 위끝을 누르면 몇 cm인지 나와요.`, [...(m === 'block' ? (tr.tip ? [] : ['tip']) : tr.ball || tr.hand ? [] : ['ball']), 'net']]);
    if (has('toss_start') && no('toss_start')) out.push(['toss_start', '출발 타이밍', '토스가 손을 떠난 순간을 지정하면, 몇 초 뒤에 출발했는지 나와요.', ['toss', ...lack(['start'])]]);
    if (has('ball_front') && no('ball_front')) out.push(['ball_front', '공 위치', '때리는 순간의 공을 누르면, 공을 몸 앞에 두고 쳤는지 나와요.', nearSeen(T, ev.hit) ? ['ball'] : null]);
    const pk = has('peak_diff') && no('peak_diff'), air = has('airtime') && no('airtime') && m !== 'serve', js = jump.length ? jump : ['takeoff', 'land'];
    if (pk && air) out.push(['peak_diff', '점프 타이밍과 점프 높이', '발이 떨어진 순간과 닿은 순간을 맞추면, 최고점에서 쳤는지와 체공 시간도 나와요.', js]);
    else if (pk) out.push(['peak_diff', '점프 타이밍', '발이 떨어진 순간과 닿은 순간을 맞추면, 최고점에서 쳤는지 나와요.', js]);
    else if (air) out.push(['airtime', '체공 시간과 점프 높이', '발이 떨어진 순간과 닿은 순간을 맞추면 나와요.', js]);
    if (has('arm_back') && no('arm_back')) out.push(['arm_back', '팔 당김', '팔을 가장 뒤로 당긴 순간을 맞추면, 충분히 당겼는지 나와요.', ev.cock == null ? ['cock'] : null]);
    if (has('land_knee') && no('land_knee')) out.push(['land_knee', '착지 무릎', '발이 닿은 순간을 맞추면, 무릎을 굽혀 내려왔는지 나와요.', ev.land == null ? ['land'] : null]);
    for (const k of ['hit_elbow', 'hit_knee', 'ext_elbow', 'lean']) if (has(k) && no(k)) out.push([k, METRIC[k][0], '', null]);
    return out;
  }
  function result(bd, d, shots, fresh) {
    const f = d.feedback, T = unpack(d.track), ev = d.track.ev, m = d.motion, keys = MO[m].ev.filter(k => ev[k] != null).sort((a, b) => ev[a] - ev[b]);
    const caps = Object.fromEntries((f.moments || []).map(q => [q.key, q.caption])), shown = TILES[m].filter(k => d.metrics[k] != null), lost = missing(m, d, T), can = lost.filter(q => q[3]), cant = lost.filter(q => !q[3]);
    const tile = k => { const [n, fmt] = METRIC[k], pv = d.prev?.metrics?.[k];
      if (k === 'reach_cm') { const h = d.metrics.net_cm, vs = q => { const g = Math.round((d.metrics.reach_cm - q) / 5) * 5; return `${NET[q]}(${q}cm)${g > 0 ? `보다 약 ${g}cm 위` : g < 0 ? `보다 약 ${-g}cm 아래` : '와 거의 같은 높이'}`; }; return `<div class="num" data-m="${k}" style="grid-column:1/-1"><span>${m === 'block' ? '블로킹 손끝 높이' : '타점 높이'}</span><b style="font-size:24px">${fmt(d.metrics[k])}</b><small>${vs(h || 200)}</small><small>${vs(h === 230 ? 200 : 230)}</small>${pv != null ? `<small>지난번 ${fmt(pv)}</small>` : ''}</div>`; } return `<div class="num" data-m="${k}"><span>${n}</span><b>${fmt(d.metrics[k])}</b>${pv != null ? `<small>지난번 ${fmt(pv)}</small>` : ''}</div>`; };
    bd.innerHTML = `<div class="one"><span class="lv ${esc(f.level)}">${LV[f.level] || ''}</span><h2>${esc(f.focus?.title)}</h2><p>${esc(f.focus?.what)}</p>
        <div class="sub"><b>이렇게 해 보세요</b><p>${esc(f.focus?.how)}</p></div><div class="sub"><b>잘한 점</b><p>${esc((f.good_points || [])[0])}</p></div></div>
      <div class="stage"><canvas></canvas><div class="ld"></div><div class="cap" aria-live="polite"></div></div>
      <div class="ctl"><button class="sq pl" type="button" aria-label="재생"><i class="fa-solid fa-play"></i></button><input type="range" min="0" max="${T.pts.length - 1}" value="0" aria-label="장면"><button class="sq sp" type="button" aria-label="재생 속도">0.25배</button><button class="sq zm" type="button">전체</button></div>
      ${window.SvBall ? '<div class="seg bl" role="radiogroup" aria-label="공 보기"><button type="button" role="radio" data-b="all">궤적 전체보기</button><button type="button" role="radio" data-b="tail">공 잔상 보기</button><button type="button" role="radio" data-b="off">공 끄기</button></div><p class="bs" aria-live="polite" style="font-size:13px;margin-top:6px;display:none"></p>' : ''}
      <div class="chips ec">${keys.map(k => `<button class="chip2" type="button" data-k="${k}">${evName(m, k)}</button>`).join('')}</div>
      ${m === 'spike' || m === 'block' ? '<p style="margin-top:6px;font-size:13px">골반 높이 변화</p><canvas class="graph" height="180"></canvas>' : ''}
      ${d.compare ? `<div class="cmp">${esc(d.compare)}</div>` : ''}
      ${d.odd ? `<div class="cmp">${m === 'block' ? '손끝' : '타점'} 높이는 믿기 어려운 값이 나와서 뺐어요. 휴대폰을 고정하고, 본인 바로 옆 네트와 발이 보이게 찍으면 잴 수 있어요.</div>` : ''}
      <div class="nums">${shown.slice(0, shown[0] === 'reach_cm' ? 5 : 4).map(tile).join('')}</div>
      ${lost.length ? `<div class="mis"><h3>${can.length ? '더 볼 수 있는 항목' : '이번에 안 나온 항목'}</h3>${can.length ? `<p>${d.next ? '화면에서 위치를 한두 군데만 지정하면 바로 나와요. 횟수는 줄지 않아요.' : '이 영상을 다시 올려 분석하면 위치를 지정할 수 있어요. 같은 영상은 횟수가 줄지 않아요.'}</p>` : ''}
        ${can.map(([k, n, how]) => `<div class="mi"><div><b>${n}</b><p>${how}${k === 'reach_cm' && d.needTall ? ' 키를 한 번 적어 두면 누르지 않아도 돼요.' : ''}</p>${k === 'reach_cm' && d.needTall ? '<label class="tlb">내 키 <input class="ht" type="number" inputmode="numeric" min="130" max="220" aria-label="내 키"> cm <button class="sq hs" type="button">저장</button></label><p class="hm"></p>' : ''}</div>${d.next ? `<button class="sq it" type="button" data-i="${k}" aria-label="${n} 위치 지정하기">위치<br>지정하기</button>` : ''}</div>`).join('')}
        ${cant.length ? `<p class="mx">${cant.map(q => q[1]).join(', ')}: 그 순간 몸이 가려지거나 흐려서 재지 못했어요.${d.next ? " 아래 '본인 다시 짚기'에서 그 장면의 본인을 누르면 나올 수도 있어요." : ''}</p>` : ''}</div>` : ''}
      ${d.noTall ? '<div class="cmp">키를 저장했어요. 이 영상은 손이나 뛰는 발이 또렷하지 않아 높이를 재지 못했어요. 다음 분석부터 자동으로 재요.</div>' : ''}
      <details><summary>더 보기</summary>${shown.length > (shown[0] === 'reach_cm' ? 5 : 4) ? `<div class="nums">${shown.slice(shown[0] === 'reach_cm' ? 5 : 4).map(tile).join('')}</div>` : ''}
        ${(f.good_points || [])[1] ? `<h3>잘한 점 하나 더</h3><ul><li>${esc(f.good_points[1])}</li></ul>` : ''}${(f.improve_points || []).length > 1 ? `<h3>그다음에 볼 점</h3><ul>${f.improve_points.slice(1).map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
        ${(f.practice_tips || []).length > 1 ? `<h3>연습 방법</h3><ul>${f.practice_tips.slice(1).map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}${f.comment ? `<h3>AI 코치 한마디</h3><p>${esc(f.comment)}</p>` : ''}</details>
      ${d.next ? `<div class="mor">${can.length > 1 ? '<button class="gh nx" type="button">한꺼번에 위치 지정하기</button>' : '<button class="gh nx" type="button">핵심 순간이 어긋났으면 고치기</button>'}<button class="gh rp" type="button">본인 다시 짚기</button><p style="margin-top:6px;font-size:13px">뼈대선이 다른 사람을 따라갔거나 몸을 놓쳤을 때 눌러요.</p></div>` : ''}
      <p class="note">카메라 한 대로 잰 추정치예요. 촬영 각도에 따라 달라질 수 있어요.${d.metrics.reach_cm ? ' 높이는 10~15cm쯤 차이 날 수 있어요.' : ''}${d.track.reach && m === 'spike' && !d.track.ball ? ' 타점은 공 대신 손 위치로 어림했어요.' : ''}${d.track.reach?.by === 'tall' && d.track.reach.tall ? ` 높이는 네트 대신 저장된 키 ${d.track.reach.tall}cm로 쟀어요.` : ''}${d.left != null ? ` 오늘 새 영상을 ${d.left}번 더 분석할 수 있어요. 같은 영상은 횟수가 줄지 않아요.` : ''}</p>
      ${fresh ? '<a class="go" style="display:flex;align-items:center;justify-content:center;text-decoration:none" href="index.html#diary">배구일기 쓰러 가기</a>' : ''}<button class="gh cl" type="button">닫기</button>`;
    bd.querySelector('.cl').onclick = close;
    if (d.next) { bd.querySelector('.nx').onclick = d.next.more; bd.querySelector('.rp').onclick = d.next.fix; bd.querySelectorAll('.it').forEach(b => b.onclick = () => d.next.item(b.dataset.i, can.find(q => q[0] === b.dataset.i)[3])); }
    const hs = bd.querySelector('.hs'); if (hs) hs.onclick = () => { const v = Math.round(+bd.querySelector('.ht').value); if (!tallOk(v)) { bd.querySelector('.hm').textContent = '키를 130에서 220 사이 숫자로 적어 주세요.'; return; } hs.disabled = true; d.setTall(v); };
    const go = bd.querySelector('a.go'); if (go) go.onclick = e => { if (window.SvMotion.saving) { e.preventDefault(); (window.showToast || alert)('기록을 저장하는 중이에요. 잠시만요.'); } };
    player(bd, d, T, shots, ev, keys, caps);
  }
  function player(bd, d, T, shots, ev, keys, caps) {
    const my = live, m = d.motion, cv = bd.querySelector('.stage canvas'), x = cv.getContext('2d'), sl = bd.querySelector('.ctl input'), pl = bd.querySelector('.pl'), sp = bd.querySelector('.sp'), zm = bd.querySelector('.zm'), cap = bd.querySelector('.cap'), gr = bd.querySelector('.graph');
    const H = body(T), arm = m === 'spike' || m === 'serve' ? hitArm(T, ev.hit) : null, views = viewOf(T, shots.w, shots.h), n = T.pts.length;
    let zoom = H * 2.3 < shots.h * 0.9, cur = 0, playing = false, tok = 0; const speeds = [0.25, 0.5, 1]; let si = 0;
    const size = () => { const [, , w, h] = zoom ? views[0] : [0, 0, shots.w, shots.h], z = Math.min(2.5, 900 / Math.max(w, h)); cv.width = Math.round(w * z); cv.height = Math.round(h * z); zm.textContent = zoom ? '전체' : '확대'; };
    const bl = bd.querySelector('.bl'); let fl = d.track.fl?.p?.length === n ? d.track.fl.p : null, view = bl ? ballView.get() : 'off', ball = view !== 'off';
    const wide = () => { if (ball && fl && zoom && m !== 'spike' && m !== 'block' && fl.some((p, i) => p && (p[0] < views[i][0] || p[1] < views[i][1] || p[0] > views[i][0] + views[i][2]))) zoom = false; }; // 토스와 리시브는 공이 화면 밖으로 나가면 전체로 보여 줌
    const blSay = t => { if (!bl) return; const b = bd.querySelector('.bs'); b.textContent = t || ''; b.style.display = t ? '' : 'none'; bl.querySelectorAll('button').forEach(q => q.setAttribute('aria-checked', String(q.dataset.b === (fl ? view : 'off')))); };
    const at = i => keys.find(k => ev[k] === i);
    const seenJ = (i, js) => T.q[i] && js.every(k => T.pts[i][k][2] >= 0.5);
    async function draw(i) {
      const t = ++tok, ld = bd.querySelector('.ld'); if (!shots.blobs[i]) { const say = () => { if (t === tok && ld) ld.textContent = `영상 불러오는 중 ${Math.round((shots.done || 0) / shots.blobs.length * 100)}%`; }; say(); shots.onp = say; }
      const img = await pic(shots, i); if (ld && t === tok) ld.textContent = ''; if (t !== tok || my !== live) return;
      const [vx, vy, vw, vh] = zoom ? views[i] : [0, 0, shots.w, shots.h], z = cv.width / vw, k = vw / 400, p = T.pts[i], e = at(i);
      x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#000'; x.fillRect(0, 0, cv.width, cv.height); x.setTransform(z, 0, 0, z, -vx * z, -vy * z); x.drawImage(img, 0, 0, shots.w, shots.h); img.close?.();
      if (arm != null) { x.beginPath(); let on = false; for (let j = Math.max(0, i - Math.round(0.45 / T.dt)); j <= i; j++) { const mv = z => { const w = T.pts[z][J.wr[arm]]; if (!T.off) return w; const a = T.off(i), b = T.off(z); return [w[0] + a[0] - b[0], w[1] + a[1] - b[1], w[2]]; }, q = mv(j), b4 = mv(Math.max(0, j - 1)); if (!T.q[j] || q[2] < 0.5 || dist(q, b4) > H * 0.3) { on = false; continue; } on ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]); on = true; } x.strokeStyle = 'rgba(248,190,52,.7)'; x.lineWidth = 2.5 * k; x.stroke(); }
      if (ball && fl) { const F = T.off ? fl.map((q, j) => { if (!q) return q; const a = T.off(i), b = T.off(j); return [q[0] + a[0] - b[0], q[1] + a[1] - b[1], q[2]]; }) : fl; view === 'tail' ? drawTail(x, F, i, k, 0.6 / T.dt) : drawFlight(x, F, i, k); } // 카메라가 움직였으면 지나온 길도 지금 화면에 맞춰 옮김
      drawBones(x, p, T.q[i], arm, k);
      const an = (js) => { if (seenJ(i, js)) drawAngle(x, ...js.map(q => p[q]), k, Math.round(angle(...js.map(q => p[q]))) + '°'); };
      if (e === 'hit') drawMarks(x, m, ball && fl && fl[i] && m !== 'block' && !d.track.reach ? { ...d.track, ball: null, hand: null } : d.track, k);
      if (e === 'hit') { const a = arm ?? (p[5][2] + p[3][2] >= p[6][2] + p[4][2] ? 0 : 1); an([J.sh[a], J.el[a], J.wr[a]]); if (arm == null && m !== 'block') an([J.hip[a], J.kn[a], J.an[a]]); }
      if (e === 'land' || e === 'ready') { const a = p[9][2] + p[11][2] >= p[10][2] + p[12][2] ? 0 : 1; an([J.hip[a], J.kn[a], J.an[a]]); }
      if (e === 'cock' && arm != null) an([J.sh[arm], J.el[arm], J.wr[arm]]);
      sl.value = i; bd.querySelectorAll('.ec button').forEach(b => b.classList.toggle('on', b.dataset.k === e));
      if (e) { // 설명은 몸과 공이 없는 위나 아래 빈 곳에
        cap.innerHTML = `<p><b>${evName(m, e)}</b>${esc(caps[e] || '')}</p>`;
        const tr = d.track, ys = p.slice(1).map(q => q[1]), hi = [Math.min(...ys, p[0][1] - H * 0.08)], sh = cv.clientHeight;
        if (e === 'hit') for (const q of [tr.ball, tr.tip, tr.hand]) if (q) hi.push(q[1] - H * (tr.reach ? 0.24 : 0.1));
        const top = (Math.min(...hi) - vy) / vh * sh, bot = sh - (Math.max(...ys) + H * 0.03 - vy) / vh * sh;
        cap.classList.toggle('up', top > bot);
      }
      cap.classList.toggle('on', !!e);
      graph(i);
    }
    const hy = steady(T, ev.hit).pts.map(p => hipOf(p)[1]), ref = hy[ev.takeoff ?? 0];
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
      playing = true; icon(); if (cur >= n - 1) cur = 0; bd.querySelector('.stage').scrollIntoView({ block: 'start', behavior: 'smooth' }); const run = play.run = {};
      while (playing && my === live && play.run === run) {
        const t0 = performance.now(); await draw(cur);
        const here = at(cur), wait = here ? 1500 + (caps[here] || '').length * 75 : T.dt / speeds[si] * 1000; await new Promise(r => setTimeout(r, Math.max(0, wait - (performance.now() - t0))));
        if (!playing || play.run !== run) return; if (cur >= n - 1) { playing = false; icon(); return; }
        cur = Math.min(n - 1, cur + Math.max(1, Math.round(speeds[si] * 0.034 / T.dt)));
        const skipped = keys.map(k => ev[k]).filter(q => q > +sl.value && q < cur); if (skipped.length) cur = Math.min(...skipped);
      }
    }
    pl.onclick = play; sp.onclick = () => { si = (si + 1) % 3; sp.textContent = speeds[si] + '배'; }; zm.onclick = () => { zoom = !zoom; size(); draw(cur); };
    sl.oninput = () => { playing = false; icon(); cur = +sl.value; draw(cur); };
    bd.querySelectorAll('.ec button').forEach(b => b.onclick = () => { playing = false; icon(); cur = ev[b.dataset.k]; draw(cur); });
    if (bl) bl.querySelectorAll('button').forEach(b => b.onclick = async () => {
      const set = () => { view = b.dataset.b; ball = view !== 'off'; ballView.set(view); wide(); size(); blSay(); draw(cur); }, hold = v => bl.querySelectorAll('button').forEach(q => q.disabled = v);
      if (fl) return set(); if (b.dataset.b === 'off') return;
      hold(true); blSay('공을 찾는 중 0%'); // 예전 기록이거나 못 찾았던 영상이면 눌렀을 때 찾음
      try { const A = await ballLook(shots, T.t, T.dt, v => blSay(`공을 찾는 중 ${Math.round(v * 100)}%`), () => my === live); if (my !== live) return; const got = A ? await flight(T, A, m, ev.hit, shots, () => my === live) : null; if (my !== live) return; if (got) { fl = got.p; hold(false); set(); } else blSay('이 영상에서는 공을 찾지 못했어요.'); }
      catch (e) { console.error(e); if (my === live) { blSay('공을 찾지 못했어요. 다시 눌러 보세요.'); hold(false); } }
    });
    blSay(); wide(); size(); cur = ev.hit; draw(cur);
  }

  /* ---------- 성장 기록에서 다시 보기 ---------- */
  async function replay(recordId, getBlob, o2) {
    const bd = shell('움직임 다시 보기'); onClose = o2?.onClose || null; const my = live, alive = () => my === live;
    bd.innerHTML = '<h2>기록을 불러오는 중이에요</h2><div class="spinner" style="margin:28px auto"></div>';
    const prefs = loadTall(); let film = null; const blob = () => film ??= getBlob();
    try { // 결과를 먼저 보여 주고 영상은 그 뒤에서 받음. 이 기기에서 본 적이 있으면 받지 않음
      const [r, had] = await Promise.all([motionApi('get', { record_id: recordId }), cacheGet(recordId)]); if (!alive()) return; if (!r.ok) return errorView(bd, r.message);
      const d = r.data, k = d.track, mo = MO[d.motion], hit1 = had && had.n === k.t.length && Math.abs(had.t0 - k.t[0]) < 0.002 && had.w === k.w && had.h === k.h;
      const shots = { w: k.w, h: k.h, blobs: hit1 ? had.blobs : new Array(k.t.length), cam: k.cam || null };
      last = { shots, t: k.t };
      if (!hit1) (async () => {
        try { const v = await openVideo(await blob(), root, true); if (!alive()) return; const e = k.ev; await fill(v, k.t, shots, [e.hit, ...Object.values(e)].filter(i => Number.isInteger(i) && i >= 0 && i < k.t.length), alive); if (alive()) await cachePut(recordId, shots, k.t); }
        catch (e) { console.error(e); shots.dead = e; wake(shots); if (alive()) { const l = bd.querySelector('.ld'); if (l) l.textContent = '영상을 불러오지 못했어요'; } }
      })();
      if (d.id && o2?.onResult) { // 다시 올리지 않고 여기서 바로 위치를 지정할 수 있게 준비
        const o = { blob, motion: d.motion, redo: d.id, prefs, sig: null, onResult: o2.onResult, onClose: o2.onClose }, T = unpack(k), { hit, ...ev } = k.ev, old = !('netH' in k);
        if (old) for (const q in ev) if (q !== 'toss') delete ev[q]; // 초기 기록에는 확인하지 않은 순간이 섞여 있어 다시 물음
        const base = { t: k.t, dt: k.dt, hit, T, kept: { ev, mk: { ball: k.ball || null, tip: k.tip || null, net: k.net || null }, tag: d.toss_tag || '', netH: k.netH || 0 } };
        if (k.netH) try { localStorage.getItem('sv_net_h') || localStorage.setItem('sv_net_h', k.netH); } catch { /* 저장 안 돼도 계속 */ }
        const ctx = { anchors: {}, ready: async () => {
          ctx.lm = await progressLoad(bd, loadModel()); if (!shots.cam) await camOf(shots, progress(bd, '장면을 준비하고 있어요', '잠깐이면 돼요.'), alive);
        } };
        d.next = steps(o, mo, bd, shots, base, ctx, T.q.reduce((s, q) => s + q, 0) / T.q.length, alive);
        const t = await Promise.race([o.prefs, new Promise(q => setTimeout(q, 2500))]); if (!alive()) return;
        tallHook(o, bd, shots, T, k.ev, { ball: k.ball, tip: k.tip, hand: k.hand || null, net: k.net, netH: k.netH || 0, tall: tallOk(t?.tall) ? t.tall : 0 }, d, d.id, alive);
      }
      result(bd, d, shots, false);
    } catch (e) { console.error(e); if (alive()) errorView(bd, '영상을 불러오지 못했어요. 잠시 후 다시 해 보세요.'); }
  }
  async function motionApi(action, body) {
    const c = window.SV_CONFIG || {}, url = CFG.api || (c.API_URL || '').replace(/sv-api$/, 'sv-motion');
    try {
      const r = await fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('sv_token') || '') }, body: JSON.stringify({ action, ...body }) });
      return await r.json();
    } catch { return { ok: false, message: '인터넷 연결을 확인해 주세요.' }; }
  }
  window.SvMotion = { open, replay, close, remember, forget, sign, api: motionApi, load: loadModel, saving: false, _t: { guess, measure, unpack, body, facing } };
})();
