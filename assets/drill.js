/* 슬기로운 배구생활 · 훈련 프로그램 공통 엔진 (assets/drill.js)
   - 코트·강사·연수생·공 그리기, 단계별 애니메이션 재생기
   - 훈련 미리보기 창 (DRILL.open), 훈련 고르기 창 (DRILL.pick)
   - 공지 글 속 [[훈련:번호 제목]] 표시를 [미리보기] 버튼으로 바꾸기 (DRILL.renderText)
   drill.html(만들기), index.html(연수생), admin.html(강사)에서 함께 씁니다. */
(function () {
  const SB_URL = 'https://pqjuvuflinnrpemqcafl.supabase.co';
  const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBxanV2dWZsaW5ucnBlbXFjYWZsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg0NzAzMjQsImV4cCI6MjA5NDA0NjMyNH0.E4sJv1gM9TbWG-2o90aH8wJXZMLRY_uLQ9fgWARX1Ro';

  const COLORS = { coach: '#e11d48', player: '#2563eb', ball: '#d97706', cone: '#f97316' };
  const TYPE_NAME = { coach: '강사', player: '연수생', ball: '공', cone: '콘', text: '설명', shape: '도형' };
  // 설명·도형 (코트 위 표시). 위치는 모든 단계 같음, 단계별로 숨길 수 있음(step.hide)
  const NOTE = t => t === 'text' || t === 'shape';
  const SHAPES = { rect: '네모 구역', circle: '동그라미', arrow: '화살표' };
  const SHAPE_COLORS = ['#F8BE34', '#ffffff', '#e11d48', '#2563eb', '#16a34a', '#111827'];
  const TEXT_STYLES = { white: { bg: '#ffffff', fg: '#111827', name: '흰 상자' }, navy: { bg: '#0B2A5E', fg: '#ffffff', name: '남색 상자' }, yellow: { bg: '#F8BE34', fg: '#0B2A5E', name: '노란 상자' }, plain: { bg: null, fg: '#ffffff', name: '글자만' } };
  const TEXT_SIZES = { s: { k: .32, name: '작게' }, m: { k: .45, name: '보통' }, l: { k: .65, name: '크게' } };
  // 동작 분류 (편집기 버튼 순서). pose: 코트 위에서 보이는 자세·효과
  const ACTION_GROUPS = [
    ['이동', ['이동', '달리기', '대기', '맨 뒤로', '공 줍기']],
    ['리시브', ['리시브 준비', '언더 리시브', '오버 리시브']],
    ['패스·토스', ['언더 패스', '오버 패스', '토스', '공 던져주기']],
    ['공격', ['스파이크', '페인트', '서브', '점프 서브']],
    ['수비', ['수비 준비', '디그', '다이빙 디그', '커버']],
    ['블로킹', ['블로킹', '2인 블로킹', '블로킹 준비']],
  ];
  const ACTIONS = ACTION_GROUPS.flatMap(g => g[1]);
  const POSE = {};
  [['block', ['블로킹', '2인 블로킹']], ['spike', ['스파이크', '페인트', '점프 서브']], ['low', ['리시브 준비', '언더 리시브', '언더 패스', '수비 준비', '디그', '커버']],
   ['over', ['오버 리시브', '오버 패스', '토스', '블로킹 준비']], ['dive', ['다이빙 디그']], ['throw', ['공 던져주기', '서브']]]
    .forEach(([k, l]) => l.forEach(a => POSE[a] = k));
  const JUMP = { block: .6, spike: .55 };
  const ARCS = { high: { h: 2.4, name: '높게' }, mid: { h: 1.2, name: '보통' }, line: { h: 0, name: '직선(강하게)' } };
  const BENDS = { 0: '직선', 1.3: '왼쪽으로 돌아서', '-1.3': '오른쪽으로 돌아서' };
  const VIEWS = { full: { x: -1.4, y: -2.0, w: 20.8, h: 13.0, name: '전체 코트' }, half: { x: 6.6, y: -2.0, w: 13.0, h: 13.0, name: '반쪽 코트' } };
  const CATS = ['리시브', '토스', '스파이크', '서브', '블로킹', '수비', '워밍업', '게임', '기타'];
  const DURS = { 0.9: '빠르게', 1.4: '보통', 2.2: '천천히' };
  const TOKEN = /\[\[훈련:(\d+)[^\]]*\]\]/g;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = o => JSON.parse(JSON.stringify(o));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

  /* ---------- 서버 읽기·쓰기 (공개 함수) ---------- */
  async function rpc(fn, args = {}) {
    let r;
    try {
      r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY },
        body: JSON.stringify(args)
      });
    } catch (e) { throw new Error('서버에 연결할 수 없어요. 인터넷 연결을 확인해 주세요.'); }
    const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) {}
    if (!r.ok) throw new Error((j && (j.message || j.hint)) || ('서버 오류 (' + r.status + ')'));
    return j;
  }
  const cache = {};
  async function get(id) {
    if (cache[id]) return cache[id];
    const rows = await rpc('drill_get', { p_id: +id });
    if (!rows || !rows.length) throw new Error('이 훈련 프로그램을 찾을 수 없어요. 삭제되었을 수 있어요.');
    const d = rows[0]; d.data = normalize(d.data);
    return (cache[id] = d);
  }
  const list = () => rpc('drill_list');

  function normalize(prog) {
    prog = prog || {};
    prog.v = 1;
    prog.court = VIEWS[prog.court] ? prog.court : 'full';
    prog.objects = Array.isArray(prog.objects) ? prog.objects : [];
    prog.steps = Array.isArray(prog.steps) && prog.steps.length ? prog.steps : [{ caption: '', dur: 1.4, pos: {}, act: {}, arc: {}, bend: {} }];
    prog.steps.forEach(s => { s.pos = s.pos || {}; s.act = s.act || {}; s.arc = s.arc || {}; s.bend = s.bend || {}; s.hide = s.hide || {}; s.dur = +s.dur || 1.4; s.caption = s.caption || ''; });
    prog.objects.forEach(o => {
      if (o.type === 'text') { o.text = String(o.text ?? o.label ?? '설명'); o.style = TEXT_STYLES[o.style] ? o.style : 'white'; o.size = TEXT_SIZES[o.size] ? o.size : 'm'; }
      if (o.type === 'shape') { o.kind = SHAPES[o.kind] ? o.kind : 'rect'; o.color = o.color || '#F8BE34'; o.w = +o.w || 3; o.h = +o.h || 2; o.dx = isFinite(+o.dx) && o.dx !== undefined ? +o.dx : 2.5; o.dy = isFinite(+o.dy) && o.dy !== undefined ? +o.dy : 0; o.fill = o.fill !== false; o.dash = !!o.dash; }
    });
    if (prog.queue && !(prog.queue.slots && prog.queue.slots.length)) prog.queue = null;
    return prog;
  }

  /* ---------- AI 초안(script) → 프로그램 ----------
     AI 결과는 그대로 믿지 않고: 모르는 대상·동작은 버리고, 좌표는 코트 범위로, 빠진 위치는 앞 단계에서 이어 받음 */
  const r2 = v => Math.round(v * 100) / 100;
  const num = v => typeof v === 'number' ? v : parseFloat(v);
  const pt = v => {
    const a = Array.isArray(v) ? v : (v && typeof v === 'object' ? [v.x, v.y] : null);
    if (!a || !isFinite(num(a[0])) || !isFinite(num(a[1]))) return null;
    return { x: r2(Math.max(-1.2, Math.min(19.2, num(a[0])))), y: r2(Math.max(-1.6, Math.min(10.6, num(a[1])))) };
  };
  const handAt = p => ({ x: r2(p.x + (p.x > 9 ? -.38 : .38)), y: r2(p.y - .38) });
  const isPerson = o => o && (o.type === 'coach' || o.type === 'player');
  // 공을 들고 있는 사람 (공이 사람 0.8m 안)
  function holderOf(prog, pos, ballId) {
    let best = null, bd = .8;
    for (const o of prog.objects) if (isPerson(o) && pos[o.id] && pos[ballId]) { const d = dist(pos[o.id], pos[ballId]); if (d < bd) { bd = d; best = o.id; } }
    return best;
  }
  // AI가 준 단계들(raw)을 시작 상태(startPos)에서 이어서 만든 단계 배열로
  function buildSteps(raw, objects, map, startPos, startHolder, first) {
    const steps = [], holder = { ...(startHolder || {}) };
    let cur = clone(startPos || {});
    raw.forEach((st, k) => {
      st = st && typeof st === 'object' ? st : {};
      const prev = cur, pos = clone(cur), refs = {}, placed = new Set();
      for (const [rid, v] of Object.entries(st.pos || {})) {
        const id = map[rid]; if (!id) continue;
        const p = pt(v);
        if (p) { pos[id] = p; placed.add(id); }
        else if (typeof v === 'string' && map[v]) refs[id] = map[v];
      }
      if (k === 0 && first) objects.forEach((o, n) => {
        if (!pos[o.id] && !refs[o.id]) pos[o.id] = o.type === 'coach' ? { x: 7.4, y: 4.5 } : o.type === 'cone' ? { x: 12, y: 1 + n % 8 } : { x: 13 + (n % 4) * 1.1, y: 2 + Math.floor(n / 4) * 1.5 };
      });
      // 공: 사람 id로 받은 공은 그 사람 손에, 말 없이 남은 공은 들고 있던 사람을 따라감
      for (const o of objects) if (o.type === 'ball') {
        if (refs[o.id] && pos[refs[o.id]]) { pos[o.id] = handAt(pos[refs[o.id]]); holder[o.id] = refs[o.id]; }
        else if (placed.has(o.id)) holder[o.id] = null;
        else if (holder[o.id] && prev[holder[o.id]] && pos[holder[o.id]] && dist(prev[holder[o.id]], pos[holder[o.id]]) > .05) pos[o.id] = handAt(pos[holder[o.id]]);
        if (!pos[o.id]) pos[o.id] = { x: 9.8, y: 4.5 };
      }
      for (const o of objects) if (!pos[o.id]) pos[o.id] = { x: 12, y: 4.5 };
      const act = {}, arc = {}, bend = {};
      for (const [rid, v] of Object.entries(st.act || {})) { const id = map[rid]; if (id && typeof v === 'string' && v.trim()) act[id] = v.trim().slice(0, 10); }
      for (const [rid, v] of Object.entries(st.arc || {})) { const id = map[rid]; if (id && ARCS[v]) arc[id] = v; }
      for (const [rid, v] of Object.entries(st.bend || {})) { const id = map[rid], n = num(v); if (id && isFinite(n) && n) bend[id] = Math.max(-2, Math.min(2, n)); }
      steps.push({ caption: String(st.caption || '').slice(0, 200), dur: 1.4, pos, act, arc, bend });
      cur = pos;
    });
    return steps;
  }
  function newObjects(list, objects, map, prefix) {
    let pn = objects.filter(o => o.type === 'player').length, cn = objects.filter(o => o.type === 'coach').length;
    const added = [];
    for (const o of (Array.isArray(list) ? list : []).slice(0, 30)) {
      if (!o || !TYPE_NAME[o.type] || (o.id != null && map[String(o.id)])) continue;
      if (objects.length + added.length >= 40) break;
      const id = prefix + (objects.length + added.length);
      if (o.id != null) map[String(o.id)] = id;
      let label = '';
      if (o.type === 'player') { pn++; label = String(o.label || pn).trim().slice(0, 3) || String(pn); }
      if (o.type === 'coach') { cn++; label = String(o.label || (cn > 1 ? '강' + cn : '강사')).trim().slice(0, 3); }
      added.push({ id, type: o.type, label });
    }
    return added;
  }
  function fromScript(j) {
    j = j && typeof j === 'object' ? j : {};
    const map = {}, objects = newObjects(j.objects, [], map, 'g');
    if (!objects.length) throw new Error('AI가 코트에 올릴 사람을 찾지 못했어요. 인원과 위치를 조금 더 써 주세요.');
    const steps = buildSteps((Array.isArray(j.steps) ? j.steps : []).slice(0, 30), objects, map, {}, {}, true);
    if (!steps.length) throw new Error('AI가 단계를 만들지 못했어요. 글을 조금 바꿔서 다시 해 보세요.');
    let queue = null;
    if (j.queue && Array.isArray(j.queue.members) && Array.isArray(j.queue.slots)) {
      const members = j.queue.members.map(x => map[x]).filter(Boolean), slots = j.queue.slots.map(pt).filter(Boolean);
      if (members.length >= 2 && slots.length >= members.length) queue = { members, slots: slots.slice(0, members.length) };
    }
    const allX = steps.flatMap(s => Object.values(s.pos).map(p => p.x));
    const court = j.court === 'half' && Math.min(...allX) >= 7 ? 'half' : 'full';
    return {
      meta: { title: String(j.title || '').slice(0, 100), category: CATS.includes(j.category) ? j.category : '기타', description: String(j.description || '').slice(0, 2000) },
      prog: normalize({ court, objects, queue, steps })
    };
  }

  /* ---------- AI 부분 수정: 지금 프로그램을 AI에게 보여 줄 요약 ----------
     mode 'append': k단계 상태에서 이어지는 새 단계 / 'edit': k단계 하나만 고침 (k-1단계 상태 기준) */
  function aiContext(prog, k, mode) {
    const base = mode === 'edit' ? Math.max(0, k - 1) : k;
    const pos = prog.steps[base].pos, state = {};
    for (const o of prog.objects) {
      const p = pos[o.id]; if (!p || NOTE(o.type)) continue;
      const h = o.type === 'ball' ? holderOf(prog, pos, o.id) : null;
      state[o.id] = h || [r2(p.x), r2(p.y)];
    }
    const lab = id => { const o = prog.objects.find(x => x.id === id); return o ? (o.label || TYPE_NAME[o.type]) : id; };
    const cur = prog.steps[k];
    return {
      court: prog.court,
      objects: prog.objects.filter(o => !NOTE(o.type)).map(o => ({ id: o.id, type: o.type, label: o.label })),
      queue: prog.queue ? { members: prog.queue.members, slots: prog.queue.slots.map(s => [s.x, s.y]) } : null,
      steps: prog.steps.map((s, i) => ({ n: i + 1, caption: s.caption || (i === 0 ? '시작 위치' : '') })),
      at: k + 1,
      state,
      current: mode === 'edit' ? { caption: cur.caption, act: Object.fromEntries(Object.entries(cur.act).map(([id, a]) => [lab(id) + '(' + id + ')', a])) } : undefined,
    };
  }
  // 바뀐 위치를 뒤 단계로 이어 줌: 뒤 단계에서 예전 위치 그대로 있던 대상은 새 위치로 (그 대상이 처음 움직일 때까지)
  function carryForward(prog, k, oldPos) {
    const nowPos = prog.steps[k].pos;
    for (const id of Object.keys(nowPos)) {
      const a = oldPos[id], b = nowPos[id];
      if (!a || dist(a, b) < .01) continue;
      for (let i = k + 1; i < prog.steps.length; i++) {
        const p = prog.steps[i].pos[id];
        if (!p || dist(p, a) > .01) break;
        prog.steps[i].pos[id] = { ...b };
      }
    }
  }
  // AI 결과를 지금 프로그램에 적용 (prog를 직접 바꿈). 돌려주는 값: 새로 생긴 단계 수
  function applyAi(prog, k, mode, script) {
    script = script && typeof script === 'object' ? script : {};
    const map = {};
    prog.objects.forEach(o => map[o.id] = o.id);
    const added = newObjects(script.new_objects, prog.objects, map, 'a' + Date.now().toString(36).slice(-3));
    const raw = (Array.isArray(script.steps) ? script.steps : []).slice(0, mode === 'edit' ? 1 : 20);
    if (!raw.length) throw new Error('AI가 단계를 만들지 못했어요. 글을 조금 바꿔서 다시 해 보세요.');
    const base = mode === 'edit' ? Math.max(0, k - 1) : k;
    const startPos = clone(prog.steps[base].pos), startHolder = {};
    for (const o of prog.objects) if (o.type === 'ball') startHolder[o.id] = holderOf(prog, startPos, o.id);
    // 새 대상은 첫 위치로 모든 단계에 (그 전까지는 제자리에 서 있음)
    const firstPos = {};
    for (const st of raw) for (const [rid, v] of Object.entries((st && st.pos) || {})) { const id = map[rid], p = pt(v); if (id && p && added.some(a => a.id === id) && !firstPos[id]) firstPos[id] = p; }
    for (const a of added) { const p = firstPos[a.id] || { x: 12, y: 1 }; prog.objects.push(a); prog.steps.forEach(s => s.pos[a.id] = { ...p }); startPos[a.id] = { ...p }; }
    const all = prog.objects;
    const steps = buildSteps(raw, all, map, startPos, startHolder, false);
    if (mode === 'edit') {
      if (k === 0) { // 시작 위치를 고치면 그 위치를 그대로 쓰고 동작·궤적은 비움
        const oldPos = clone(prog.steps[0].pos);
        prog.steps[0] = { ...steps[0], act: {}, arc: {}, bend: {}, dur: prog.steps[0].dur, hide: { ...prog.steps[0].hide } };
        carryForward(prog, 0, oldPos);
      } else {
        const oldPos = clone(prog.steps[k].pos);
        prog.steps[k] = { ...steps[0], dur: prog.steps[k].dur, hide: { ...prog.steps[k].hide } };
        carryForward(prog, k, oldPos);
      }
      return 1;
    }
    steps.forEach(st => st.hide = { ...prog.steps[k].hide }); // 보이던 설명·도형은 계속 보이게
    prog.steps.splice(k + 1, 0, ...steps);
    // 새 단계로 자리를 옮긴 대상은 뒤에 원래 있던 단계에서도 그 자리에 있도록
    carryForward(prog, k + steps.length, prog.steps[k].pos);
    return steps.length;
  }

  /* ---------- 연수생 끝까지 반복 ----------
     [a..b] 단계(한 사람 차례)를 사람만 바꿔 times번 이어 붙임.
     줄(queue)이 있으면 a단계 시작 때 줄 순서대로, 없으면 연수생 번호 순서대로 한 칸씩 다음 사람에게. */
  function cycleOrder(prog, a) {
    const pos = prog.steps[Math.max(0, a - 1)].pos;
    const players = prog.objects.filter(o => o.type === 'player');
    if (prog.queue && prog.queue.members.length >= 2) {
      const ms = prog.queue.members.filter(id => pos[id]);
      const slotOf = id => { let bi = 999, bd = .6; prog.queue.slots.forEach((s, i) => { const d = dist(s, pos[id]); if (d < bd) { bd = d; bi = i; } }); return bi; };
      const onSlot = ms.filter(id => slotOf(id) < 999).sort((x, y) => slotOf(x) - slotOf(y));
      const off = ms.filter(id => slotOf(id) === 999);
      return [...off, ...onSlot];
    }
    const n = o => { const v = parseInt(o.label, 10); return isNaN(v) ? 999 : v; };
    return players.sort((x, y) => n(x) - n(y) || x.label.localeCompare(y.label)).map(o => o.id);
  }
  function activeIn(prog, a, b, order) {
    let best = order[0], bm = -1;
    for (const id of order) {
      let m = 0;
      for (let i = a; i <= b; i++) { const p = prog.steps[i - 1] && prog.steps[i - 1].pos[id], q = prog.steps[i].pos[id]; if (p && q) m += dist(p, q); if (prog.steps[i].act[id]) m += .5; }
      if (m > bm) { bm = m; best = id; }
    }
    return best;
  }
  function repeatInfo(prog, a, b) {
    a = Math.max(1, a);
    const order = cycleOrder(prog, a);
    if (order.length < 2) return null;
    const act = activeIn(prog, a, b, order);
    // 이 차례가 이미 몇 번째 사람인지: 번호가 있으면 번호, 없으면 순서
    const labelOf = id => (prog.objects.find(o => o.id === id) || {}).label || '';
    const byLabel = order.slice().sort((x, y) => (parseInt(labelOf(x), 10) || 999) - (parseInt(labelOf(y), 10) || 999));
    const done = byLabel.indexOf(act) + 1;
    return { order, active: act, activeLabel: labelOf(act), left: Math.max(0, order.length - done), total: order.length };
  }
  // 설명 속 사람 번호 바꾸기 (lab: 이름표 → 새 이름표). 한 번에 바꿔서 2→3, 3→4가 겹치지 않게.
  //   "2번", "2번째", "두 번째", "두번째", "둘째", "세터번" 모두
  const ORD = ['', '첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두', '열세', '열네', '열다섯', '열여섯', '열일곱', '열여덟', '열아홉', '스무'];
  const ORD2 = ['', '첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째', '아홉째', '열째', '열한째', '열두째', '열셋째', '열넷째', '열다섯째', '열여섯째', '열일곱째', '열여덟째', '열아홉째', '스무째'];
  const byLen = a => a.slice(1).sort((x, y) => y.length - x.length).join('|');
  const RE_LABEL = new RegExp(`(${byLen(ORD)})(\\s?)번째|(${byLen(ORD2)})|(\\d+)번|([^\\s\\d,.()]{1,3})번`, 'g');
  function relabel(text, lab) {
    const to = n => { const m = lab[String(n)]; return m != null && /^\d+$/.test(m) ? +m : null; };
    return String(text || '').replace(RE_LABEL, (all, ow, sp, o2, dg, wl) => {
      if (ow) { const m = to(ORD.indexOf(ow)); return m == null ? all : (ORD[m] ? ORD[m] + sp + '번째' : m + '번째'); }
      if (o2) { const m = to(ORD2.indexOf(o2)); return m == null ? all : (ORD2[m] || m + '번째'); }
      if (dg) return lab[dg] != null ? lab[dg] + '번' : all;
      return lab[wl] != null ? lab[wl] + '번' : all;
    });
  }
  function repeatSteps(prog, a, b, times) {
    a = Math.max(1, a);
    const order = cycleOrder(prog, a), n = order.length;
    if (n < 2 || times < 1) return 0;
    const labelOf = id => (prog.objects.find(o => o.id === id) || {}).label || '';
    const tpl = prog.steps.slice(a, b + 1).map(s => clone(s));
    const out = [];
    for (let r = 1; r <= times; r++) {
      const sig = {}; order.forEach((id, i) => sig[id] = order[(i + r) % n]); // 역할 이동: i번째 자리 → i+r번째 사람
      const lab = {}; order.forEach(id => { if (labelOf(id)) lab[labelOf(id)] = labelOf(sig[id]); });
      for (const s of tpl) {
        const ns = { caption: s.caption, dur: s.dur, pos: {}, act: {}, arc: { ...s.arc }, bend: {}, hide: { ...s.hide } };
        for (const [id, p] of Object.entries(s.pos)) ns.pos[sig[id] || id] = { ...p };
        for (const [id, v] of Object.entries(s.act)) ns.act[sig[id] || id] = v;
        for (const [id, v] of Object.entries(s.bend)) ns.bend[sig[id] || id] = v;
        // 설명 속 "2번" → "3번" (한꺼번에 바꿔서 2→3, 3→4가 겹치지 않게)
        ns.caption = relabel(s.caption, lab);
        out.push(ns);
      }
    }
    prog.steps.splice(b + 1, 0, ...out);
    return out.length;
  }

  /* ---------- 예시 프로그램 ---------- */
  function sampleProgram() {
    const coach = { x: 7.4, y: 4.5 }, hand = { x: 7.78, y: 4.12 }, recv = { x: 11.8, y: 4.5 }, recvHand = { x: 11.42, y: 4.12 };
    const slots = [{ x: 14, y: 4.5 }, { x: 15, y: 4.5 }, { x: 16, y: 4.5 }, { x: 17, y: 4.5 }];
    let prev = { c: coach, p1: slots[0], p2: slots[1], p3: slots[2], p4: slots[3], b1: hand, k1: { x: 11.8, y: 3.2 }, k2: { x: 11.8, y: 5.8 } };
    const S = (caption, patch, act = {}, arc = {}, bend = {}) => { const pos = clone(prev); Object.assign(pos, clone(patch)); prev = pos; return { caption, dur: 1.4, pos, act, arc, bend }; };
    const steps = [
      S('시작 대형: 강사는 네트 건너편, 연수생은 한 줄로 섭니다.', {}),
      S('1번이 앞으로 나와 리시브 자세로 준비합니다.', { p1: recv }, { p1: '이동' }),
      S('강사가 1번에게 공을 던져줍니다.', { b1: recvHand }, { c: '공 던져주기', p1: '리시브 준비' }, { b1: 'high' }),
      S('1번이 언더 패스로 강사에게 공을 돌려보냅니다.', { b1: hand }, { p1: '언더 패스' }, { b1: 'high' }),
      S('1번은 줄 맨 뒤로 가고, 나머지는 한 칸씩 앞으로 옵니다.', { p1: slots[3], p2: slots[0], p3: slots[1], p4: slots[2] }, { p1: '맨 뒤로' }, {}, { p1: 1.3 }),
      S('2번이 앞으로 나와 리시브 준비.', { p2: recv }, { p2: '이동' }),
      S('강사가 2번에게 공을 던져줍니다. 같은 방법으로 계속 반복!', { b1: recvHand }, { c: '공 던져주기', p2: '리시브 준비' }, { b1: 'high' })
    ];
    return normalize({
      court: 'full',
      objects: [
        { id: 'c', type: 'coach', label: '강사' },
        { id: 'p1', type: 'player', label: '1' }, { id: 'p2', type: 'player', label: '2' }, { id: 'p3', type: 'player', label: '3' }, { id: 'p4', type: 'player', label: '4' },
        { id: 'b1', type: 'ball', label: '' }, { id: 'k1', type: 'cone', label: '' }, { id: 'k2', type: 'cone', label: '' }
      ],
      queue: { slots, members: ['p1', 'p2', 'p3', 'p4'] },
      steps
    });
  }
  const SAMPLE = {
    id: 'sample', title: '예시) 줄 서서 차례로 언더 리시브', author: '예시', category: '리시브',
    description: '강사가 던져준 공을 앞사람이 언더 패스로 돌려보내고, 받은 사람은 줄 맨 뒤로 갑니다.\n처음 만드는 강사님은 이 예시를 복사해서 고쳐 보세요.', data: sampleProgram()
  };

  /* ---------- 그리기 ---------- */
  const NS = 'http://www.w3.org/2000/svg';
  function S(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
  let svgSeq = 0;
  function makeSvg() {
    const svg = S('svg', {});
    const pre = 'drm' + (svgSeq++);
    const defs = S('defs', {}, svg);
    for (const k of ['coach', 'player', 'ball']) {
      const m = S('marker', { id: pre + k, viewBox: '0 0 10 10', refX: '6', refY: '5', markerWidth: '4.2', markerHeight: '4.2', orient: 'auto' }, defs);
      S('path', { d: 'M0,0 L10,5 L0,10 z', fill: COLORS[k] }, m);
    }
    svg._pre = pre;
    svg._g = { court: S('g', {}, svg), slots: S('g', {}, svg), anno: S('g', {}, svg), trails: S('g', {}, svg), objs: S('g', {}, svg), notes: S('g', {}, svg), badges: S('g', { 'pointer-events': 'none' }, svg) };
    svg._view = null;
    return svg;
  }
  function drawCourt(svg, court) {
    if (svg._view === court) return;
    svg._view = court;
    const v = VIEWS[court], g = svg._g.court; g.innerHTML = '';
    svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
    S('rect', { x: -10, y: -10, width: 40, height: 30, fill: '#24606d' }, g);
    S('rect', { x: 0, y: 0, width: 18, height: 9, fill: '#e49b55' }, g);
    const L = { stroke: '#fff', 'stroke-width': .08, fill: 'none' };
    S('rect', { x: 0, y: 0, width: 18, height: 9, ...L }, g);
    S('line', { x1: 6, y1: 0, x2: 6, y2: 9, ...L }, g);
    S('line', { x1: 12, y1: 0, x2: 12, y2: 9, ...L }, g);
    for (const x of [6, 12]) for (const s of [-1, 1]) { const y0 = s < 0 ? 0 : 9; S('line', { x1: x, y1: y0 + s * .25, x2: x, y2: y0 + s * 1.75, stroke: '#fff', 'stroke-width': .06, 'stroke-dasharray': '.15 .2' }, g); }
    S('line', { x1: 9, y1: -1, x2: 9, y2: 10, stroke: '#0f172a', 'stroke-width': .07 }, g);
    S('line', { x1: 9, y1: -1, x2: 9, y2: 10, stroke: '#f8fafc', 'stroke-width': .18, 'stroke-dasharray': '.06 .1', opacity: .55 }, g);
    for (const y of [-1, 10]) S('circle', { cx: 9, cy: y, r: .2, fill: '#0f172a' }, g);
    const t = S('text', { x: 9, y: -1.45, 'font-size': .42, fill: 'rgba(255,255,255,.7)', 'text-anchor': 'middle', 'font-weight': 700 }, g); t.textContent = '네트';
  }
  function bendCtrl(a, b, bend) {
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
    return { x: (a.x + b.x) / 2 + (dy / L) * bend * 2, y: (a.y + b.y) / 2 - (dx / L) * bend * 2 };
  }
  function stateAt(prog, i, t, o) {
    const s = prog.steps[i], b = s.pos[o.id] || { x: 9, y: 4.5 };
    const p = i > 0 ? (prog.steps[i - 1].pos[o.id] || b) : null;
    if (!p || t >= 1) return { x: b.x, y: b.y, lift: 0 };
    const d = dist(p, b);
    if (o.type === 'ball') {
      const h = d < 0.3 ? 0 : Math.min(ARCS[s.arc[o.id] || 'mid'].h, d * 0.9);
      return { x: p.x + (b.x - p.x) * t, y: p.y + (b.y - p.y) * t, lift: h * 4 * t * (1 - t) };
    }
    const e = ease(t), bend = +s.bend[o.id] || 0;
    if (bend && d > 0.3) {
      const c = bendCtrl(p, b, bend), u = 1 - e;
      return { x: u * u * p.x + 2 * u * e * c.x + e * e * b.x, y: u * u * p.y + 2 * u * e * c.y + e * e * b.y, lift: 0 };
    }
    return { x: p.x + (b.x - p.x) * e, y: p.y + (b.y - p.y) * e, lift: 0 };
  }
  /* 동작 자세: 점프 높이, 몸 낮춤, 바라보는 방향, 손 모양 */
  function poseAt(prog, i, t, o) {
    const s = prog.steps[i], act = s.act[o.id], kind = POSE[act] || null;
    const none = { kind: null, jump: 0, low: 0, dive: 0, angle: 0, show: false };
    if (!kind) return none;
    const prev = i > 0 ? prog.steps[i - 1] : null;
    const b = s.pos[o.id], a = prev ? (prev.pos[o.id] || b) : b;
    // 동작 진행도: 움직이는 사람은 이동 후반에, 제자리면 단계 내내
    const moved = dist(a, b) > .3;
    let u = t >= 1 || !prev ? 1 : moved ? Math.max(0, (t - .5) / .5) : t;
    // 바라보는 방향: 이 단계에 오가는 공 쪽, 없으면 네트 쪽
    let face = { x: 9, y: b.y };
    if (prev) for (const ob of prog.objects) {
      if (ob.type !== 'ball') continue;
      const ba = prev.pos[ob.id], bb = s.pos[ob.id];
      if (!ba || !bb || dist(ba, bb) < .3) continue;
      if (dist(bb, b) < 1.1) { face = ba; break; }
      if (dist(ba, a) < 1.1) { face = bb; break; }
    }
    if (dist(face, b) < .2) face = { x: b.x < 9 ? b.x + 1 : b.x - 1, y: b.y };
    const angle = Math.atan2(face.y - b.y, face.x - b.x);
    const jump = JUMP[kind] && t < 1 && prev ? JUMP[kind] * Math.sin(Math.PI * u) : 0;
    const k = Math.min(1, u * 1.6);
    return { kind, jump, angle, low: (kind === 'low' || kind === 'dive') ? k : 0, dive: kind === 'dive' ? k : 0, show: u > .25 || t >= 1 };
  }
  function drawPose(g, kind, deg, col) {
    const p = S('g', { transform: `rotate(${deg})` }, g);
    const hand = (x, y, r = .1) => S('circle', { cx: x, cy: y, r, fill: '#ffd9b3', stroke: col, 'stroke-width': .045 }, p);
    if (kind === 'block') {
      for (const y of [-.25, .25]) S('rect', { x: .4, y: y - .1, width: .24, height: .2, rx: .07, fill: '#ffd9b3', stroke: col, 'stroke-width': .045 }, p);
      S('path', { d: 'M.72,-.42 L.86,-.48 M.74,0 L.9,0 M.72,.42 L.86,.48', stroke: '#fff', 'stroke-width': .045, 'stroke-linecap': 'round' }, p);
    } else if (kind === 'spike') {
      S('path', { d: 'M.2,-.3 Q.45,-.55 .62,-.36', fill: 'none', stroke: '#ffd9b3', 'stroke-width': .1, 'stroke-linecap': 'round' }, p);
      hand(.62, -.36, .11);
    } else if (kind === 'low' || kind === 'dive') {
      S('rect', { x: .42, y: -.24, width: .16, height: .48, rx: .07, fill: '#ffd9b3', stroke: col, 'stroke-width': .045 }, p);
    } else if (kind === 'over') {
      hand(.5, -.15); hand(.5, .15);
    } else if (kind === 'throw') {
      hand(.52, .24, .11);
    }
  }
  /* 설명·도형 그리기 (편집기에서는 고른 것에 크기·끝점 손잡이) */
  function arrowMarker(svg, color) {
    const id = svg._pre + 'ar' + color.replace(/[^0-9a-z]/gi, '');
    if (!svg.querySelector('#' + id)) {
      const m = S('marker', { id, viewBox: '0 0 10 10', refX: '5', refY: '5', markerWidth: '3.2', markerHeight: '3.2', orient: 'auto' }, svg.querySelector('defs'));
      S('path', { d: 'M0,0 L10,5 L0,10 z', fill: color }, m);
    }
    return id;
  }
  function drawNote(svg, o, p, op, opt) {
    const G = svg._g, sel = opt.selected === o.id, ed = opt.editable;
    if (o.type === 'shape') {
      const g = S('g', { 'data-id': o.id, opacity: op, style: ed ? 'cursor:grab' : '' }, G.anno);
      const st = { stroke: o.color, 'stroke-width': .09, 'stroke-dasharray': o.dash ? '.3 .2' : 'none', fill: o.fill && o.kind !== 'arrow' ? o.color : 'none', 'fill-opacity': .2 };
      if (o.kind === 'rect') S('rect', { x: p.x - o.w / 2, y: p.y - o.h / 2, width: o.w, height: o.h, rx: .18, ...st }, g);
      else if (o.kind === 'circle') S('ellipse', { cx: p.x, cy: p.y, rx: o.w / 2, ry: o.h / 2, ...st }, g);
      else {
        const L = Math.hypot(o.dx, o.dy) || 1, ex = p.x + o.dx - o.dx / L * .2, ey = p.y + o.dy - o.dy / L * .2;
        S('line', { x1: p.x, y1: p.y, x2: p.x + o.dx, y2: p.y + o.dy, stroke: 'transparent', 'stroke-width': .6 }, g); // 잡기 쉽게
        S('line', { x1: p.x, y1: p.y, x2: ex, y2: ey, stroke: o.color, 'stroke-width': .14, 'stroke-linecap': 'round', 'stroke-dasharray': o.dash ? '.35 .25' : 'none', 'marker-end': `url(#${arrowMarker(svg, o.color)})` }, g);
      }
      if (sel && ed) {
        const hs = { r: .2, fill: '#fff', stroke: '#0B2A5E', 'stroke-width': .06, style: 'cursor:nwse-resize' };
        if (o.kind === 'arrow') {
          S('circle', { ...hs, cx: p.x, cy: p.y, 'data-handle': 'start', style: 'cursor:move' }, g);
          S('circle', { ...hs, cx: p.x + o.dx, cy: p.y + o.dy, 'data-handle': 'end', style: 'cursor:move' }, g);
        } else {
          S('rect', { x: p.x - o.w / 2 - .12, y: p.y - o.h / 2 - .12, width: o.w + .24, height: o.h + .24, rx: .2, fill: 'none', stroke: '#fff', 'stroke-width': .05, 'stroke-dasharray': '.12 .08' }, g);
          S('circle', { ...hs, cx: p.x + o.w / 2, cy: p.y + o.h / 2, 'data-handle': 'size' }, g);
        }
      }
      return;
    }
    // 설명 글상자
    const sty = TEXT_STYLES[o.style] || TEXT_STYLES.white, k = (TEXT_SIZES[o.size] || TEXT_SIZES.m).k;
    const lines = String(o.text || '').split('\n').slice(0, 6);
    const w = Math.max(1, ...lines.map(l => [...l].reduce((a, c) => a + (/[\u0000-\u00ff]/.test(c) ? .58 : 1), 0))) * k + k * 1.1;
    const lh = k * 1.3, h = lines.length * lh + k * .7;
    const g = S('g', { 'data-id': o.id, opacity: op, style: ed ? 'cursor:grab' : '' }, G.notes);
    if (sty.bg) S('rect', { x: p.x - w / 2, y: p.y - h / 2, width: w, height: h, rx: k * .45, fill: sty.bg, stroke: 'rgba(0,0,0,.18)', 'stroke-width': .03 }, g);
    lines.forEach((l, j) => {
      const e = S('text', { x: p.x, y: p.y - h / 2 + k * .35 + lh * (j + .5), 'font-size': k, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: sty.fg, 'font-weight': 800, ...(sty.bg ? {} : { stroke: 'rgba(0,0,0,.55)', 'stroke-width': k * .12, 'paint-order': 'stroke' }) }, g);
      e.textContent = l || ' ';
    });
    if (sel && ed) S('rect', { x: p.x - w / 2 - .12, y: p.y - h / 2 - .12, width: w + .24, height: h + .24, rx: k * .5, fill: 'none', stroke: '#fff', 'stroke-width': .05, 'stroke-dasharray': '.12 .08' }, g);
  }
  const labelSize = t => { const n = [...String(t)].length; return n >= 3 ? .27 : n === 2 ? .33 : .44; };

  function renderScene(svg, prog, i, t, opt = {}) {
    drawCourt(svg, prog.court);
    const G = svg._g, s = prog.steps[i], prev = i > 0 ? prog.steps[i - 1] : null;
    G.trails.innerHTML = ''; G.objs.innerHTML = ''; G.badges.innerHTML = ''; G.slots.innerHTML = ''; G.anno.innerHTML = ''; G.notes.innerHTML = '';
    // 설명·도형: 이 단계에서 숨긴 건 안 그림, 이번 단계에 새로 나타나면 서서히
    for (const o of prog.objects) if (NOTE(o.type)) {
      if (s.hide[o.id] && !opt.editable) continue;
      const p = s.pos[o.id]; if (!p) continue;
      const op = s.hide[o.id] ? .28 : prev && prev.hide[o.id] && t < 1 ? Math.max(0, t) : 1; // 편집기에서는 숨긴 것도 흐리게
      drawNote(svg, o, p, op, opt);
    }
    if (opt.editable && prog.queue) {
      prog.queue.slots.forEach((q, k) => {
        S('circle', { cx: q.x, cy: q.y, r: .5, fill: 'none', stroke: 'rgba(255,255,255,.55)', 'stroke-width': .04, 'stroke-dasharray': '.1 .1' }, G.slots);
        if (k === 0) { const e = S('text', { x: q.x, y: q.y + .95, 'font-size': .3, fill: 'rgba(255,255,255,.85)', 'text-anchor': 'middle', 'font-weight': 700 }, G.slots); e.textContent = '줄 맨 앞'; }
      });
    }
    if (opt.trails && prev) {
      for (const o of prog.objects) {
        const a = prev.pos[o.id], b = s.pos[o.id];
        if (!a || !b || dist(a, b) < 0.15 || o.type === 'cone' || NOTE(o.type)) continue;
        const k = o.type, col = COLORS[k];
        if (o.type === 'ball') {
          const h = Math.min(ARCS[s.arc[o.id] || 'mid'].h, dist(a, b) * 0.9);
          const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - h * 2 };
          S('path', { d: `M${a.x},${a.y} Q${c.x},${c.y} ${b.x},${b.y}`, fill: 'none', stroke: col, 'stroke-width': .09, 'marker-end': `url(#${svg._pre}ball)`, opacity: .95 }, G.trails);
          S('circle', { cx: a.x, cy: a.y, r: .16, fill: 'none', stroke: col, 'stroke-width': .05, 'stroke-dasharray': '.06 .06' }, G.trails);
        } else {
          const d = dist(a, b), bend = +s.bend[o.id] || 0;
          let path;
          if (bend) {
            const c = bendCtrl(a, b, bend);
            const dc = dist(c, b), b2 = { x: b.x + (c.x - b.x) * .55 / dc, y: b.y + (c.y - b.y) * .55 / dc };
            const da = dist(c, a), a3 = { x: a.x + (c.x - a.x) * .47 / da, y: a.y + (c.y - a.y) * .47 / da };
            path = `M${a3.x},${a3.y} Q${c.x},${c.y} ${b2.x},${b2.y}`;
          } else {
            const a2 = { x: a.x + (b.x - a.x) * .47 / d, y: a.y + (b.y - a.y) * .47 / d };
            const b2 = { x: b.x - (b.x - a.x) * .55 / d, y: b.y - (b.y - a.y) * .55 / d };
            path = `M${a2.x},${a2.y} L${b2.x},${b2.y}`;
          }
          S('circle', { cx: a.x, cy: a.y, r: .45, fill: col, opacity: .18, stroke: col, 'stroke-width': .04, 'stroke-dasharray': '.08 .08' }, G.trails);
          S('path', { d: path, fill: 'none', stroke: col, 'stroke-width': .09, 'stroke-dasharray': '.22 .14', 'marker-end': `url(#${svg._pre}${k})` }, G.trails);
        }
      }
    }
    const order = { cone: 0, coach: 1, player: 1, ball: 2 };
    for (const o of [...prog.objects].filter(o => !NOTE(o.type)).sort((a, b) => order[a.type] - order[b.type])) {
      const st = stateAt(prog, i, t, o);
      const g = S('g', { 'data-id': o.id, transform: `translate(${st.x},${st.y})`, style: opt.editable ? 'cursor:grab' : '' }, G.objs);
      const sel = opt.selected === o.id;
      if (o.type === 'cone') {
        S('ellipse', { cx: 0, cy: .22, rx: .32, ry: .1, fill: 'rgba(0,0,0,.2)' }, g);
        S('path', { d: 'M0,-.36 L.3,.22 L-.3,.22 Z', fill: COLORS.cone, stroke: '#fff', 'stroke-width': .05, 'stroke-linejoin': 'round' }, g);
        S('line', { x1: -.15, y1: -.05, x2: .15, y2: -.05, stroke: '#fff', 'stroke-width': .06 }, g);
        if (sel) S('circle', { r: .5, fill: 'none', stroke: '#fff', 'stroke-width': .05, 'stroke-dasharray': '.08 .06' }, g);
      } else if (o.type === 'ball') {
        if (st.lift > 0.02) S('ellipse', { cx: 0, cy: .12, rx: .2, ry: .08, fill: 'rgba(0,0,0,' + (.3 - .06 * st.lift) + ')' }, g);
        const bg = S('g', { transform: `translate(0,${-st.lift}) scale(${1 + st.lift * .13})` }, g);
        S('circle', { r: .23, fill: '#fde047', stroke: '#1e3a8a', 'stroke-width': .045 }, bg);
        S('path', { d: 'M-.2,-.1 Q0,0 .12,.19 M-.05,-.22 Q.06,.0 .22,.06 M-.21,.08 Q-.05,.06 .0,.23', fill: 'none', stroke: '#1e3a8a', 'stroke-width': .035 }, bg);
        if (sel) S('circle', { r: .36, fill: 'none', stroke: '#fff', 'stroke-width': .05, 'stroke-dasharray': '.08 .06' }, g);
      } else {
        const pz = poseAt(prog, i, t, o);
        st.y -= pz.jump;
        S('ellipse', { cx: 0, cy: .36, rx: .42 * (1 - pz.jump * .45), ry: .12 * (1 - pz.jump * .45), fill: 'rgba(0,0,0,' + (.18 + pz.jump * .1) + ')' }, g);
        const deg = pz.angle * 180 / Math.PI;
        let bt = `translate(0,${-pz.jump}) scale(${1 + pz.jump * .3})`;
        if (pz.low) bt += ` rotate(${deg}) translate(${pz.dive * .25},0) scale(${1 + pz.dive * .25 + pz.low * .05},${1 - pz.low * .1 - pz.dive * .1}) rotate(${-deg})`;
        const bg = S('g', { transform: bt }, g);
        if (sel) S('circle', { r: .62, fill: 'none', stroke: '#fff', 'stroke-width': .06, 'stroke-dasharray': '.12 .08' }, bg);
        if (pz.show) drawPose(bg, pz.kind, deg, COLORS[o.type]);
        S('circle', { r: .45, fill: COLORS[o.type], stroke: '#fff', 'stroke-width': .07 }, bg);
        const tx = S('text', { x: 0, y: 0, 'font-size': labelSize(o.label), 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#fff', 'font-weight': 800 }, bg);
        tx.textContent = o.label;
      }
      const act = s.act[o.id];
      if (act && o.type !== 'cone' && o.type !== 'ball') {
        const w = [...act].length * .33 + .4, y = st.y - .92;
        S('rect', { x: st.x - w / 2, y: y - .24, width: w, height: .48, rx: .16, fill: '#0f172a', opacity: .86 }, G.badges);
        S('path', { d: `M${st.x - .1},${y + .24} L${st.x},${y + .38} L${st.x + .1},${y + .24} Z`, fill: '#0f172a', opacity: .86 }, G.badges);
        const e = S('text', { x: st.x, y: y + .01, 'font-size': .3, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#fff', 'font-weight': 700 }, G.badges);
        e.textContent = act;
      }
    }
  }
  function legendHtml(prog) {
    const has = t => prog.objects.some(o => o.type === t), p = [];
    if (has('coach')) p.push(`<span><i class="dr-dot" style="background:${COLORS.coach}"></i>강사</span>`);
    if (has('player')) p.push(`<span><i class="dr-dot" style="background:${COLORS.player}"></i>연수생</span>`);
    if (has('ball')) p.push(`<span><i class="dr-dot" style="background:#fde047;box-shadow:inset 0 0 0 2px #1e3a8a"></i>공</span>`);
    if (has('cone')) p.push(`<span><i class="dr-dot" style="background:${COLORS.cone};border-radius:2px"></i>콘</span>`);
    p.push(`<span>- - → 사람 이동</span><span style="color:${COLORS.ball}">⌒→ 공 이동</span>`);
    return p.join('');
  }

  /* ---------- 스타일 (한 번만 넣음) ---------- */
  const CSS = `
.dr-stage{position:relative;background:#24606d;border-radius:14px;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none}
.dr-stage svg{display:block;width:100%;height:auto}
.dr-player .dr-stage svg{max-height:max(230px,calc(100vh - 300px))}
.dr-player.dr-fs{position:fixed;inset:0;z-index:10050;background:#0f2530;padding:12px 14px calc(12px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:0;overflow:auto}
.dr-player.dr-fs .dr-stage{flex:1;min-height:200px;border-radius:12px;display:flex;align-items:center;justify-content:center}
.dr-player.dr-fs .dr-stage svg{height:100%;max-height:none}
.dr-player.dr-fs .dr-legend{color:#cbd5e1}
.dr-player.dr-fs .dr-cap{margin-top:8px}
html.dr-fs-lock,html.dr-fs-lock body{overflow:hidden}
.dr-legend{display:flex;gap:12px;flex-wrap:wrap;font-size:12.5px;color:#6b7280;margin-top:8px;align-items:center}
.dr-legend span{display:inline-flex;align-items:center;gap:5px}
.dr-dot{width:12px;height:12px;border-radius:50%;display:inline-block;flex:none}
.dr-cap{background:#fff;border:1px solid #e2e6ef;border-radius:12px;padding:11px 13px;margin-top:10px;display:flex;gap:10px;align-items:flex-start;min-height:50px}
.dr-cap .n{flex:none;background:#0B2A5E;color:#fff;border-radius:8px;padding:3px 9px;font-weight:800;font-size:13px;margin-top:1px}
.dr-cap .c{font-size:16px;line-height:1.5;font-weight:600;color:#111827}
.dr-prog{display:flex;gap:3px;margin-top:10px}
.dr-prog button{flex:1;height:10px;border:0;border-radius:4px;background:#d9deea;padding:0;position:relative;overflow:hidden;cursor:pointer}
.dr-prog button i{position:absolute;left:0;top:0;bottom:0;background:#F8BE34;width:0}
.dr-ctl{display:flex;gap:7px;flex-wrap:wrap;margin-top:10px;align-items:center}
.dr-ctl .sep{flex:1}
.dr-b{border:1px solid #e2e6ef;background:#fff;color:#111827;border-radius:10px;padding:8px 12px;font:inherit;font-weight:700;font-size:14px;display:inline-flex;align-items:center;gap:5px;cursor:pointer;white-space:nowrap;min-height:40px}
.dr-b:disabled{opacity:.4;cursor:default}
.dr-b.pri{background:#0B2A5E;border-color:#0B2A5E;color:#fff}
.dr-b.acc{background:#F8BE34;border-color:#F8BE34;color:#0B2A5E;min-width:122px;justify-content:center}
.dr-b.sm{padding:6px 10px;font-size:13px;min-height:34px}
.dr-sp{display:inline-flex;border:1px solid #e2e6ef;border-radius:10px;overflow:hidden;background:#fff}
.dr-sp button{border:0;background:transparent;padding:7px 10px;font:inherit;font-size:13px;font-weight:700;cursor:pointer;color:#111827}
.dr-sp button.on{background:#0B2A5E;color:#fff}
.dr-loop{font-size:13px;display:flex;align-items:center;gap:5px;color:#374151}
.dr-pv{display:inline-flex!important;align-items:center;gap:4px;background:#0B2A5E!important;color:#F8BE34!important;border-radius:999px;padding:2px 10px 2px 8px!important;font-size:12.5px;font-weight:800;cursor:pointer;vertical-align:1px;margin:0 2px;line-height:1.6;white-space:nowrap;user-select:none}
.dr-pv:hover,.dr-pv:focus-visible{background:#123671;outline:2px solid #F8BE34;outline-offset:1px}
.dr-ov{position:fixed;inset:0;background:rgba(11,22,45,.62);z-index:9999;display:flex;align-items:center;justify-content:center;padding:12px;font-family:inherit}
.dr-box{background:#f3f5fa;border-radius:18px;width:100%;max-width:880px;max-height:94vh;overflow:auto;padding:16px;color:#111827;text-align:left}
.dr-hd{display:flex;gap:10px;align-items:flex-start;margin-bottom:10px}
.dr-hd .t{flex:1;min-width:0}
.dr-hd .cat{display:inline-block;font-size:12px;font-weight:800;color:#7A5C00;background:#FFF1CC;border-radius:6px;padding:2px 8px}
.dr-hd h3{margin:4px 0 2px;font-size:19px;line-height:1.3}
.dr-hd .m{font-size:13px;color:#6b7280}
.dr-desc{margin:0 0 10px;font-size:14px;line-height:1.6;white-space:pre-wrap;color:#374151}
.dr-x{border:0;background:#fff;border-radius:10px;width:40px;height:40px;font-size:20px;cursor:pointer;flex:none;color:#111827}
.dr-steps{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-direction:column;gap:3px}
.dr-steps li{display:flex;gap:9px;padding:7px 8px;border-radius:9px;cursor:pointer;font-size:14px;line-height:1.45}
.dr-steps li:hover{background:#e9edf6}
.dr-steps li.on{background:#e3e9f8}
.dr-steps li b{flex:none;width:24px;height:24px;border-radius:7px;background:#e4e8f1;display:grid;place-items:center;font-size:12.5px}
.dr-steps li.on b{background:#0B2A5E;color:#fff}
.dr-pick-it{display:flex;gap:10px;align-items:center;background:#fff;border:1px solid #e2e6ef;border-radius:12px;padding:10px 12px;margin-top:8px}
.dr-pick-it .t{flex:1;min-width:0}
.dr-pick-it b{display:block;font-size:15px}
.dr-pick-it span{font-size:12.5px;color:#6b7280}
.dr-in{width:100%;border:1px solid #e2e6ef;border-radius:10px;padding:10px 12px;font:inherit;font-size:16px;background:#fff}
.dr-msg{padding:28px 10px;text-align:center;color:#6b7280}
.dr-prg{white-space:normal;margin:4px 0 2px}
.dr-prg-tx{margin:0 0 8px;font-size:14px;line-height:1.6;color:#374151}
.dr-cp .dr-tabs{display:grid;grid-template-columns:repeat(var(--n),minmax(74px,1fr));gap:5px;overflow-x:auto;scrollbar-width:none}
.dr-cp .dr-tabs::-webkit-scrollbar{display:none}
.dr-tab{display:flex;flex-direction:column;gap:2px;align-items:stretch;text-align:left;background:#F1F3F8;border:0;border-radius:10px;padding:7px 7px 8px;font:inherit;color:#111827;cursor:pointer;min-width:0}
.dr-tab .l{display:flex;align-items:center;gap:3px;font-size:11.5px;font-weight:700;color:#6b7280;white-space:nowrap}
.dr-tab .l b{font-size:12.5px;font-weight:900;color:#0B2A5E;margin-right:2px}
.dr-tab .car{font-style:normal;margin-left:auto;font-size:10px;opacity:.7;transition:transform .15s}
.dr-tab .t{font-size:14.5px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dr-tab.brk .t{color:#6b7280}
.dr-tab.on{background:#0B2A5E;border-radius:10px 10px 0 0;padding-bottom:10px;margin-bottom:-2px}
.dr-tab.on .l,.dr-tab.on .l b{color:#fff}
.dr-tab.on .t{color:#F8BE34}
.dr-tab.on .car{transform:rotate(180deg)}
.dr-tab:focus-visible{outline:3px solid #F8BE34;outline-offset:1px}
.dr-pan{border:2px solid #0B2A5E;border-radius:12px;padding:4px 12px 10px;background:#fff}
.dr-pan.first{border-top-left-radius:0}
.dr-pan .tm{font-size:12.5px;font-weight:700;color:#6b7280;padding:8px 0 0}
.dr-pan .row{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #EEF0F4}
.dr-pan .row .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.dr-pan .row b{font-size:15px;font-weight:900;color:#111827}
.dr-pan .row span{font-size:12.5px;color:#6b7280;line-height:1.45}
.dr-pan .dr-prg-tx{margin:8px 0 0;font-size:13px}
.dr-pan .ft{display:flex;align-items:center;gap:8px;padding-top:10px}
.dr-pan .ft .mt{flex:1;min-width:0;font-size:12.5px;color:#4b5563;line-height:1.5}
.dr-pan .ft .mt b{color:#111827}
.dr-pan .ft .mt i{font-style:normal;color:#94a3b8;margin:0 2px}
.dr-pan .cl{flex:none;border:0;background:#F1F3F8;border-radius:8px;padding:6px 11px;font:inherit;font-size:13px;font-weight:800;color:#111827;cursor:pointer}
@media (max-width:600px){.dr-tab .t{font-size:13.5px;letter-spacing:-.3px}}
.dr-pvb.team{background:#F8BE34;color:#0B2A5E}
.dr-pvb.team:hover{background:#ffcd4f}
.dr-pvb.sm{font-size:12px;padding:3px 9px;margin-left:6px}
.dr-pvb{flex:none;border:0;border-radius:999px;background:#0B2A5E;color:#F8BE34;font:inherit;font-size:13.5px;font-weight:800;padding:7px 13px;cursor:pointer;white-space:nowrap}
.dr-pvb:hover{background:#123671}
.dr-prg-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;margin-top:12px;font-size:13.5px;color:#4b5563}
.dr-prg-meta b{color:#0B2A5E}
.dr-prg-meta i{font-style:normal;color:#94a3b8}
.dr-gi{list-style:none;margin:4px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}
.dr-gi li{background:#fff;border:1px solid #e3e7ef;border-radius:12px;padding:12px}
.dr-gi .nm{display:flex;gap:9px;align-items:center}
.dr-gi .nm b{flex:none;width:26px;height:26px;border-radius:8px;background:#0B2A5E;color:#fff;display:grid;place-items:center;font-size:13px}
.dr-gi .nm span{font-size:16px;font-weight:800}
.dr-gi p{margin:6px 0 0 35px;font-size:14px;line-height:1.55;color:#4b5563}
.dr-gi .dl{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:10px 0 0 35px;background:#F3F5FA;border-radius:10px;padding:8px 10px;font-size:14px;font-weight:700;color:#0B2A5E}
.dr-inl{margin:8px 0 0}
.dr-inl:empty{display:none}
.dr-gnav{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;font-size:13px;color:#6b7280;font-weight:700}
@media (max-width:600px){.dr-gi p,.dr-gi .dl{margin-left:0}}
@media (max-width:600px){.dr-ctl .sep{display:none}.dr-box{padding:12px;border-radius:14px}.dr-cap .c{font-size:15px}}
@media (prefers-reduced-motion:reduce){.dr-pv{transition:none}}`;
  function css() { if (document.getElementById('dr-css')) return; const s = document.createElement('style'); s.id = 'dr-css'; s.textContent = CSS; document.head.appendChild(s); }

  /* ---------- 재생기 ---------- */
  function createPlayer(root, prog) {
    css();
    root.classList.add('dr-player');
    root.innerHTML = `
      <div class="dr-stage"></div>
      <div class="dr-legend"></div>
      <div class="dr-cap"><span class="n"></span><span class="c"></span></div>
      <div class="dr-prog"></div>
      <div class="dr-ctl">
        <button class="dr-b sm" data-a="first" title="처음으로">⏮ 처음</button>
        <button class="dr-b" data-a="prev">◀ 이전</button>
        <button class="dr-b acc" data-a="play"></button>
        <button class="dr-b" data-a="next">다음 ▶</button>
        <button class="dr-b sm" data-a="again" title="이 단계 움직임 다시 보기">↻ 다시</button>
        <button class="dr-b sm" data-a="fs" title="화면 가득 크게 보기">⛶ 크게 보기</button>
        <span class="sep"></span>
        <span class="dr-sp">${[0.5, 1, 1.5].map(v => `<button data-sp="${v}">${v}배</button>`).join('')}</span>
        <label class="dr-loop"><input type="checkbox" data-a="loop"> 반복</label>
      </div>`;
    const q = s => root.querySelector(s);
    const svg = makeSvg(); q('.dr-stage').appendChild(svg);
    q('.dr-legend').innerHTML = legendHtml(prog);
    const n = prog.steps.length;
    q('.dr-prog').innerHTML = prog.steps.map((_, k) => `<button data-k="${k}" title="${k + 1}단계"><i></i></button>`).join('');
    const st = { i: 0, t: 1, playing: false, mode: 'all', phase: 'hold', hold: 0, speed: 1, loop: false, last: 0, raf: 0, onStep: null };
    function draw() {
      renderScene(svg, prog, st.i, st.t, { trails: !st.playing || st.phase === 'hold' });
      q('.dr-cap .n').textContent = `${st.i + 1} / ${n}`;
      q('.dr-cap .c').textContent = prog.steps[st.i].caption || (st.i === 0 ? '시작 위치' : '');
      [...q('.dr-prog').children].forEach((b, k) => { b.firstChild.style.width = k < st.i ? '100%' : k > st.i ? '0' : (st.i === 0 ? 100 : Math.round(st.t * 100)) + '%'; });
      q('[data-a=play]').textContent = st.playing && st.mode === 'all' ? '❚❚ 멈춤' : '▶ 전체 재생';
      q('[data-a=prev]').disabled = st.i === 0;
      q('[data-a=next]').disabled = st.i === n - 1 && !st.playing;
      root.querySelectorAll('[data-sp]').forEach(b => b.classList.toggle('on', +b.dataset.sp === st.speed));
      if (st.onStep) st.onStep(st.i);
    }
    function loop(ts) {
      const dt = st.last ? Math.min(.05, (ts - st.last) / 1000) : 0; st.last = ts;
      if (st.playing) {
        if (st.phase === 'move') {
          st.t += dt * st.speed / (prog.steps[st.i].dur || 1.4);
          if (st.t >= 1) { st.t = 1; if (st.mode === 'step') st.playing = false; else { st.phase = 'hold'; st.hold = 0.8; } }
        } else {
          st.hold -= dt * st.speed;
          if (st.hold <= 0) {
            if (st.i < n - 1) { st.i++; st.t = 0; st.phase = 'move'; }
            else if (st.loop) { st.i = 0; st.t = 1; st.phase = 'hold'; st.hold = 1.2; }
            else st.playing = false;
          }
        }
        draw();
      }
      st.raf = requestAnimationFrame(loop);
    }
    function go(k, animate) {
      st.i = Math.max(0, Math.min(n - 1, k));
      if (animate && st.i > 0) { st.t = 0; st.phase = 'move'; st.playing = true; st.mode = 'step'; }
      else { st.t = 1; st.playing = false; }
      draw();
    }
    function playAll() {
      if (st.playing && st.mode === 'all') { st.playing = false; draw(); return; }
      if (st.i === n - 1 && st.t >= 1) { st.i = 0; st.t = 1; }
      st.mode = 'all'; st.playing = true;
      if (st.t >= 1) { st.phase = 'hold'; st.hold = st.i === 0 ? 1.0 : 0.3; } else st.phase = 'move';
      draw();
    }
    root.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a, sp = e.target.closest('[data-sp]'), pk = e.target.closest('.dr-prog [data-k]');
      if (sp) { st.speed = +sp.dataset.sp; draw(); return; }
      if (pk) { go(+pk.dataset.k, true); return; }
      if (a === 'play') playAll();
      else if (a === 'next') go(st.i + 1, true);
      else if (a === 'prev') go(st.i - 1, false);
      else if (a === 'first') go(0, false);
      else if (a === 'again') go(st.i, true);
      else if (a === 'fs') setFs(!root.classList.contains('dr-fs'));
    });
    q('[data-a=loop]').addEventListener('change', e => { st.loop = e.target.checked; });
    draw();
    st.raf = requestAnimationFrame(loop);
    // 크게 보기: 가능하면 진짜 전체 화면, 안 되면(아이폰 등) 화면에 꽉 차게
    function setFs(on) {
      root.classList.toggle('dr-fs', on);
      document.documentElement.classList.toggle('dr-fs-lock', on);
      const b = q('[data-a=fs]'); if (b) b.textContent = on ? '✕ 작게 보기' : '⛶ 크게 보기';
      try {
        if (on && root.requestFullscreen && !document.fullscreenElement) root.requestFullscreen().catch(() => {});
        if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      } catch (e) {}
    }
    const onFsChange = () => { if (!document.fullscreenElement && root.classList.contains('dr-fs')) setFs(false); };
    const onKey = e => { if (e.key === 'Escape' && root.classList.contains('dr-fs')) { e.stopImmediatePropagation(); e.preventDefault(); setFs(false); } };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('keydown', onKey, true);
    return { go, st, draw, destroy() {
      cancelAnimationFrame(st.raf);
      if (root.classList.contains('dr-fs')) setFs(false);
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('keydown', onKey, true);
    } };
  }

  /* ---------- 미리보기 창 ---------- */
  function overlay(html) {
    css();
    const ov = document.createElement('div'); ov.className = 'dr-ov';
    ov.innerHTML = `<div class="dr-box" role="dialog" aria-modal="true">${html}</div>`;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    let onClose = null;
    const close = () => { if (onClose) onClose(); ov.remove(); document.body.style.overflow = prevOverflow; document.removeEventListener('keydown', key); };
    const key = e => { if (e.key === 'Escape' && [...document.querySelectorAll('.dr-ov')].pop() === ov) close(); };
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    document.addEventListener('keydown', key);
    document.body.appendChild(ov);
    return { el: ov.firstChild, close, set onClose(f) { onClose = f; } };
  }
  async function open(idOrDrill) {
    const o = overlay(`<div class="dr-hd"><div class="t"><h3>훈련 프로그램</h3></div><button class="dr-x" aria-label="닫기">✕</button></div><div class="dr-msg">불러오는 중…</div>`);
    o.el.querySelector('.dr-x').onclick = o.close;
    let d;
    try { d = typeof idOrDrill === 'object' ? idOrDrill : (String(idOrDrill) === 'sample' ? SAMPLE : await get(idOrDrill)); }
    catch (e) { o.el.querySelector('.dr-msg').textContent = e.message; return; }
    if (!o.el.isConnected) return;
    o.el.innerHTML = `
      <div class="dr-hd"><div class="t"><span class="cat">${esc(d.category)}</span><h3>${esc(d.title)}</h3><div class="m">${d.author ? esc(d.author) + ' · ' : ''}${d.data.steps.length}단계</div></div><button class="dr-x" aria-label="닫기">✕</button></div>
      ${d.description ? `<p class="dr-desc">${esc(d.description)}</p>` : ''}
      <div class="dr-pl"></div>
      <ol class="dr-steps">${d.data.steps.map((s, k) => `<li data-k="${k}"><b>${k + 1}</b><span>${esc(s.caption || (k === 0 ? '시작 위치' : '(설명 없음)'))}</span></li>`).join('')}</ol>`;
    o.el.querySelector('.dr-x').onclick = o.close;
    const pl = createPlayer(o.el.querySelector('.dr-pl'), d.data);
    pl.st.onStep = k => o.el.querySelectorAll('.dr-steps li').forEach((li, j) => li.classList.toggle('on', j === k));
    pl.draw();
    o.el.querySelector('.dr-steps').onclick = e => { const li = e.target.closest('li'); if (li) pl.go(+li.dataset.k, true); };
    o.onClose = () => pl.destroy();
    setTimeout(() => pl.st.i === 0 && !pl.st.playing && o.el.querySelector('[data-a=play]')?.click(), 500);
  }

  /* ---------- 간단한 안내 창 (앱에서 팀 확인 등에 씀) ---------- */
  function sheet(title, sub, html) {
    const o = overlay(`<div class="dr-hd"><div class="t"><h3>${esc(title)}</h3>${sub ? `<div class="m">${esc(sub)}</div>` : ''}</div><button class="dr-x" aria-label="닫기">✕</button></div><div class="dr-sb">${html || ''}</div>`);
    o.el.querySelector('.dr-x').onclick = o.close;
    return { body: o.el.querySelector('.dr-sb'), close: o.close };
  }

  /* ---------- 훈련 고르기 창 (강사용) ---------- */
  function pick() {
    return new Promise(async res => {
      const o = overlay(`<div class="dr-hd"><div class="t"><h3>연결할 훈련 프로그램 고르기</h3><div class="m">고른 훈련은 연수생에게 [▶ 미리보기] 버튼으로 보여요.</div></div><button class="dr-x" aria-label="닫기">✕</button></div>
        <input class="dr-in" placeholder="제목·분류·강사 이름으로 찾기"><div class="dr-list"><div class="dr-msg">불러오는 중…</div></div>`);
      let done = false;
      const finish = v => { if (done) return; done = true; o.close(); res(v); };
      o.onClose = () => { if (!done) { done = true; res(null); } };
      o.el.querySelector('.dr-x').onclick = () => finish(null);
      let items = [];
      try { items = await list(); } catch (e) { o.el.querySelector('.dr-list').innerHTML = `<div class="dr-msg">${esc(e.message)}</div>`; return; }
      const box = o.el.querySelector('.dr-list'), inp = o.el.querySelector('.dr-in');
      const draw = () => {
        const q = inp.value.trim().toLowerCase();
        const sh = items.filter(x => !q || [x.title, x.category, x.author].join(' ').toLowerCase().includes(q));
        box.innerHTML = sh.length ? sh.map(x => `<div class="dr-pick-it"><div class="t"><b>${esc(x.title)}</b><span>${esc(x.category)} · ${x.author ? esc(x.author) + ' · ' : ''}${x.step_count}단계</span></div>
            <button class="dr-b sm" data-v="${x.id}">미리보기</button><button class="dr-b sm pri" data-s="${x.id}">연결</button></div>`).join('')
          : `<div class="dr-msg">${items.length ? '찾는 훈련이 없어요.' : '아직 만든 훈련 프로그램이 없어요. [🏐 훈련 만들기] 탭에서 먼저 만들어 주세요.'}</div>`;
      };
      box.onclick = e => {
        const v = e.target.closest('[data-v]'), s = e.target.closest('[data-s]');
        if (v) open(+v.dataset.v);
        if (s) { const x = items.find(i => i.id === +s.dataset.s); finish({ id: x.id, title: x.title }); }
      };
      inp.oninput = draw; draw(); inp.focus();
    });
  }

  /* ---------- 오늘의 연수 프로그램 글 → 교시 카드 ----------
     글 쓰는 법 (관리자 '교시 틀 넣기'가 이 모양을 넣어 줌)
       [1교시] 12:00~12:50 기본기        ← 교시 머리줄 (시간·제목은 없어도 됨, "1교시 …"도 됨)
       - 몸풀기 [[훈련:13 …]]            ← 그 교시의 연수 내용 (여러 개)
         가벼운 러닝과 스트레칭           ← 들여쓴 줄 = 바로 위 내용의 설명
       준비물: 실내화 / 장소: 체육관      ← 카드 아래 작은 표시
     교시 없이 "1. 몸풀기", "09:00~09:30 몸풀기"처럼 쓴 줄은 줄마다 카드 한 칸.
     이런 줄이 하나도 없으면 null (원래처럼 글로 보여 줌) */
  const BREAK = /^(점심|휴식|쉬는\s*시간|이동|정리)/;
  const GAME = /(시스템|게임|경기|매치|스크림|\d\s*[:대]\s*\d)/;
  const META = /^(준비물|장소|복장|집합|준비|참고|안내|비고)\s*[:：]\s*(.*)$/;
  const TIME = '(\\d{1,2}:\\d{2})\\s*(?:[~\\-–]\\s*(\\d{1,2}:\\d{2}))?';
  const RE_PERIOD = new RegExp('^\\[?\\s*(\\d{1,2})\\s*교시\\s*\\]?\\s*[:：.)]?\\s*(?:\\(?\\s*' + TIME + '\\s*\\)?)?\\s*(.*)$');
  const RE_TIME = new RegExp('^' + TIME + '\\s*(.*)$');
  const tokensIn = t => [...t.matchAll(new RegExp(TOKEN.source, 'g'))].map(m => ({ id: m[1], name: (m[0].match(/^\[\[훈련:\d+\s*([^\]]*)\]\]$/) || [])[1] || '' }));
  const noTokens = t => t.replace(new RegExp(TOKEN.source, 'g'), '').replace(/\s+/g, ' ').trim();
  function parseProgram(text) {
    const groups = [], intro = [], outro = [], meta = [];
    let g = null; // 지금 채우는 카드
    const item = (name, drills, team) => ({ name: name || (drills[0] && drills[0].name) || '', desc: [], drills, team: !!team });
    for (const raw of String(text || '').split('\n')) {
      const t = raw.trim(); if (!t) continue;
      const team = /\[\[팀\]\]/.test(t);
      const drills = tokensIn(t), clean = noTokens(t.replace(/\[\[팀\]\]/g, ''));
      let m;
      if ((m = clean.match(META))) { if (m[2].trim()) meta.push({ k: m[1], v: m[2].trim() }); continue; }
      const last = g && g.items[g.items.length - 1];
      const bullet = /^[-·•*▪︎]/.test(t), indent = /^[\s\t]/.test(raw);
      // 교시 머리줄
      if ((m = clean.match(RE_PERIOD))) {
        g = { kind: 'period', label: m[1], start: m[2] || '', end: m[3] || '', title: (m[4] || '').replace(/^[-:·]\s*/, ''), items: [] };
        if (drills.length || team) g.items.push(item(g.title, drills, team));
        groups.push(g); continue;
      }
      if (g && g.kind === 'period') {
        // 교시 안: 글머리표·번호 줄은 연수 내용, 들여쓴 줄은 설명
        if (indent && !bullet && last) { last.desc.push(clean); last.drills.push(...drills); if (team) last.team = true; continue; }
        if (bullet || /^\d{1,2}\s*[.)]/.test(clean) || indent || !last || drills.length) {
          const name = clean.replace(/^[-·•*▪︎]\s*/, '').replace(/^\d{1,2}\s*[.)]\s*/, '');
          if (name || drills.length) g.items.push(item(name, drills, team));
          continue;
        }
        g.items.push(item(clean, drills, team)); continue;
      }
      // 교시 없는 글: 번호·시간 줄은 줄마다 카드
      if ((m = clean.match(RE_TIME)) || (m = clean.match(/^(\d{1,2})\s*[.)]\s*(.*)$/)) || (m = clean.match(/^([①-⑳])\s*(.*)$/))) {
        let ng;
        if (/:/.test(m[1])) ng = { kind: 'time', label: '', start: m[1], end: m[2] || '', title: '', items: [item(m[3].replace(/^[-:·]\s*/, ''), drills)] };
        else { const no = /^\d+$/.test(m[1]) ? m[1] : String('①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'.indexOf(m[1]) + 1); ng = { kind: 'num', label: no, start: '', end: '', title: '', items: [item(m[2].replace(/^[-:·]\s*/, ''), drills)] }; }
        if (!ng.items[0].name && !drills.length) continue; // 비워 둔 시간표 틀 줄
        g = ng; groups.push(g); continue;
      }
      if (g && last && (bullet || indent)) { const d = clean.replace(/^[-·•*]\s*/, ''); if (d) last.desc.push(d); last.drills.push(...drills); continue; }
      (groups.length ? outro : intro).push({ text: clean, drills });
    }
    const list = groups.filter(x => x.items.length || x.title);
    return list.length ? { groups: list, intro, outro, meta } : null;
  }
  const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const kstNow = () => { const n = new Date(Date.now() + 9 * 36e5); return { day: n.toISOString().slice(0, 10), min: n.getUTCHours() * 60 + n.getUTCMinutes() }; };
  const isNow = (g, date) => { const n = kstNow(); return date === n.day && g.start && g.end && n.min >= toMin(g.start) && n.min < toMin(g.end); };
  const isBreak = g => BREAK.test(g.title || (g.items[0] && g.items[0].name) || '');
  const drillCount = g => g.items.reduce((a, it) => a + it.drills.length, 0);
  const groupName = g => g.kind === 'period' ? `${g.label}교시` : g.kind === 'num' ? `${g.label}번` : (g.start || '');
  const programs = {}; let progSeq = 0;
  function renderProgram(text, opts = {}) {
    const p = parseProgram(text);
    if (!p) return null;
    css();
    const key = 'p' + (progSeq++), gs = p.groups;
    programs[key] = { p, date: opts.date || '', open: -1 };
    // 처음에는 모두 접힘. 교시 탭을 누르면 그 교시가 펼쳐지고, 다시 누르면 접힘
    return `<div class="dr-prg dr-cp" data-prg="${key}">
      <div class="dr-tabs" style="--n:${gs.length}" role="tablist">${gs.map((g, k) => tabHtml(g, k, key)).join('')}</div>
      <div class="dr-pan hidden" data-pd></div></div>`;
  }
  const segTitle = g => g.title || (g.items[0] && g.items[0].name) || '';
  function tabHtml(g, k, key) {
    const lab = g.kind === 'period' ? `<b>${esc(g.label)}</b> 교시` : g.kind === 'num' ? `<b>${esc(g.label)}</b>번` : `<b>${esc(g.start || String(k + 1))}</b>`;
    return `<button type="button" class="dr-tab${isBreak(g) ? ' brk' : ''}" role="tab" aria-expanded="false" data-pgsel="${key}:${k}">
      <span class="l">${lab}<i class="car">▾</i></span><span class="t">${esc(segTitle(g))}</span></button>`;
  }
  function panelHtml(key, k) {
    const P = programs[key], g = P.p.groups[k];
    const tm = g.start ? `${g.start}${g.end ? '~' + g.end : ''}` : '';
    const line = l => `<p class="dr-prg-tx">${esc(l.text)}${l.drills.map(d => `<button type="button" class="dr-pvb sm" data-drill="${esc(d.id)}">▶ 미리보기</button>`).join('')}</p>`;
    const items = g.items.length ? g.items : [{ name: segTitle(g), desc: [], drills: [] }];
    // 시스템 연습·연습 게임: 미리보기 대신 '팀 확인' (내용 이름에 시스템·게임·경기·6:6 등, 또는 [[팀]] 표시)
    const isGame = it => it.team || GAME.test(it.name || '');
    let teamAt = items.map(isGame);
    if (!teamAt.some(Boolean) && GAME.test(g.title || '')) teamAt[0] = true;
    const btn = (it, j) => teamAt[j] ? `<button type="button" class="dr-pvb team" data-team="${esc(P.date || '')}">👥 팀 확인</button>`
      : it.drills.map(d => `<button type="button" class="dr-pvb" data-drill="${esc(d.id)}">▶ 미리보기</button>`).join('');
    return `${tm ? `<div class="tm">${esc(tm)}</div>` : ''}
      ${items.map((it, j) => `<div class="row"><div class="tx"><b>${esc(it.name || '(이름 없음)')}</b>${it.desc.length ? `<span>${esc(it.desc.join(' · '))}</span>` : ''}</div>${btn(it, j)}</div>`).join('')}
      ${P.p.intro.map(line).join('')}${P.p.outro.map(line).join('')}
      <div class="ft"><span class="mt">${P.p.meta.map((x, j) => `${j ? '<i>·</i>' : ''}<b>${esc(x.k)}</b> ${esc(x.v)}`).join(' ')}</span><button type="button" class="cl" data-pgclose="${key}">접기 ▴</button></div>`;
  }
  function selectSeg(key, k) {
    const root = document.querySelector(`.dr-prg[data-prg="${key}"]`), P = programs[key];
    if (!root || !P) return;
    P.open = P.open === k ? -1 : k; // 같은 탭을 다시 누르면 접힘
    root.querySelectorAll('.dr-tab').forEach((b, j) => { b.classList.toggle('on', j === P.open); b.setAttribute('aria-expanded', j === P.open); });
    const pan = root.querySelector('[data-pd]');
    pan.classList.toggle('hidden', P.open < 0);
    pan.classList.toggle('first', P.open === 0);
    pan.innerHTML = P.open < 0 ? '' : panelHtml(key, P.open);
    if (P.open >= 0) root.querySelectorAll('.dr-tab')[P.open].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // 예전 호출과 맞추기 위해 남겨 둠 (이제 할 일 없음)
  function enhance() {}

  /* ---------- 교시 상세보기 창 (카드를 누르면) ---------- */
  function openGroup(key, k) {
    const P = programs[key]; if (!P) return;
    const gs = P.p.groups;
    const o = overlay('');
    let player = null;
    const stop = () => { if (player) { player.destroy(); player = null; } };
    o.onClose = stop;
    const draw = i => {
      stop();
      const g = gs[i], tm = g.start ? `${g.start}${g.end ? '~' + g.end : ''}` : '';
      o.el.innerHTML = `
        <div class="dr-hd"><div class="t"><span class="cat">${esc(groupName(g))}${tm && g.kind !== 'time' ? ' · ' + esc(tm) : ''}</span><h3>${esc(g.title || (g.kind === 'time' ? tm : groupName(g)))}</h3></div><button class="dr-x" aria-label="닫기">✕</button></div>
        <ol class="dr-gi">${g.items.map((it, j) => `<li>
          <div class="nm"><b>${j + 1}</b><span>${esc(it.name || '(이름 없음)')}</span></div>
          ${it.desc.map(d => `<p>${esc(d)}</p>`).join('')}
          ${it.drills.map(d => `<div class="dl"><span>🏐 ${esc(d.name || '훈련 프로그램')}</span><button type="button" class="dr-b sm pri" data-load="${esc(d.id)}">▶ 움직임 보기</button></div><div class="dr-inl" data-slot="${esc(d.id)}"></div>`).join('')}
        </li>`).join('')}</ol>
        ${gs.length > 1 ? `<div class="dr-gnav"><button type="button" class="dr-b sm" data-gi="${i - 1}" ${i === 0 ? 'disabled' : ''}>‹ ${i > 0 ? esc(groupName(gs[i - 1])) : ''}</button><span>${i + 1} / ${gs.length}</span><button type="button" class="dr-b sm" data-gi="${i + 1}" ${i === gs.length - 1 ? 'disabled' : ''}>${i < gs.length - 1 ? esc(groupName(gs[i + 1])) : ''} ›</button></div>` : ''}`;
      o.el.querySelector('.dr-x').onclick = o.close;
      o.el.querySelectorAll('[data-gi]').forEach(b => b.onclick = () => draw(+b.dataset.gi));
      o.el.querySelectorAll('[data-load]').forEach(b => b.onclick = async () => {
        const slot = b.closest('li').querySelector(`[data-slot="${b.dataset.load}"]`);
        if (slot.dataset.open) { stop(); slot.innerHTML = ''; delete slot.dataset.open; b.textContent = '▶ 움직임 보기'; return; }
        stop(); o.el.querySelectorAll('[data-slot]').forEach(s => { s.innerHTML = ''; delete s.dataset.open; });
        o.el.querySelectorAll('[data-load]').forEach(x => x.textContent = '▶ 움직임 보기');
        slot.dataset.open = 1; b.textContent = '접기'; slot.innerHTML = '<div class="dr-msg">불러오는 중…</div>';
        try {
          const d = await get(b.dataset.load);
          if (!slot.dataset.open) return;
          slot.innerHTML = `${d.description ? `<p class="dr-desc">${esc(d.description)}</p>` : ''}<div class="pl"></div>`;
          player = createPlayer(slot.querySelector('.pl'), d.data);
          setTimeout(() => player && player.st.i === 0 && !player.st.playing && slot.querySelector('[data-a=play]')?.click(), 400);
        } catch (e) { slot.innerHTML = `<div class="dr-msg">${esc(e.message)}</div>`; }
      });
      // 훈련은 접힌 상태로 시작, '▶ 움직임 보기'를 누르면 펼쳐짐
    };
    draw(k);
  }

  /* ---------- 글 속 [[훈련:번호]] → [미리보기] ---------- */
  const tokenFor = (id, title) => `[[훈련:${id} ${String(title || '').replace(/[\[\]]/g, '').slice(0, 40)}]]`;
  function renderText(text) {
    css();
    return esc(text).replace(TOKEN, (_, id) => `<span class="dr-pv" role="button" tabindex="0" data-drill="${id}">▶ 미리보기</span>`);
  }
  const stripTokens = text => String(text || '').replace(TOKEN, '').replace(/[ \t]+$/gm, '');
  const hasToken = text => new RegExp(TOKEN.source).test(String(text || ''));
  // [미리보기]는 버튼(카드) 안에 들어 있어도 카드가 열리지 않고 미리보기만 열리게 (캡처 단계에서 처리)
  function delegate(e) {
    const tm = e.target.closest && e.target.closest('[data-team]');
    if (tm) {
      if (e.type === 'keydown') return;
      e.preventDefault(); e.stopPropagation();
      if (typeof DRILL.onTeam === 'function') DRILL.onTeam(tm.dataset.team);
      else sheet('👥 팀 확인', '', '<div class="dr-msg">연수생 화면에서는 이 날 배정된 팀이 보여요.<br>팀 배정은 관리자 [일정·투표·배정]에서 만들고 배포해요.</div>');
      return;
    }
    const sg = e.target.closest && e.target.closest('[data-pgsel],[data-pgpv],[data-pgclose]');
    if (sg) {
      if (e.type === 'keydown') return;
      e.preventDefault(); e.stopPropagation();
      if (sg.dataset.pgclose) { const P = programs[sg.dataset.pgclose]; if (P && P.open >= 0) selectSeg(sg.dataset.pgclose, P.open); return; }
      if (sg.dataset.pgsel) { const [k, i] = sg.dataset.pgsel.split(':'); selectSeg(k, +i); return; }
      const [k, i] = sg.dataset.pgpv.split(':'), g = programs[k] && programs[k].p.groups[+i];
      const ds = g ? g.items.flatMap(it => it.drills) : [];
      if (ds.length === 1) open(ds[0].id); else openGroup(k, +i); // 훈련이 하나면 바로 재생, 여러 개면 교시 상세보기
      return;
    }
    const pg = e.target.closest && e.target.closest('[data-pg]');
    if (pg && !e.target.closest('[data-drill]')) {
      if (e.type === 'keydown') return; // 카드는 <button>이라 Enter·Space가 click으로 들어옴
      e.preventDefault(); e.stopPropagation();
      const [k, i] = pg.dataset.pg.split(':'); openGroup(k, +i); return;
    }
    const t = e.target.closest && e.target.closest('[data-drill]');
    if (!t) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault(); e.stopPropagation();
    open(t.dataset.drill);
  }
  if (document.head) css(); else document.addEventListener('DOMContentLoaded', css);
  document.addEventListener('click', delegate, true);
  document.addEventListener('keydown', delegate, true);

  window.DRILL = {
    COLORS, TYPE_NAME, NOTE, SHAPES, SHAPE_COLORS, TEXT_STYLES, TEXT_SIZES, ACTIONS, ACTION_GROUPS, POSE, ARCS, BENDS, VIEWS, CATS, DURS, SAMPLE,
    esc, clone, dist, normalize, fromScript, aiContext, applyAi, repeatInfo, repeatSteps, relabel, rpc, get, list, makeSvg, renderScene, legendHtml, createPlayer, css,
    open, pick, sheet, renderText, renderProgram, parseProgram, enhance, stripTokens, hasToken, tokenFor, clearCache: id => { if (id) delete cache[id]; else for (const k in cache) delete cache[k]; }
  };
})();
