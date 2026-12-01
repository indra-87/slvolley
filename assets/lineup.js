/* 슬기로운 배구생활 — 팀 나누기 · 포지션 배정(A~C안) 알고리즘
 * 브라우저(window.LINEUP)와 Node(module.exports) 모두에서 쓸 수 있게 만든 순수 함수 모음.
 * 9인제 코트(3×3, 위쪽이 네트): 레프트 세터 라이트 / 센터(속공) 앞차 백차 / 레프트백 센터백 라이트백
 */
(function (root) {
  const POS = ['레프트', '세터', '라이트', '센터(속공)', '앞차', '백차', '레프트백', '센터백', '라이트백'];
  // 인원이 9명보다 적을 때 먼저 비우는 자리 (앞쪽일수록 먼저 비움). 세터는 사실상 비우지 않음.
  const EMPTY_ORDER = ['센터백', '백차', '앞차', '레프트백', '라이트백', '센터(속공)', '라이트', '레프트', '세터'];
  const W = [10, 8, 6];           // 1·2·3지망 가중치
  const YIELD = 14;               // 앞 안에서 희망 자리에 섰고, 같은 자리를 원하는 팀원이 아직 못 섰으면 양보
  const MISSED = 4;               // 앞 안에서 희망 자리에 한 번도 못 선 사람 우선
  const ROTATE = 3;               // 같은 자리 반복 줄이기
  const KEEP_WISHED = 20;         // 누군가 원하는 자리는 비우지 않기

  // 시드 고정 난수 (같은 시드 → 같은 결과)
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }
  function shuffle(a, r) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // 헝가리안 알고리즘 (정사각 행렬, 최소 비용) → row i 가 고른 column
  function hungarian(c) {
    const n = c.length, INF = 1e15;
    const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0), p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
    for (let i = 1; i <= n; i++) {
      p[0] = i; let j0 = 0;
      const minv = new Array(n + 1).fill(INF), used = new Array(n + 1).fill(false);
      do {
        used[j0] = true; const i0 = p[j0]; let delta = INF, j1 = 0;
        for (let j = 1; j <= n; j++) if (!used[j]) {
          const cur = c[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (let j = 0; j <= n; j++) { if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta; }
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const ans = new Array(n);
    for (let j = 1; j <= n; j++) if (p[j]) ans[p[j] - 1] = j - 1;
    return ans;
  }

  const rank = (pl, pos) => (pl.wishes || []).indexOf(pos);
  const emptyCost = (pos) => EMPTY_ORDER.indexOf(pos) * 3;

  /* 한 팀·한 안의 배정
   * team: [{id, wishes}], hist: {id: {pos: 횟수}}, got: {id: 희망 자리에 선 횟수}
   * 결과: {자리: id | null, _bench: [id...]}
   */
  function assignTeam(team, hist, got, planIdx, r, noise = 1.5) {
    const n = team.length, cols = Math.max(9, n);
    const wishedBy = {}; POS.forEach((p) => wishedBy[p] = team.filter((x) => rank(x, p) >= 0));
    const rows = [];
    team.forEach((pl) => {
      const h = hist[pl.id] || {};
      const row = [];
      for (let j = 0; j < cols; j++) {
        if (j >= 9) { row.push(5 + ROTATE * 2 * (h._bench || 0) + r() * noise); continue; } // 10명 이상이면 벤치
        const pos = POS[j], k = rank(pl, pos);
        let c = k >= 0 ? -W[Math.min(k, W.length - 1)] : 0;
        if (k >= 0 && (h[pos] || 0) > 0 && wishedBy[pos].some((q) => q.id !== pl.id && !((hist[q.id] || {})[pos]))) c += YIELD * h[pos];
        if (k >= 0 && planIdx > 0 && !(got[pl.id] > 0)) c -= MISSED;
        c += ROTATE * (h[pos] || 0) + r() * noise;
        row.push(c);
      }
      rows.push(row);
    });
    while (rows.length < cols) { // 빈자리(더미 행)
      const row = [];
      for (let j = 0; j < cols; j++) row.push(j >= 9 ? 0 : emptyCost(POS[j]) + (wishedBy[POS[j]].length ? KEEP_WISHED : 0));
      rows.push(row);
    }
    const a = hungarian(rows);
    const out = { _bench: [] }; POS.forEach((p) => out[p] = null);
    team.forEach((pl, i) => { const j = a[i]; if (j >= 9) out._bench.push(pl.id); else out[POS[j]] = pl.id; });
    return out;
  }

  // 팀 하나가 희망을 얼마나 채울 수 있는지 (팀 나누기 평가용)
  function teamSatisfaction(team) {
    if (!team.length) return 0;
    const n = team.length, cols = Math.max(9, n), rows = [];
    team.forEach((pl) => { const row = []; for (let j = 0; j < cols; j++) { const k = j < 9 ? rank(pl, POS[j]) : -1; row.push(k >= 0 ? -W[Math.min(k, 2)] : 0); } rows.push(row); });
    while (rows.length < cols) rows.push(new Array(cols).fill(0));
    const a = hungarian(rows);
    let s = 0; team.forEach((_, i) => s -= rows[i][a[i]]); return s;
  }

  // 같은 자리를 원하는 사람이 한 팀에 몰리지 않게 (1지망 2배, 2·3지망 1배)
  function spread(teams, sizes) {
    const total = sizes.reduce((a, b) => a + b, 0) || 1;
    let pen = 0;
    POS.forEach((p) => {
      const cnt = teams.map((t) => t.reduce((s, x) => s + (rank(x, p) === 0 ? 2 : rank(x, p) > 0 ? 1 : 0), 0));
      const all = cnt.reduce((a, b) => a + b, 0);
      cnt.forEach((c, i) => { const e = all * sizes[i] / total; pen += (c - e) * (c - e); });
    });
    return pen;
  }

  // 인원을 팀 수로 고르게: 30명·4팀 → 8,8,7,7 / 20명·3팀 → 7,7,6
  function sizesFor(n, teams) {
    teams = Math.max(1, Math.min(teams || 1, n || 1));
    return Array.from({ length: teams }, (_, i) => Math.floor(n / teams) + (i < n % teams ? 1 : 0));
  }
  const defaultTeams = (batch, n) => batch === '1기' ? 4 : batch === '2기' ? 3 : Math.max(1, Math.round(n / 8));

  /* 팀 나누기: 희망 포지션 기준 (각 팀이 희망을 잘 채우고, 같은 희망자가 흩어지도록) */
  function splitTeams(players, sizes, opt = {}) {
    const r = rng(opt.seed || Date.now()), lam = opt.lambda ?? 1.2, restarts = opt.restarts ?? 8, steps = opt.steps ?? 500;
    const evalAll = (ts) => ts.reduce((s, t) => s + teamSatisfaction(t), 0) - lam * spread(ts, sizes);
    let best = null, bestScore = -Infinity;
    for (let k = 0; k < restarts; k++) {
      const pool = shuffle(players.slice(), r), ts = []; let at = 0;
      sizes.forEach((sz) => { ts.push(pool.slice(at, at + sz)); at += sz; });
      const sat = ts.map(teamSatisfaction);
      let score = sat.reduce((a, b) => a + b, 0) - lam * spread(ts, sizes);
      for (let s = 0; s < steps && ts.length > 1; s++) {
        const a = Math.floor(r() * ts.length); let b = Math.floor(r() * (ts.length - 1)); if (b >= a) b++;
        if (!ts[a].length || !ts[b].length) continue;
        const i = Math.floor(r() * ts[a].length), j = Math.floor(r() * ts[b].length);
        [ts[a][i], ts[b][j]] = [ts[b][j], ts[a][i]];
        const sa = teamSatisfaction(ts[a]), sb = teamSatisfaction(ts[b]);
        const next = sat.reduce((x, y, idx) => x + (idx === a ? sa : idx === b ? sb : y), 0) - lam * spread(ts, sizes);
        if (next >= score) { score = next; sat[a] = sa; sat[b] = sb; } else [ts[a][i], ts[b][j]] = [ts[b][j], ts[a][i]];
      }
      if (score > bestScore) { bestScore = score; best = ts.map((t) => t.slice()); }
    }
    return { teams: best || [], score: bestScore, check: evalAll(best || []) };
  }

  /* A~C안 만들기: 팀마다 안을 차례로 짠다 (앞 안의 결과가 다음 안에 반영됨) */
  function makePlans(teams, nPlans = 3, opt = {}) {
    const r = rng(opt.seed || Date.now());
    const plans = Array.from({ length: nPlans }, (_, k) => ({ label: String.fromCharCode(65 + k), teams: [] }));
    teams.forEach((team) => {
      const hist = {}, got = {};
      for (let k = 0; k < nPlans; k++) {
        const a = assignTeam(team, hist, got, k, r);
        plans[k].teams.push(a);
        team.forEach((pl) => {
          const pos = POS.find((p) => a[p] === pl.id);
          const h = hist[pl.id] = hist[pl.id] || {};
          if (pos) { h[pos] = (h[pos] || 0) + 1; if (rank(pl, pos) >= 0) got[pl.id] = (got[pl.id] || 0) + 1; }
          else h._bench = (h._bench || 0) + 1;
        });
      }
    });
    return plans;
  }

  // 결과 요약: 사람별 희망 자리에 선 횟수
  function summary(teams, plans) {
    const rows = [];
    teams.forEach((team, ti) => team.forEach((pl) => {
      const seq = plans.map((pl2) => POS.find((p) => pl2.teams[ti][p] === pl.id) || '벤치');
      rows.push({ id: pl.id, team: ti, wishes: pl.wishes || [], seq, hits: seq.filter((p) => rank(pl, p) >= 0).length });
    }));
    return rows;
  }

  const api = { POS, EMPTY_ORDER, W, hungarian, assignTeam, teamSatisfaction, spread, sizesFor, defaultTeams, splitTeams, makePlans, summary, rng };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LINEUP = api;
})(typeof window !== 'undefined' ? window : globalThis);
