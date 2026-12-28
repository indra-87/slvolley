// 슬기로운 배구생활 · 움직임 정밀 분석 API (sv-motion)
// 관절 찾기와 숫자 계산은 연수생 기기에서 끝내고, 여기서는 핵심 순간 사진(최대 6장)과 숫자로 AI 피드백 글만 만듭니다.
// 요청: POST { action: "analyze"(정밀) | "simple"(글로만) | "quota" | "prefs"(내 키) | "link" | "get" | "list", ... }  /  Authorization: Bearer <sv 토큰>
// 하루 횟수: 정밀과 간단을 합쳐 연수생 DAILY, 강사 DAILY_I (한국 시간 기준, AI 오류면 되돌림)
// 전에 분석한 영상은 횟수를 쓰지 않음. 비용 보호용으로 하루 전체 요청은 CAP, CAP_I 까지
import { db, readToken } from "./auth.ts";

const DAILY = 10, DAILY_I = 30, CAP = 30, CAP_I = 60;
const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const fail = (message: string, s = 400) => json({ ok: false, message }, s);

const INSTRUCTOR = "강사";
const str = (x: unknown, n = 200) => String(x ?? "").trim().slice(0, n);
const today = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10); // KST
const within = (ends?: string | null) => !ends || today() <= ends;

type Me = { id: number; name: string; batch: string; active: boolean; enabled_override: boolean | null };
async function whoami(req: Request): Promise<Me | null> {
  const t = await readToken(req);
  if (!t || t.id == null) return null;
  const { data } = await db.from("vball_trainees").select("id,name,batch,active,enabled_override").eq("id", t.id).maybeSingle();
  return data && data.active ? data as Me : null;
}
// AI 동작 분석이 열려 있는지 (sv-api 의 featureMap 과 같은 규칙)
async function aiOpen(me: Me) {
  if (me.batch === INSTRUCTOR) return true;
  const mine = String(me.batch || "1기").split(",").map((x) => x.trim()).filter(Boolean);
  const [{ data: master }, { data: bcs }] = await Promise.all([
    db.from("vball_config").select("*").eq("id", 1).maybeSingle(),
    db.from("vball_batch_config").select("*").in("batch", mine),
  ]);
  if (master && !(master.enabled && within(master.active_until))) return false;
  if (me.enabled_override != null) return me.enabled_override;
  return mine.some((b) => { const c = (bcs || []).find((x: any) => x.batch === b); return c ? !!c.enabled && within(c.active_until) : true; });
}

/* ---------------- 숫자 → 글 (판정은 여기서 정해 AI가 거꾸로 읽지 않게 함) ---------------- */
const MOTION: Record<string, { ko: string; look: string; keys: string[] }> = {
  spike: { ko: "스파이크", keys: ["toss", "start", "takeoff", "cock", "hit", "land"],
    look: "토스에 맞춰 뛰어 점프 최고점에서 쳤는지 → 공을 몸 앞에 두고 때리는지 → 공중에서 때리는 팔을 어깨 뒤로 당겼다가 앞으로 치는 스윙 → 착지. 앞의 것이 틀렸으면 앞의 것을 먼저 고칠 점으로 고릅니다." },
  serve: { ko: "서브", keys: ["toss", "cock", "hit", "follow", "takeoff", "land"], look: "공을 올린 위치 → 공을 몸 앞에서 때리는지 → 팔을 뒤로 당겼다가 치는 스윙 → 체중 이동" },
  toss: { ko: "토스", keys: ["ready", "hit", "follow"], look: "이마 위에서 공을 받는지 → 무릎을 쓰는지 → 몸이 뒤로 젖혀지지 않는지 → 끝까지 팔을 펴는지" },
  over: { ko: "오버 리시브", keys: ["ready", "hit", "follow"], look: "공 아래로 먼저 움직였는지 → 이마 위에서 받는지 → 무릎과 팔을 함께 펴는지" },
  under: { ko: "언더 리시브", keys: ["ready", "hit", "follow"], look: "무릎을 낮췄는지 → 두 팔을 펴서 면을 만들었는지 → 공과 몸 사이 거리 → 팔만 휘두르지 않는지" },
  block: { ko: "블로킹", keys: ["ready", "takeoff", "hit", "land"], look: "점프 전 준비 자세 → 팔을 곧게 뻗어 손을 네트 가까이 두는지 → 착지 균형" },
};
const KEY_KO: Record<string, string> = { toss: "토스(공이 손을 떠남)", start: "출발", takeoff: "도약", cock: "팔 당김", hit: "타격(공 닿음)", land: "착지", ready: "준비", follow: "마무리" };
const RANGE: Record<string, [number, number]> = {
  peak_diff: [-0.6, 0.6], toss_start: [-2, 3], toss_takeoff: [-1, 4], toss_hit: [0, 5], airtime: [0.1, 1.1], jump_cm: [1, 150], jump_v: [0.3, 6],
  hit_elbow: [0, 180], land_knee: [0, 180], hit_knee: [0, 180], ext_elbow: [0, 180], ball_front: [-2, 2], arm_back: [-1, 1], lean: [-90, 90], reach_cm: [140, 400], net_cm: [200, 230], ball_up: [0, 5], ball_deg: [-90, 90],
};
function cleanMetrics(x: any) {
  const o: Record<string, number> = {};
  for (const [k, [a, b]] of Object.entries(RANGE)) { const v = x?.[k]; if (typeof v === "number" && isFinite(v) && v >= a && v <= b) o[k] = Math.round(v * 1000) / 1000; }
  return o;
}
function describe(motion: string, m: Record<string, number>) {
  const L: string[] = [], n = (v: number) => Math.abs(v).toFixed(2);
  if (m.reach_cm != null && m.net_cm) {
    const r5 = (v: number) => Math.round(v / 5) * 5, g = r5(m.reach_cm - m.net_cm);
    L.push(`${motion === "block" ? "블로킹 손끝 높이" : "타점 높이(공을 맞힌 높이)"}: 약 ${r5(m.reach_cm)}cm, 네트(${m.net_cm}cm)${g > 0 ? `보다 약 ${g}cm 위` : g < 0 ? `보다 약 ${-g}cm 아래` : "와 거의 같은 높이"} (10~15cm 오차가 있는 추정값. 키와 점프력에 따라 다르므로 높다 낮다로 평가하지 않음)`);
  }
  if (m.peak_diff != null) {
    if (m.peak_diff > 0.07) L.push(`점프 타이밍: 최고점을 지나 ${n(m.peak_diff)}초 뒤, 내려오면서 맞음 → 점프가 공보다 빨랐음. 이러면 공이 손에 안 맞거나 손끝에 맞기 쉬움 (공을 조금 더 보고 뛰어야 함)`);
    else if (m.peak_diff < -0.07) L.push(`점프 타이밍: 최고점보다 ${n(m.peak_diff)}초 앞, 올라가면서 맞음 → 점프가 공보다 늦었음. 이러면 타점이 낮아지기 쉬움 (조금 더 일찍 뛰어야 함)`);
    else L.push("점프 타이밍: 최고점 근처에서 맞음 → 토스에 잘 맞춰 뛰었음. 출발이 언제였든 타이밍은 좋음");
    // 출발 시간은 토스 높이에 따라 달라지므로 좋고 나쁨을 정하지 않음. 최고점에서 쳤는지 알 때만 참고로 알려 줌
    if (m.toss_start != null) L.push(`참고(평가하지 않음): ${m.toss_start < 0 ? `토스가 손을 떠나기 ${n(m.toss_start)}초 전에` : `토스가 손을 떠나고 ${n(m.toss_start)}초 뒤에`} 출발함`);
  }
  if (m.ball_front != null) L.push(m.ball_front >= 0.1 ? "공 위치: 타격 때 공이 어깨보다 앞에 있음 → 좋음" : m.ball_front > -0.05 ? "공 위치: 타격 때 공이 거의 머리 위에 있음 → 조금 더 앞에 두어야 함" : "공 위치: 타격 때 공이 몸 뒤에 있음 → 공 밑으로 너무 들어감");
  if (m.arm_back != null) L.push(m.arm_back >= 0.05 ? "팔 당김: 때리는 손이 어깨 뒤까지 감 → 좋음" : "팔 당김: 때리는 손이 어깨 뒤로 충분히 가지 않음");
  if (m.hit_elbow != null) L.push(`공이 닿을 때 팔꿈치 각도: ${Math.round(m.hit_elbow)}도 (180도가 완전히 편 것)`);
  if (m.ext_elbow != null) L.push(`공을 보낸 뒤 팔꿈치가 가장 펴졌을 때: ${Math.round(m.ext_elbow)}도`);
  if (m.hit_knee != null) L.push(`공이 닿을 때 무릎 각도: ${Math.round(m.hit_knee)}도 (180도가 곧게 선 것)`);
  if (m.lean != null) L.push(Math.abs(m.lean) < 4 ? "상체: 거의 곧음" : `상체: ${m.lean > 0 ? "앞으로" : "뒤로"} ${Math.abs(Math.round(m.lean))}도 기울어짐`);
  if (m.ball_up != null) L.push(`공을 보낸 뒤 가장 높이 뜬 곳: 머리 위로 본인 키의 약 ${m.ball_up.toFixed(1)}배 (추정값. 목적에 따라 알맞은 높이가 다르므로 높다 낮다로 평가하지 않음)`);
  if (m.ball_deg != null) L.push(`공이 나간 방향: 바닥에서 ${m.ball_deg < 0 ? "아래" : "위"}로 약 ${Math.abs(Math.round(m.ball_deg))}도 (90도가 곧장 위. 옆에서 찍었을 때만 맞는 추정값이라 이것만으로 잘못이라고 하지 않음)`);
  if (m.airtime != null) L.push(`체공 시간: ${n(m.airtime)}초`);
  if (m.land_knee != null) L.push(`착지 뒤 무릎이 가장 굽혀졌을 때: ${Math.round(m.land_knee)}도${m.land_knee > 160 ? " → 무릎을 거의 편 채 착지함 (다칠 수 있어 먼저 고쳐야 함)" : ""}`);
  return L;
}

/* ---------------- AI ---------------- */
// AI가 가끔 한자나 다른 나라 글자를 섞거나 같은 글자를 되풀이함 → 알아보고 다시 받거나, 그 문장만 뺌
const oddText = (s: string) => /[\p{L}]/u.test(s) && (/[^\p{Script=Hangul}\p{Script=Latin}\P{L}]/u.test(s) || /(\p{L}{1,6}?)\1{4,}/u.test(s) || /\uFFFD/.test(s));
const anyOdd = (o: any): boolean => typeof o === "string" ? oddText(o) : !!o && typeof o === "object" && Object.values(o).some(anyOdd);
const tidy = (o: any): any => typeof o === "string" ? (oddText(o) ? o.split(/(?<=[.!?])\s+/).filter((t) => !oddText(t)).join(" ") : o)
  : Array.isArray(o) ? o.map(tidy).filter((v) => v !== "") : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, tidy(v)])) : o;
const S = { type: "STRING" }, A = (min: number, max: number) => ({ type: "ARRAY", items: S, minItems: min, maxItems: max });
const SCHEMA = {
  type: "OBJECT", required: ["level", "good_points", "focus", "next_points", "practice_tips", "comment", "moments"],
  properties: {
    level: { type: "STRING", enum: ["good", "more", "practice"] }, good_points: A(1, 2),
    focus: { type: "OBJECT", required: ["title", "what", "how"], properties: { title: S, what: S, how: S } },
    next_points: A(0, 2), practice_tips: A(0, 2), comment: S,
    moments: { type: "ARRAY", items: { type: "OBJECT", required: ["key", "caption"], properties: { key: S, caption: S } } },
  },
};
async function gemini(parts: unknown[], schema: unknown = SCHEMA, good: (o: any) => boolean = (o) => !!o?.focus?.title) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("AI 키가 설정되어 있지 않아요.");
  let last = "", spare: any = null;
  for (const model of GEMINI_MODELS) for (let tries = 0; tries < 2; tries++) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, signal: AbortSignal.timeout(45000),
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.4 + tries * 0.2, maxOutputTokens: 6000, responseMimeType: "application/json", responseSchema: schema } }),
      });
      const d = await r.json();
      if (!r.ok) { last = `${model} ${r.status} ${d?.error?.message || ""}`; console.log(last); if (r.status === 429 || r.status >= 500) { await new Promise((q) => setTimeout(q, 1200)); continue; } break; }
      const t = (d?.candidates?.[0]?.content?.parts || []).filter((p: any) => !p.thought).map((p: any) => p.text || "").join("");
      const o = JSON.parse(t.replace(/```json|```/g, "").trim());
      if (good(o)) {
        if (!anyOdd(o)) return { out: o, model, usage: d.usageMetadata };
        console.log("이상한 글자가 섞여 다시 받음", model); const t2 = tidy(o); if (!spare && good(t2)) spare = { out: t2, model, usage: d.usageMetadata }; last = "이상한 글자"; if (spare && tries) return spare; continue;
      }
      last = "빈 응답";
    } catch (e) { last = String(e); console.log(model, last); }
  }
  if (spare) return spare;
  throw new Error(last);
}

/* ---------------- 하루 횟수와 같은 영상 알아보기 ---------------- */
type Sig = { sha: string; dur: number; look: string };
function cleanSig(x: any): Sig | null {
  const sha = /^[0-9a-f]{64}$/.test(x?.sha) ? x.sha as string : "", look = /^[0-9a-f]{192}$/.test(x?.look) ? x.look as string : "", dur = typeof x?.dur === "number" && x.dur > 0 && x.dur < 600 ? x.dur : 0;
  return sha || (look && dur) ? { sha, dur, look } : null;
}
const bits = (n: number) => { let c = 0; while (n) { c += n & 1; n >>= 1; } return c; };
function sameVideo(a: Sig, v: any) {
  if (a.sha && a.sha === v.sha) return true;
  if (!a.look || !v.look || a.look.length !== v.look.length || !a.dur || Math.abs(a.dur - v.dur) > 0.06) return false;
  let d = 0; for (let i = 0; i < a.look.length; i++) d += bits(parseInt(a.look[i], 16) ^ parseInt(v.look[i], 16));
  return d <= a.look.length * 4 * 0.1; // 밝기 무늬가 90% 넘게 같으면 같은 영상
}
async function seenBefore(me: Me, sig: Sig | null) {
  if (!sig) return false;
  const { data } = await db.from("sv_motion_videos").select("sha,dur,look").eq("trainee_id", me.id).order("created_at", { ascending: false }).limit(400);
  return (data || []).some((v: any) => sameVideo(sig, v));
}
const limits = (me: Me) => me.batch === INSTRUCTOR ? { limit: DAILY_I, cap: CAP_I } : { limit: DAILY, cap: CAP };
async function usedToday(me: Me) {
  const { data } = await db.from("sv_motion_usage").select("used,calls").eq("trainee_id", me.id).eq("date", today()).maybeSingle();
  return data || { used: 0, calls: 0 };
}
// 한 번 쓰기: 되면 { left, undo, done }, 안 되면 안내 글
async function spend(me: Me, sig: Sig | null, again = false) { // again: 이미 분석한 기록을 이어서 볼 때
  const { limit, cap } = limits(me), day = today(), seen = await seenBefore(me, sig), same = seen || again;
  const { data: used, error } = await db.rpc("sv_motion_use", { p_trainee: me.id, p_date: day, p_limit: limit, p_cap: cap, p_same: same });
  if (error) { console.error("횟수 기록 실패", error.message); return { stop: fail("잠시 후 다시 해 주세요.", 500) }; }
  if (used == null) {
    const u = await usedToday(me);
    return { stop: u.used >= limit && !same ? fail(`오늘 영상 분석 ${limit}번을 모두 썼어요. 전에 분석한 영상은 다시 볼 수 있고, 새 영상은 내일 할 수 있어요.`, 429) : fail("오늘은 분석을 너무 많이 했어요. 내일 다시 해 주세요.", 429) };
  }
  return {
    left: Math.max(0, limit - used), same,
    undo: async () => { await db.rpc("sv_motion_unuse", { p_trainee: me.id, p_date: day, p_same: same }); },
    done: async () => { if (sig && !seen) await db.from("sv_motion_videos").insert({ trainee_id: me.id, sha: sig.sha || null, dur: sig.dur || null, look: sig.look || null }); },
  };
}
async function quota(me: Me, b: any) {
  const [u, same] = await Promise.all([usedToday(me), seenBefore(me, cleanSig(b.sig))]), { limit } = limits(me);
  return json({ ok: true, limit, left: Math.max(0, limit - u.used), same });
}

// 내 키: tall을 보내면 저장, 안 보내면 읽기 (본인 것만)
async function prefs(me: Me, b: any) {
  if (b.tall !== undefined) {
    const tall = Math.round(Number(b.tall));
    if (!(tall >= 130 && tall <= 220)) return fail("키를 130에서 220 사이 숫자로 적어 주세요.");
    const { error } = await db.from("sv_motion_prefs").upsert({ trainee_id: me.id, tall, updated_at: new Date().toISOString() });
    if (error) { console.error("키 저장 실패", error.message); return fail("키를 저장하지 못했어요.", 500); }
    if (b.id && b.reach) { // 방금 본 결과에 높이 더하기
      const { data: row } = await db.from("sv_motion").select("metrics,track").eq("id", Number(b.id) || 0).eq("trainee_id", me.id).maybeSingle(), cm = cleanMetrics({ reach_cm: b.reach.cm }).reach_cm, gy = Number(b.reach.gy);
      if (row && cm && isFinite(gy)) await db.from("sv_motion").update({ metrics: { ...row.metrics, reach_cm: cm }, track: { ...row.track, reach: { by: "tall", tall, cm, gy } } }).eq("id", Number(b.id)).eq("trainee_id", me.id);
    }
    return json({ ok: true, tall });
  }
  const { data } = await db.from("sv_motion_prefs").select("tall").eq("trainee_id", me.id).maybeSingle();
  return json({ ok: true, tall: data?.tall ?? null });
}

/* ---------------- 간단분석 (고르게 뽑은 사진 6장 → 글로만) ---------------- */
const SIMPLE = {
  type: "OBJECT", required: ["stars", "good_points", "improve_points", "practice_tips", "comment"],
  properties: { stars: { type: "INTEGER" }, good_points: A(1, 2), improve_points: A(1, 2), practice_tips: A(1, 2), comment: S },
};
async function simple(me: Me, b: any) {
  const mo = MOTION[b.motion];
  if (!mo) return fail("동작 종류를 확인해 주세요.");
  const frames = (Array.isArray(b.frames) ? b.frames : []).slice(0, 6).map((f: any) => ({ time: Number(f?.time) || 0, b64: String(f?.image || "").replace(/^data:image\/jpeg;base64,/, "") }))
    .filter((f: any) => f.b64.length > 500 && f.b64.length < 900000 && /^[A-Za-z0-9+/=]+$/.test(f.b64));
  if (!frames.length) return fail("분석할 장면이 없어요. 다시 시도해 주세요.");
  if (!(await aiOpen(me))) return fail("지금은 AI 동작 분석을 쓸 수 없는 기간이에요.", 403);
  const u = await spend(me, cleanSig(b.sig));
  if (u.stop) return u.stop;
  const prompt = `당신은 20년 경력의 배구 전문 코치입니다. 아래 이미지는 연수생이 "${mo.ko}" 동작을 하는 영상에서 처음부터 끝까지 시간 순서대로 고르게 뽑은 ${frames.length}장의 연속 사진입니다.
사진을 시간 순서대로 보고 자세, 타이밍, 무게중심 이동, 팔과 손 동작을 평가하세요.
- 시간을 말할 때는 "7~8초 구간에서"처럼 1초 단위로 여유 있게 말합니다. 여러 사진에 걸친 습관은 "전반적으로"처럼 말합니다. 사진 사이의 일은 추측하지 않습니다.
- 보이는 것만 말하고, 쉬운 존댓말로 짧게 씁니다. 이모지는 쓰지 않습니다. 한글로만 쓰고 한자, 일본어, 중국어 글자를 섞지 않습니다.
[쓸 내용]
- stars: 별 1~5개. 지금 동작이 이 연수 단계에서 얼마나 갖춰졌는지. 5=자세와 이어지는 흐름이 모두 안정됨, 4=기본이 잘 잡혔고 작은 것 하나만 다듬으면 됨, 3=기본 모양은 나오고 고칠 것이 한두 가지 뚜렷함, 2=중요한 자세가 아직 안 잡힘, 1=동작을 처음 배우는 단계. 보이는 모습 그대로 고르고 무조건 3이나 4를 주지 않습니다. 글에는 별 개수나 점수를 쓰지 않습니다
- good_points: 잘한 점, 칭찬 위주로 각 한 문장
- improve_points: 고칠 점, 어떤 문제가 보이는지만 각 한 문장
- practice_tips: improve_points를 고치는 구체적인 연습 방법, 같은 순서로 각 한두 문장
- comment: 격려하는 종합 코멘트 한두 문장`;
  const parts: unknown[] = [{ text: prompt }];
  for (const f of frames) parts.push({ text: `[촬영 시작 후 ${f.time}초]` }, { inline_data: { mime_type: "image/jpeg", data: f.b64 } });
  let ai;
  try { ai = await gemini(parts, SIMPLE, (o) => Array.isArray(o?.good_points) && Array.isArray(o?.improve_points)); } catch (e) {
    console.error("AI 실패", String(e)); await u.undo!();
    return fail("AI 코치가 지금 답하지 못했어요. 횟수는 줄지 않았어요. 잠시 후 다시 해 주세요.", 502);
  }
  await u.done!(); console.log("사용량(간단)", ai.model, JSON.stringify(ai.usage || {}));
  const o = ai.out, list = (x: unknown) => (Array.isArray(x) ? x : []).slice(0, 2).map((v) => str(v, 400)).filter(Boolean), st = Math.round(Number(o.stars));
  return json({ ok: true, score: st >= 1 && st <= 5 ? st * 20 : null, /* 별 1~5개를 20~100으로 저장 (예전 기록과 같은 자리) */ good_points: list(o.good_points), improve_points: list(o.improve_points), practice_tips: list(o.practice_tips), comment: str(o.comment, 400), ai_model: ai.model, left: u.left });
}

async function analyze(me: Me, b: any) {
  const mo = MOTION[b.motion];
  if (!mo) return fail("동작 종류를 확인해 주세요.");
  const frames = (Array.isArray(b.frames) ? b.frames : []).slice(0, 6).map((f: any) => ({ key: mo.keys.includes(f?.key) || /^x[1-6]$/.test(f?.key) ? f.key as string : "", rel: Math.max(-5, Math.min(5, Number(f?.rel) || 0)), b64: String(f?.image || "").replace(/^data:image\/jpeg;base64,/, "") }))
    .filter((f: any) => f.key && f.b64.length > 500 && f.b64.length < 700000 && /^[A-Za-z0-9+/=]+$/.test(f.b64));
  if (frames.length < 2) return fail("분석할 장면이 없어요. 다시 시도해 주세요.");
  const track = b.track;
  if (!track || !Array.isArray(track.t) || !Array.isArray(track.p) || JSON.stringify(track).length > 400000) return fail("움직임 기록이 올바르지 않아요. 다시 시도해 주세요.");
  if (!(await aiOpen(me))) return fail("지금은 AI 동작 분석을 쓸 수 없는 기간이에요.", 403);

  const { data: before } = Number(b.redo) ? await db.from("sv_motion").select("id").eq("id", Number(b.redo)).eq("trainee_id", me.id).eq("motion", b.motion).maybeSingle() : { data: null };
  const u = await spend(me, cleanSig(b.sig), !!before);
  if (u.stop) return u.stop;

  const metrics = cleanMetrics(b.metrics), facts = describe(b.motion, metrics);
  const named = frames.filter((f: any) => KEY_KO[f.key]); // x1~x6은 타격 앞뒤를 고르게 뽑은 참고 사진
  const prompt = `당신은 초등·중등 교사 대상 배구 연수의 따뜻하고 정확한 배구 코치입니다. 연수생이 "${mo.ko}" 영상을 집에서 돌려 보며 배구일기를 쓰고, 내일 스스로 고쳐 볼 한 가지를 찾으려고 합니다.
아래에 핵심 순간 사진 ${frames.length}장(시간 순서)과 영상에서 잰 값이 있습니다. 여러 사람이 보이면 사진 한가운데 사람이 분석 대상입니다.

[잰 값]
${facts.length ? facts.map((x) => "- " + x).join("\n") : "- 잰 값 없음 (사진만 보고 판단)"}

[보는 순서] ${mo.look}

[규칙]
1. 고칠 점(focus)은 딱 하나만 고릅니다. 다칠 위험이 뚜렷하면 그것을 먼저, 아니면 [보는 순서]에서 처음 걸리는 것으로 고릅니다. 모두 좋으면 더 잘하기 위한 도전 하나를 고릅니다.
2. 잰 값과 사진에서 실제로 보이는 것만 말합니다. 잰 값의 판정을 뒤집지 않습니다. 안 보이거나 흐린 것은 언급하지 않습니다. 잰 값에 없는 숫자를 만들지 않습니다. 
   타이밍은 오직 [잰 값]의 '점프 타이밍'으로만 평가합니다. 출발이 빨랐다, 늦었다, 미리 출발했다는 것 자체는 칭찬도 지적도 하지 않습니다. '점프 타이밍'이 없으면 good_points, focus, next_points, moments 어디에서도 타이밍이 좋다 나쁘다를 말하지 않습니다.
3. 프로 선수 평균이나 표준 각도 같은 기준 수치를 지어내지 않습니다.
4. 쉬운 존댓말(~해요, ~해 보세요)로 짧게 씁니다. 전문 용어와 영어를 피합니다. 의학적 조언은 하지 않습니다.
5. 이모지를 쓰지 않습니다. 한글로만 쓰고 한자, 일본어, 중국어 글자를 섞지 않습니다.

[쓸 내용]
- level: 전체 느낌. good(좋아요) / more(조금 더) / practice(연습 필요)
- good_points: 구체적으로 잘한 점 1~2개, 각 한 문장
- focus.title: 내일 고칠 한 가지를 행동으로, 20자 안팎 (예: "공을 몸 앞에 두고 치세요")
- focus.what: 지금 어떤 모습인지 한두 문장
- focus.how: 내일 바로 해 볼 연습 한 가지. 혼자 또는 짝과 할 수 있게, 횟수를 넣어 한두 문장
- next_points: 그다음에 볼 점 0~2개, 각 한 문장
- practice_tips: next_points를 고치는 연습 방법, 같은 순서로 같은 개수
- comment: 격려 한두 문장
- moments: 사진마다 그 순간의 관찰을 25자 안팎 한 문장으로. key는 ${named.map((f: any) => `"${f.key}"`).join(", ")}만 씁니다`;
  const parts: unknown[] = [{ text: prompt }];
  for (const f of frames) parts.push({ text: KEY_KO[f.key] ? `[${f.key}] ${KEY_KO[f.key]} 순간` : `(참고) ${KEY_KO.hit} ${Math.abs(f.rel).toFixed(2)}초 ${f.rel < 0 ? "전" : "뒤"}` }, { inline_data: { mime_type: "image/jpeg", data: f.b64 } });

  let ai;
  try { ai = await gemini(parts); } catch (e) {
    console.error("AI 실패", String(e)); await u.undo!();
    return fail("AI 코치가 지금 답하지 못했어요. 횟수는 줄지 않았어요. 잠시 후 다시 해 주세요.", 502);
  }
  await u.done!(); console.log("사용량", ai.model, JSON.stringify(ai.usage || {}));
  const o = ai.out, list = (x: unknown, n: number) => (Array.isArray(x) ? x : []).slice(0, n).map((v) => str(v, 400)).filter(Boolean);
  const focus = { title: str(o.focus.title, 60), what: str(o.focus.what, 400), how: str(o.focus.how, 400) };
  const feedback = {
    level: ["good", "more", "practice"].includes(o.level) ? o.level : "more", good_points: list(o.good_points, 2), focus,
    improve_points: [`${focus.title.replace(/[.\s]+$/, "")}. ${focus.what}`, ...list(o.next_points, 2)], practice_tips: [focus.how, ...list(o.practice_tips, 2)], comment: str(o.comment, 400),
    moments: (Array.isArray(o.moments) ? o.moments : []).filter((q: any) => named.some((f: any) => f.key === q?.key)).slice(0, 6).map((q: any) => ({ key: q.key, caption: str(q.caption, 80) })).filter((q: any) => q.caption), ai_model: ai.model,
  };

  const { data: past } = await db.from("sv_motion").select("metrics,toss_tag,created_at").eq("trainee_id", me.id).eq("motion", b.motion).neq("id", Number(b.redo) || 0).not("record_id", "is", null).order("created_at", { ascending: false }).limit(30); // redo: 같은 영상을 더 정확하게 다시 볼 때 앞 결과는 비교에서 뺌
  const tag = b.motion === "spike" && ["low", "high"].includes(b.toss_tag) ? b.toss_tag as string : null;
  const { data: row, error } = await db.from("sv_motion").insert({ trainee_id: me.id, motion: b.motion, toss_tag: tag, metrics, feedback, track }).select("id").single();
  if (error) console.error("저장 실패", error.message);
  return json({ ok: true, id: row?.id ?? null, feedback, left: u.left, prev: past?.[0] ? { metrics: past[0].metrics, at: past[0].created_at } : null, compare: compareToss(tag, metrics, past || []) });
}
// 낮은 토스와 높은 토스에 각각 맞춰 최고점에서 쳤는지 (출발 시간은 평가하지 않음)
function compareToss(tag: string | null, m: Record<string, number>, past: any[]) {
  if (!tag || m.peak_diff == null) return null;
  const other = past.find((p) => p.toss_tag && p.toss_tag !== tag && p.metrics?.peak_diff != null && Date.now() - new Date(p.created_at).getTime() < 14 * 864e5);
  if (!other) return null;
  const hi = tag === "high" ? m.peak_diff : other.metrics.peak_diff, lo = tag === "low" ? m.peak_diff : other.metrics.peak_diff;
  const say = (v: number) => v > 0.07 ? "최고점을 지나 내려오면서" : v < -0.07 ? "최고점 전에 올라가면서" : "최고점에서", good = (v: number) => Math.abs(v) <= 0.07;
  const end = good(hi) && good(lo) ? "토스 높이가 달라도 잘 맞추고 있어요." : good(lo) ? "높은 토스에 맞추는 연습을 해 보세요." : good(hi) ? "낮은 토스에 맞추는 연습을 해 보세요." : "토스를 보고 뛰는 때를 맞추는 연습을 해 보세요.";
  return `낮은 토스는 ${say(lo)}, 높은 토스는 ${say(hi)} 쳤어요. ${end}`;
}

// 성장 기록(vball_records)과 연결 — 본인 것끼리만
async function link(me: Me, b: any) {
  const { data: r } = await db.from("vball_records").select("id").eq("id", Number(b.record_id) || 0).eq("trainee_id", me.id).maybeSingle();
  if (!r) return fail("기록을 찾을 수 없어요.", 404);
  await db.from("sv_motion").delete().eq("record_id", r.id).eq("trainee_id", me.id).neq("id", Number(b.id) || 0); // 더 정확하게 다시 본 결과로 바꿈
  const { data, error } = await db.from("sv_motion").update({ record_id: r.id }).eq("id", Number(b.id) || 0).eq("trainee_id", me.id).is("record_id", null).select("id");
  return error || !data?.length ? fail("연결하지 못했어요.") : json({ ok: true });
}
async function list(me: Me) {
  const { data } = await db.from("sv_motion").select("record_id,level:feedback->>level").eq("trainee_id", me.id).not("record_id", "is", null);
  return json({ ok: true, items: data || [] });
}
async function get(me: Me, b: any) {
  const { data: r } = await db.from("sv_motion").select("*").eq("record_id", Number(b.record_id) || 0).eq("trainee_id", me.id).maybeSingle();
  if (!r) return fail("움직임 기록을 찾을 수 없어요.", 404);
  const { data: p } = await db.from("sv_motion").select("metrics").eq("trainee_id", me.id).eq("motion", r.motion).not("record_id", "is", null).lt("created_at", r.created_at).order("created_at", { ascending: false }).limit(1);
  return json({ ok: true, data: { id: r.id, motion: r.motion, toss_tag: r.toss_tag, metrics: r.metrics, feedback: tidy(r.feedback), track: r.track, prev: p?.[0] ? { metrics: p[0].metrics } : null } });
}

// AI 모델을 쓸 수 있는지 확인 (글을 만들지 않아 비용 없음)
async function check() {
  const key = Deno.env.get("GEMINI_API_KEY") || "";
  const models = await Promise.all(GEMINI_MODELS.map(async (m) => {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}`, { headers: { "x-goog-api-key": key } }).catch(() => null);
    await r?.body?.cancel(); return { model: m, status: r?.status ?? 0 };
  }));
  return json({ ok: models.some((m) => m.status === 200), models });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("POST만 됩니다.", 405);
  try {
    const b = await req.json().catch(() => null);
    if (!b) return fail("요청이 올바르지 않아요.");
    if (b.action === "check") return await check();
    const me = await whoami(req);
    if (!me) return fail("다시 로그인해 주세요.", 401);
    if (b.action === "analyze") return await analyze(me, b);
    if (b.action === "simple") return await simple(me, b);
    if (b.action === "quota") return await quota(me, b);
    if (b.action === "prefs") return await prefs(me, b);
    if (b.action === "link") return await link(me, b);
    if (b.action === "list") return await list(me);
    if (b.action === "get") return await get(me, b);
    return fail("알 수 없는 요청이에요.");
  } catch (e) { console.error(e); return fail("서버에 문제가 생겼어요. 잠시 후 다시 해 주세요.", 500); }
});
