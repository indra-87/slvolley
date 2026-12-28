// 슬기로운 배구생활 통합 API (sv-api)
// - 회원 명단: vball_trainees (AI 동작 분석 앱과 공유, batch '강사' = 강사 계정)
// - AI 동작 분석 기능 ON/OFF: vball_config(마스터) + vball_batch_config(기수) + vball_trainees.enabled_override(개인)
// - 희망 조사 / 영상 자료실 ON/OFF: sv_features
// 모든 요청: POST { action, ... }  /  인증: Authorization: Bearer <token>
import { createClient } from "npm:@supabase/supabase-js@2";
import { ADMIN_PASSWORD, geminiKey, SECRET, SERVICE_KEY } from "./env.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const fail = (message: string, s = 400) => json({ ok: false, message }, s);

const db = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE_KEY, { auth: { persistSession: false } });

const INSTRUCTOR = "강사";
const USER_HOURS = 24 * 60, ADMIN_HOURS = 6, MAX_FAIL = 5, LOCK_MIN = 10;
const FEATURES = ["survey", "ai", "videos", "diary", "review", "daily", "aftercare", "score"] as const;
const SV_FEATS = ["survey", "videos", "diary", "review", "daily", "aftercare", "score"];
const DPARTS = ["리시브", "수비", "공격", "세터"]; // 매일 선택 연습 파트·에프터서비스 파트
const PARTS = ["리시브", "수비", "공격", "세터(토스)"];
const POS = ["레프트", "세터", "라이트", "센터(속공)", "앞차", "백차", "레프트백", "센터백", "라이트백"];
const today = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10); // KST
const within = (ends?: string | null) => !ends || today() <= ends;
const okDate = (x: unknown) => x === "" || x == null || /^\d{4}-\d{2}-\d{2}$/.test(String(x));
const str = (x: unknown, n = 200) => String(x ?? "").trim().slice(0, n);
// 기수는 여러 개 가능: "1기,2기" (두 기수 모두 참여). 강사는 "강사" 하나만.
const batchesOf = (b?: string | null) => String(b || "1기").split(",").map((x) => x.trim()).filter(Boolean);
const overlaps = (mine: string[], targets?: string[] | null) => !targets?.length || targets.some((x) => mine.includes(x));
function normBatch(x: unknown) {
  const parts = [...new Set(String(x ?? "").split(/[,/·+&\s]+/).map((v) => v.trim()).filter(Boolean).map((v) => /^\d+$/.test(v) ? v + "기" : v))];
  if (parts.includes(INSTRUCTOR)) return INSTRUCTOR;
  return parts.sort((a, b) => a.localeCompare(b, "ko", { numeric: true })).join(",").slice(0, 40) || "1기";
}

/* ---------------- 토큰 (HMAC-SHA256) ---------------- */
const enc = new TextEncoder();
let keyP: Promise<CryptoKey> | null = null;
const hkey = () => keyP ??= crypto.subtle.importKey("raw", enc.encode("sv:" + SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));
async function sign(p: string) { return b64u(await crypto.subtle.sign("HMAC", await hkey(), enc.encode(p))); }
type Tok = { r: "t" | "i" | "a"; id: number | null; n: string; e: number };
async function issue(t: Omit<Tok, "e">, hours: number) {
  const p = b64u(enc.encode(JSON.stringify({ ...t, e: Date.now() + hours * 36e5 })));
  return `${p}.${await sign(p)}`;
}
async function readToken(req: Request): Promise<Tok | null> {
  const [p, s] = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").split(".");
  if (!p || !s) return null;
  const good = await sign(p);
  if (good.length !== s.length) return null;
  let diff = 0; for (let i = 0; i < s.length; i++) diff |= good.charCodeAt(i) ^ s.charCodeAt(i);
  if (diff) return null;
  try {
    const o = JSON.parse(decodeURIComponent(escape(unb64u(p)))) as Tok;
    return o.e > Date.now() ? o : null;
  } catch { return null; }
}

/* ---------------- 잠금 ---------------- */
async function lockState(key: string) {
  const { data } = await db.from("sv_login_lock").select("*").eq("key", key).maybeSingle();
  return data as { fails: number; locked_until: string | null } | null;
}
async function addFail(key: string) {
  const l = await lockState(key);
  const fails = (l?.fails || 0) + 1;
  await db.from("sv_login_lock").upsert(fails >= MAX_FAIL
    ? { key, fails: 0, locked_until: new Date(Date.now() + LOCK_MIN * 6e4).toISOString() }
    : { key, fails, locked_until: null });
}
const clearFail = (key: string) => db.from("sv_login_lock").upsert({ key, fails: 0, locked_until: null });

/* ---------------- 사용자 / 기능 권한 ---------------- */
type Trainee = { id: number; name: string; code: string; batch: string; active: boolean; enabled_override: boolean | null };
const pub = (t: Trainee) => ({ id: t.id, name: t.name, batch: t.batch || "1기", role: t.batch === INSTRUCTOR ? "instructor" : "trainee" });

async function featureMap(t: Trainee | null, role: string) {
  if (role !== "trainee") return { survey: true, ai: role === "instructor", videos: true, diary: true, review: true, daily: true, aftercare: true, score: true };
  const mine = batchesOf(t!.batch);
  const [{ data: sf }, { data: master }, { data: bcs }] = await Promise.all([
    db.from("sv_features").select("*").in("batch", mine),
    db.from("vball_config").select("*").eq("id", 1).maybeSingle(),
    db.from("vball_batch_config").select("*").in("batch", mine),
  ]);
  // 여러 기수에 속하면, 그중 한 기수라도 열려 있으면 사용 가능
  const f = (k: string) => (sf || []).some((r: any) => r.feature === k && r.enabled && within(r.ends));
  let ai = !!(master ? master.enabled && within(master.active_until) : true);
  if (ai) {
    if (t!.enabled_override === true) ai = true;
    else if (t!.enabled_override === false) ai = false;
    else ai = mine.some((b) => { const c = (bcs || []).find((x: any) => x.batch === b); return c ? !!c.enabled && within(c.active_until) : true; });
  }
  return { survey: f("survey"), ai, videos: f("videos"), diary: f("diary"), review: f("review"), daily: f("daily"), aftercare: f("aftercare"), score: f("score") };
}

async function getTrainee(id: number) {
  const { data } = await db.from("vball_trainees").select("id,name,code,batch,active,enabled_override").eq("id", id).maybeSingle();
  return data as Trainee | null;
}
// 토큰 확인 + DB 재확인 (비활성화 즉시 반영)
async function auth(req: Request) {
  const t = await readToken(req);
  if (!t) return null;
  if (t.r === "a") return { tok: t, trainee: null, role: "admin" as const };
  const tr = await getTrainee(t.id!);
  if (!tr || !tr.active) return null;
  return { tok: t, trainee: tr, role: tr.batch === INSTRUCTOR ? "instructor" as const : "trainee" as const };
}
async function surveyDone(id: number | null) {
  if (!id) return false;
  const { count } = await db.from("sv_survey").select("trainee_id", { count: "exact", head: true }).eq("trainee_id", id);
  return (count || 0) > 0;
}
// 지금 진행 중이거나 다가오는 기수 (1기·2기 모두 듣는 사람용). 모두 끝났으면 마지막 기수
async function batchInfo(t: Trainee) {
  const mine = batchesOf(t.batch);
  const { data } = await db.from("sv_days").select("batch,date").in("batch", mine);
  const list = mine.map((b) => { const ds = (data || []).filter((d: any) => d.batch === b).map((d: any) => d.date as string).sort(); return { batch: b, from: ds[0] || null, to: ds[ds.length - 1] || null }; })
    .sort((x, y) => (x.from || "9") < (y.from || "9") ? -1 : 1);
  const cur = list.find((g) => g.to && g.to >= today()) || [...list].reverse().find((g) => g.to) || list[0];
  return { list, current: cur.batch };
}
async function flags(t: Trainee | null) {
  if (!t) return { survey_done: false, diary_today: false, review_done: false, aftercare_done: false };
  const id = t.id;
  const c = async (tb: string, f: (q: any) => any) => { const { count } = await f(db.from(tb).select("trainee_id", { count: "exact", head: true }).eq("trainee_id", id)); return (count || 0) > 0; };
  const cur = t.batch === INSTRUCTOR ? null : (await batchInfo(t)).current;
  const [a, b, r, ac] = await Promise.all([c("sv_survey", (q) => q), c("sv_diary", (q) => q.eq("date", today())), c("sv_reviews", (q) => cur ? q.eq("batch", cur) : q), c("sv_aftercare", (q) => q)]);
  return { survey_done: a, diary_today: b, review_done: r, aftercare_done: ac };
}
async function notice() {
  const { data } = await db.from("sv_config").select("value").eq("key", "notice").maybeSingle();
  return typeof data?.value === "string" ? data.value : "";
}

/* ---------------- 핸들러 ---------------- */
async function login(b: any) {
  const name = str(b.name, 30), code = str(b.code, 30);
  if (!name || !code) return fail("이름과 개인확인코드를 입력해 주세요.");
  const lk = "u:" + name.toLowerCase();
  const l = await lockState(lk);
  if (l?.locked_until && new Date(l.locked_until).getTime() > Date.now())
    return fail(`시도 횟수를 초과했어요. ${Math.ceil((new Date(l.locked_until).getTime() - Date.now()) / 6e4)}분 후 다시 시도해 주세요.`, 429);
  const { data } = await db.from("vball_trainees").select("id,name,code,batch,active,enabled_override").ilike("name", name).eq("code", code);
  const t = (data || []).find((r: Trainee) => r.name.trim().toLowerCase() === name.toLowerCase()) as Trainee | undefined;
  if (!t) { await addFail(lk); return fail("이름 또는 개인확인코드가 일치하지 않아요.", 401); }
  if (!t.active) return fail("사용이 중지된 계정이에요. 강사님께 문의해 주세요.", 403);
  await clearFail(lk);
  await logVisit(t);
  const u = pub(t);
  const token = await issue({ r: u.role === "instructor" ? "i" : "t", id: t.id, n: t.name }, USER_HOURS);
  return json({ ok: true, token, user: u, features: await featureMap(t, u.role), notice: await notice(), ...(await flags(t)) });
}

async function adminLogin(b: any) {
  const lk = "admin";
  const l = await lockState(lk);
  if (l?.locked_until && new Date(l.locked_until).getTime() > Date.now()) return fail("시도 횟수를 초과했어요. 잠시 후 다시 시도해 주세요.", 429);
  if (!ADMIN_PASSWORD || str(b.password, 200) !== ADMIN_PASSWORD) { await addFail(lk); return fail("비밀번호가 올바르지 않아요.", 401); }
  await clearFail(lk);
  return json({ ok: true, token: await issue({ r: "a", id: null, n: "관리자" }, ADMIN_HOURS), user: { id: null, name: "관리자", batch: "", role: "admin" } });
}

async function surveyGet(me: Trainee) {
  const { data } = await db.from("sv_survey").select("*").eq("trainee_id", me.id).maybeSingle();
  return json({ ok: true, survey: data || null, parts: PARTS, positions: POS });
}
async function surveySave(me: Trainee, b: any) {
  const part = str(b.part, 20);
  if (!PARTS.includes(part)) return fail("연습하고 싶은 파트를 하나 골라 주세요.");
  const positions = (Array.isArray(b.positions) ? b.positions : []).map(String).filter((p: string) => POS.includes(p));
  const row = { trainee_id: me.id, part, memo: str(b.memo, 1000), positions: [...new Set(positions)], updated_at: new Date().toISOString() };
  const { error } = await db.from("sv_survey").upsert(row);
  if (error) return fail("저장하지 못했어요.", 500);
  return json({ ok: true, survey: row });
}

async function videosList(batch: string | null) {
  const { data } = await db.from("sv_videos").select("*").order("date", { ascending: false }).limit(300);
  const list = (data || []).filter((v: any) => !batch || overlaps(batchesOf(batch), v.batches));
  return json({ ok: true, videos: list.map((v: any) => ({ video_id: v.video_id, title: v.title, date: v.date, category: v.category, players: v.players || [] })) });
}

/* ---------------- 관리자 ---------------- */
async function batchList() {
  const { data } = await db.from("vball_trainees").select("batch");
  const s = new Set(["1기", "2기"]);
  (data || []).forEach((r: any) => r.batch && r.batch !== INSTRUCTOR && batchesOf(r.batch).forEach((b) => s.add(b)));
  return [...s].sort((a, b) => a.localeCompare(b, "ko", { numeric: true }));
}
async function adminData() {
  const [{ data: tr }, batches, { data: sf }, { data: bc }, { data: master }, nt] = await Promise.all([
    db.from("vball_trainees").select("id,name,code,batch,active,enabled_override,created_at").order("name"),
    batchList(),
    db.from("sv_features").select("*"),
    db.from("vball_batch_config").select("*"),
    db.from("vball_config").select("*").eq("id", 1).maybeSingle(),
    notice(),
  ]);
  const grid = batches.map((batch) => {
    const g = (k: string) => { const r = (sf || []).find((x: any) => x.batch === batch && x.feature === k); return { enabled: !!r?.enabled, ends: r?.ends || "" }; };
    const a = (bc || []).find((x: any) => x.batch === batch);
    return { batch, survey: g("survey"), videos: g("videos"), diary: g("diary"), review: g("review"), daily: g("daily"), aftercare: g("aftercare"), score: g("score"), ai: { enabled: a ? !!a.enabled : true, ends: a?.active_until || "" } };
  });
  return json({ ok: true, trainees: tr || [], batches, features: grid, ai_master: master || { enabled: true }, notice: nt });
}

async function featureSave(b: any) {
  const batch = str(b.batch, 20), feature = str(b.feature, 10);
  if (!batch || batch === INSTRUCTOR || !FEATURES.includes(feature as any)) return fail("기수와 기능을 확인해 주세요.");
  if (!okDate(b.ends)) return fail("날짜 형식이 올바르지 않아요.");
  const ends = b.ends || null, enabled = b.enabled === true, now = new Date().toISOString();
  const { error } = feature === "ai"
    ? await db.from("vball_batch_config").upsert({ batch, enabled, active_until: ends, updated_at: now })
    : await db.from("sv_features").upsert({ batch, feature, enabled, ends, updated_at: now });
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true });
}

async function aiMasterSave(b: any) {
  if (!okDate(b.active_until)) return fail("날짜 형식이 올바르지 않아요.");
  const patch: Record<string, unknown> = { enabled: b.enabled === true, active_until: b.active_until || null, message: str(b.message, 300) || null, updated_at: new Date().toISOString() };
  if ("training_start_date" in b) { if (!okDate(b.training_start_date)) return fail("날짜 형식이 올바르지 않아요."); patch.training_start_date = b.training_start_date || null; }
  const { error } = await db.from("vball_config").update(patch).eq("id", 1);
  return error ? fail("저장하지 못했어요.", 500) : json({ ok: true });
}

function cleanTrainee(r: any) {
  const name = str(r.name, 30), code = str(r.code, 30), batch = normBatch(r.batch);
  if (!name || !code) return { err: "이름 또는 코드 없음" };
  const ov = r.enabled_override === true ? true : r.enabled_override === false ? false : null;
  return { row: { name, code, batch, active: r.active !== false, enabled_override: ov } };
}
async function traineeSave(b: any) {
  const c = cleanTrainee(b);
  if (c.err) return fail("이름과 개인확인코드를 입력해 주세요.");
  const row = c.row!;
  // 같은 이름+코드 중복 방지
  const { data: dup } = await db.from("vball_trainees").select("id").ilike("name", row.name).eq("code", row.code);
  if ((dup || []).some((d: any) => d.id !== Number(b.id))) return fail("같은 이름과 코드를 가진 사람이 이미 있어요. 코드를 바꿔 주세요.", 409);
  const q = b.id ? db.from("vball_trainees").update(row).eq("id", Number(b.id)) : db.from("vball_trainees").insert(row);
  const { error } = await q;
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true });
}
async function traineeBulk(b: any) {
  const rows = Array.isArray(b.rows) ? b.rows.slice(0, 500) : [];
  const skip = b.mode === "skip";
  const { data: all } = await db.from("vball_trainees").select("id,name");
  const byName = new Map((all || []).map((r: any) => [r.name.trim().toLowerCase(), r.id]));
  let created = 0, updated = 0, skipped = 0, rejected = 0;
  const ins: any[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const c = cleanTrainee(r);
    if (c.err) { rejected++; continue; }
    const k = c.row!.name.toLowerCase();
    if (seen.has(k)) { rejected++; continue; }
    seen.add(k);
    const id = byName.get(k);
    if (id) {
      if (skip) { skipped++; continue; }
      const { enabled_override: _o, ...rest } = c.row!;
      const { error } = await db.from("vball_trainees").update(rest).eq("id", id);
      error ? rejected++ : updated++;
    } else ins.push(c.row);
  }
  if (ins.length) {
    const { error } = await db.from("vball_trainees").insert(ins);
    if (error) return fail("일부 등록에 실패했어요: " + error.message, 500);
    created = ins.length;
  }
  return json({ ok: true, created, updated, skipped, rejected });
}

async function surveyList() {
  const [{ data: s }, { data: t }] = await Promise.all([
    db.from("sv_survey").select("*"),
    db.from("vball_trainees").select("id,name,batch,active").neq("batch", INSTRUCTOR).order("name"),
  ]);
  const by = new Map((s || []).map((r: any) => [r.trainee_id, r]));
  return json({ ok: true, parts: PARTS, positions: POS, rows: (t || []).map((x: any) => ({ ...x, survey: by.get(x.id) || null })) });
}

async function videoSave(b: any) {
  const video_id = str(b.video_id, 20);
  if (!/^[\w-]{6,20}$/.test(video_id) || !str(b.title) || !/^\d{4}-\d{2}-\d{2}$/.test(b.date || "")) return fail("영상 주소, 제목, 날짜를 확인해 주세요.");
  const arr = (x: unknown) => (Array.isArray(x) ? x : []).map((s) => str(s, 30)).filter(Boolean);
  const row = { video_id, title: str(b.title), date: b.date, category: str(b.category, 20) || "수업", batches: arr(b.batches), players: arr(b.players) };
  const { error } = b.id ? await db.from("sv_videos").update(row).eq("id", Number(b.id)) : await db.from("sv_videos").insert(row);
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true });
}

/* ---------------- 계정 삭제 (기록까지 함께) ---------------- */
// 삭제 전에 지워질 기록 수를 알려 준다
async function traineeCheck(id: number) {
  const n = async (t: string, col: string, extra?: (q: any) => any) => {
    let q = db.from(t).select("*", { count: "exact", head: true }).eq(col, id);
    if (extra) q = extra(q);
    const { count } = await q; return count || 0;
  };
  const [records, library, shared, diary, survey, review] = await Promise.all([
    n("vball_records", "trainee_id"), n("vball_video_library", "owner_trainee_id"),
    n("vball_shared_videos", "to_trainee_id", (q) => q.eq("status", "pending")),
    n("sv_diary", "trainee_id"), n("sv_survey", "trainee_id"), n("sv_reviews", "trainee_id"),
  ]);
  return json({ ok: true, counts: { records, library, shared, diary, survey, review } });
}
// NAS 영상 파일은 기존 AI 분석 서버(vball-api)의 삭제 기능으로 지운다
async function nasDelete(filename: string) {
  try {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/vball-api?action=delete_video&filename=${encodeURIComponent(filename)}`, { method: "POST" });
    return r.ok;
  } catch { return false; }
}
async function traineeDelete(id: number) {
  const { data: t } = await db.from("vball_trainees").select("id,name").eq("id", id).maybeSingle();
  if (!t) return fail("이미 삭제된 계정이에요.", 404);
  // 이 사람만 쓰는 영상 파일 고르기 (다른 사람 기록·보관함·받은 영상에 쓰인 파일은 남김)
  const [{ data: recs }, { data: lib }, { data: inbox }] = await Promise.all([
    db.from("vball_records").select("video_filename").eq("trainee_id", id),
    db.from("vball_video_library").select("video_filename").eq("owner_trainee_id", id).eq("status", "saved"),
    db.from("vball_shared_videos").select("video_filename").eq("to_trainee_id", id).eq("status", "pending"),
  ]);
  const files = [...new Set([...(recs || []), ...(lib || []), ...(inbox || [])].map((r: any) => r.video_filename).filter(Boolean))] as string[];
  const mine: string[] = [];
  for (const f of files) {
    const [{ count: c1 }, { count: c2 }, { count: c3 }] = await Promise.all([
      db.from("vball_records").select("id", { count: "exact", head: true }).eq("video_filename", f).neq("trainee_id", id),
      db.from("vball_video_library").select("id", { count: "exact", head: true }).eq("video_filename", f).neq("owner_trainee_id", id),
      db.from("vball_shared_videos").select("id", { count: "exact", head: true }).eq("video_filename", f).neq("to_trainee_id", id),
    ]);
    if (!c1 && !c2 && !c3) mine.push(f);
  }
  // 기록 삭제 → 계정 삭제 (보관함·받은 영상은 계정 삭제 시 함께 지워짐)
  const steps: [string, string][] = [["vball_records", "trainee_id"], ["sv_diary", "trainee_id"], ["sv_survey", "trainee_id"], ["sv_reviews", "trainee_id"], ["sv_notice_reads", "trainee_id"], ["sv_video_logs", "trainee_id"], ["sv_part_votes", "trainee_id"], ["sv_pos_wishes", "trainee_id"], ["sv_aftercare", "trainee_id"], ["sv_pos_pref", "trainee_id"], ["sv_visits", "trainee_id"]];
  for (const [tb, col] of steps) {
    const { error } = await db.from(tb).delete().eq(col, id);
    if (error) return fail(`기록을 지우는 중 문제가 생겼어요 (${tb}): ${error.message}`, 500);
  }
  const { error } = await db.from("vball_trainees").delete().eq("id", id);
  if (error) return fail("계정을 지우지 못했어요: " + error.message, 500);
  // NAS 영상 정리는 시간이 걸려서(파일당 3~6초) 응답을 먼저 보내고 뒤에서 동시에 처리
  const cleanup = Promise.all(mine.map(nasDelete)).then((r) => console.log(`NAS 정리: ${r.filter(Boolean).length}/${mine.length}`));
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(cleanup); else await cleanup;
  return json({ ok: true, files: mine.length });
}

/* ---------------- 공지사항 ---------------- */
const visibleTo = (batch: string | null) => (n: any) => !batch || overlaps(batchesOf(batch), n.batches);
async function noticesList(me: Trainee | null, role: string) {
  const { data } = await db.from("sv_notices").select("*").order("pinned", { ascending: false }).order("created_at", { ascending: false }).limit(200);
  const list = (data || []).filter(visibleTo(role === "trainee" ? me!.batch : null));
  let read = new Set<number>();
  if (me) {
    const { data: r } = await db.from("sv_notice_reads").select("notice_id").eq("trainee_id", me.id);
    read = new Set((r || []).map((x: any) => x.notice_id));
  }
  return json({ ok: true, today: today(), notices: list.map((n: any) => ({ ...n, read: read.has(n.id) })) });
}
async function adminNotices() {
  const [{ data: ns }, { data: rd }, { data: tr }] = await Promise.all([
    db.from("sv_notices").select("*").order("pinned", { ascending: false }).order("created_at", { ascending: false }),
    db.from("sv_notice_reads").select("notice_id,trainee_id"),
    db.from("vball_trainees").select("id,name,batch,active").eq("active", true).neq("batch", INSTRUCTOR),
  ]);
  const out = (ns || []).map((n: any) => {
    const target = (tr || []).filter((t: any) => visibleTo(t.batch)(n));
    const readIds = new Set((rd || []).filter((r: any) => r.notice_id === n.id).map((r: any) => r.trainee_id));
    return { ...n, target: target.length, read: target.filter((t: any) => readIds.has(t.id)).length, unread: target.filter((t: any) => !readIds.has(t.id)).map((t: any) => t.name) };
  });
  return json({ ok: true, notices: out });
}
async function noticeSave(b: any, author: string) {
  const title = str(b.title, 100), kind = b.kind === "program" ? "program" : "notice";
  if (!title) return fail("제목을 입력해 주세요.");
  if (!okDate(b.date)) return fail("날짜 형식이 올바르지 않아요.");
  const arr = (x: unknown) => (Array.isArray(x) ? x : []).map((v) => str(v, 20)).filter(Boolean);
  const row = { kind, title, body: str(b.body, 5000), date: b.date || null, batches: arr(b.batches), pinned: b.pinned === true, author, updated_at: new Date().toISOString() };
  const { error } = b.id ? await db.from("sv_notices").update(row).eq("id", Number(b.id)) : await db.from("sv_notices").insert(row);
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true });
}

/* ---------------- Gemini ---------------- */
const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"];
// AI가 가끔 한자나 다른 나라 글자를 섞거나 같은 글자를 되풀이함 → 알아보고 다시 받거나, 그 문장만 뺌
const oddText = (s: string) => /[\p{L}]/u.test(s) && (/[^\p{Script=Hangul}\p{Script=Latin}\P{L}]/u.test(s) || /(\p{L}{1,6}?)\1{4,}/u.test(s) || /\uFFFD/.test(s));
const anyOdd = (o: any): boolean => typeof o === "string" ? oddText(o) : !!o && typeof o === "object" && Object.values(o).some(anyOdd);
const tidy = (o: any): any => typeof o === "string" ? (oddText(o) ? o.split(/(?<=[.!?])\s+/).filter((t) => !oddText(t)).join(" ") : o)
  : Array.isArray(o) ? o.map(tidy).filter((v) => v !== "") : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, tidy(v)])) : o;
async function gemini(prompt: string) {
  const key = geminiKey();
  if (!key) throw new Error("AI 키가 설정되어 있지 않아요.");
  let last: unknown = null, spare = "";
  for (const model of GEMINI_MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.7, responseMimeType: "application/json" } }),
      });
      const d = await r.json();
      if (!r.ok) { last = new Error(d?.error?.message || r.statusText); continue; }
      const t = d?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (t && !oddText(t)) return t as string;
      if (t) { spare ||= t; last = new Error("이상한 글자"); continue; }
      last = new Error("AI 응답이 비어 있어요.");
    } catch (e) { last = e; }
  }
  if (spare) return spare;
  throw last instanceof Error ? last : new Error("AI 호출 실패");
}

/* ---------------- 배구일기 ---------------- */
const MOTION_KO: Record<string, string> = { toss: "토스", block: "블로킹", spike: "스파이크", under: "언더 리시브", over: "오버 리시브", serve: "서브" };
const score10 = (x: unknown) => { const n = Math.round(Number(x)); return n >= 1 && n <= 10 ? n : null; };
async function myRecords(me: Trainee, ids?: number[]) {
  let q = db.from("vball_records").select("id,created_at,motion_type,score,good_points,improve_points,practice_tips,ai_comment,ai_model,video_filename,p_good:precise->good_points,p_improve:precise->improve_points").eq("trainee_id", me.id);
  q = ids ? q.in("id", ids.length ? ids : [-1]) : q.gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString());
  const { data } = await q.order("created_at", { ascending: false }).limit(60);
  // 영상 하나에 기록 하나: 정밀분석 결과는 같은 영상의 간단분석 기록에 합쳐서 줌 (예전에 따로 만들어진 정밀 기록 포함)
  const rows = (data || []) as any[], precise = (r: any) => String(r.ai_model || "").startsWith("정밀");
  const kept = rows.filter((r) => {
    if (!precise(r) || !r.video_filename) return true;
    const s = rows.find((x) => x.id !== r.id && x.video_filename === r.video_filename && x.motion_type === r.motion_type && !precise(x) && !x.p_good);
    if (!s || ids) return true;
    s.p_good = r.good_points; s.p_improve = r.improve_points; return false;
  });
  return kept.map(({ p_good, p_improve, ai_model: _m, video_filename: _v, ...r }) => ({ ...r, good_points: [...(r.good_points || []), ...(p_good || [])], improve_points: [...(r.improve_points || []), ...(p_improve || [])], motion: MOTION_KO[r.motion_type] || r.motion_type }));
}
async function diarySave(me: Trainee, b: any) {
  const date = String(b.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today()) return fail("날짜를 확인해 주세요.");
  const content = str(b.content, 3000);
  const row: Record<string, unknown> = { trainee_id: me.id, date, content, attack: score10(b.attack), defense: score10(b.defense), setting: score10(b.setting), updated_at: new Date().toISOString() };
  if (!content && row.attack == null && row.defense == null && row.setting == null) return fail("일기 내용이나 점수를 하나 이상 입력해 주세요.");
  if (Array.isArray(b.record_ids)) {
    const own = await myRecords(me, b.record_ids.map(Number).filter(Boolean).slice(0, 10));
    row.record_ids = own.map((r: any) => r.id);
  }
  const { data, error } = await db.from("sv_diary").upsert(row, { onConflict: "trainee_id,date" }).select().single();
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true, entry: data });
}
async function diaryFeedback(me: Trainee, b: any) {
  const { data: e } = await db.from("sv_diary").select("*").eq("trainee_id", me.id).eq("date", String(b.date || "")).maybeSingle();
  if (!e) return fail("먼저 일기를 저장해 주세요.");
  if (!e.content || e.content.length < 5) return fail("AI 피드백을 받으려면 일기를 조금 더 적어 주세요.");
  if (e.ai_at && Date.now() - new Date(e.ai_at).getTime() < 20000) return fail("잠시 후 다시 시도해 주세요.");
  const { data: prev } = await db.from("sv_diary").select("date,attack,defense,setting").eq("trainee_id", me.id).lt("date", e.date).order("date", { ascending: false }).limit(5);
  const recs = await myRecords(me, e.record_ids || []);
  const sc = (x: any) => `공격 ${x.attack ?? "-"} / 수비 ${x.defense ?? "-"} / 세트 ${x.setting ?? "-"}`;
  const prompt =
    `당신은 초등·중등 교사 대상 배구 연수의 따뜻하고 전문적인 배구 코치입니다. 연수생(교사)이 오늘 연습 후 쓴 배구일기를 읽고 격려와 피드백을 해 주세요.\n\n` +
    `[오늘 날짜] ${e.date}\n[오늘 스스로 매긴 점수(10점 만점)] ${sc(e)}\n` +
    `[지난 기록] ${(prev || []).map((p: any) => `${p.date}: ${sc(p)}`).join(" · ") || "없음"}\n` +
    (recs.length ? `[오늘 연결한 AI 동작 분석 기록]\n${recs.map((r: any) => `- ${r.motion}${r.score == null ? "" : ` 별 ${Math.max(1, Math.min(5, Math.round(r.score / 20)))}개(5개 만점)`} / 잘한 점: ${(r.good_points || []).join(", ")} / 개선할 점: ${(r.improve_points || []).join(", ")}`).join("\n")}\n` : "") +
    `[일기]\n${e.content}\n\n` +
    `규칙: 일기에 적힌 내용과 점수 변화를 구체적으로 짚어 주세요. 일기에 없는 사실을 지어내지 마세요. 부드러운 존댓말로, 의학적·과도한 조언은 피하세요. 한글로만 쓰고 한자나 다른 나라 글자를 섞지 마세요.\n` +
    `반드시 아래 JSON 형식으로만 답하세요.\n` +
    `{"cheer": "공감과 격려 2~3문장", "feedback": ["잘 안 된 부분에 대한 원인과 해결 팁 1 (한두 문장)", "팁 2"], "tomorrow": "다음 연습 때 해볼 한 가지 (한 문장)"}`;
  const raw = await gemini(prompt);
  let parsed: any;
  try { parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()); } catch { parsed = { cheer: raw.slice(0, 800), feedback: [], tomorrow: "" }; }
  parsed = tidy(parsed);
  const fb = JSON.stringify({ cheer: str(parsed.cheer, 800), feedback: (Array.isArray(parsed.feedback) ? parsed.feedback : []).slice(0, 4).map((x: unknown) => str(x, 400)), tomorrow: str(parsed.tomorrow, 300) });
  const { data } = await db.from("sv_diary").update({ ai_feedback: fb, ai_at: new Date().toISOString() }).eq("id", e.id).select().single();
  return json({ ok: true, entry: data });
}
async function adminDiary() {
  const [{ data: d }, { data: t }] = await Promise.all([
    db.from("sv_diary").select("*").order("date", { ascending: false }).limit(3000),
    db.from("vball_trainees").select("id,name,batch").neq("batch", INSTRUCTOR),
  ]);
  const by = new Map((t || []).map((x: any) => [x.id, x]));
  return json({ ok: true, entries: (d || []).filter((e: any) => by.has(e.trainee_id)).map((e: any) => ({ ...e, name: by.get(e.trainee_id).name, batch: by.get(e.trainee_id).batch })) });
}

/* ---------------- 연수 후기 ---------------- */
async function reviewGet(me: Trainee, b: any) {
  const info = await batchInfo(me);
  const batch = info.list.some((g) => g.batch === b.batch) ? String(b.batch) : info.current;
  const { data } = await db.from("sv_reviews").select("*").eq("trainee_id", me.id);
  return json({ ok: true, batch, current: info.current, batches: info.list, review: (data || []).find((r: any) => r.batch === batch) || null, written: (data || []).map((r: any) => r.batch) });
}
async function reviewSave(me: Trainee, b: any) {
  const info = await batchInfo(me);
  const batch = info.list.some((g) => g.batch === b.batch) ? String(b.batch) : info.current;
  const content = str(b.content, 3000);
  const rating = Math.round(Number(b.rating));
  if (!(rating >= 1 && rating <= 5)) return fail("별점을 골라 주세요.");
  if (content.length < 10) return fail("후기를 조금 더 적어 주세요. (10자 이상)");
  const name_mode = ["name", "initial", "anon"].includes(b.name_mode) ? b.name_mode : "initial";
  const row = { trainee_id: me.id, batch, rating, content, best: str(b.best, 200) || null, name_mode, consent: b.consent === true, updated_at: new Date().toISOString() };
  const { error } = await db.from("sv_reviews").upsert(row, { onConflict: "trainee_id,batch" });
  return error ? fail("저장하지 못했어요.", 500) : json({ ok: true, review: row });
}
async function adminReviews() {
  const [{ data: r }, { data: t }] = await Promise.all([
    db.from("sv_reviews").select("*").order("updated_at", { ascending: false }),
    db.from("vball_trainees").select("id,name,batch"),
  ]);
  const by = new Map((t || []).map((x: any) => [x.id, x]));
  // batch = 후기를 쓴 기수, tbatch = 그 사람이 등록된 기수
  return json({ ok: true, reviews: (r || []).map((x: any) => ({ ...x, name: by.get(x.trainee_id)?.name || "(삭제된 계정)", tbatch: by.get(x.trainee_id)?.batch || "" })) });
}

/* ---------------- 연수일: 선택 파트 투표 · 희망 포지션 · 배정 ---------------- */
const dayOpen = (d: any) => !d.locked && d.date >= today();
const nameMap = async (ids: number[]) => {
  const u = [...new Set(ids.filter(Boolean))];
  if (!u.length) return {} as Record<number, string>;
  const { data } = await db.from("vball_trainees").select("id,name").in("id", u);
  return Object.fromEntries((data || []).map((r: any) => [r.id, r.name])) as Record<number, string>;
};
const lineupIds = (data: any) => [...new Set([...(data?.participants || []), ...((data?.teams || []).flat())].map(Number))];
// 연수생: 내 기수의 연수일, 모두의 투표, 내 희망 포지션, 배포된 배정, 같은 기수 명단(미투표 표시용)
async function dailyGet(me: Trainee | null, role: string) {
  let q = db.from("sv_days").select("*").order("date");
  if (role === "trainee") q = q.in("batch", batchesOf(me!.batch));
  const [{ data: days }, { data: pref }, { data: ros }] = await Promise.all([
    q,
    me ? db.from("sv_pos_pref").select("positions,updated_at").eq("trainee_id", me.id).maybeSingle() : Promise.resolve({ data: null } as any),
    db.from("vball_trainees").select("id,name,batch").eq("active", true).neq("batch", INSTRUCTOR),
  ]);
  const mine = role === "trainee" ? batchesOf(me!.batch) : null;
  const roster = (ros || []).filter((t: any) => !mine || overlaps(mine, batchesOf(t.batch))).map((t: any) => ({ id: t.id, name: t.name, batch: t.batch }));
  const ids = (days || []).map((d: any) => d.id);
  if (!ids.length) return json({ ok: true, today: today(), days: [], votes: [], wishes: [], lineups: [], names: {}, pref: pref || null, roster });
  const [{ data: votes }, { data: wishes }, { data: lines }] = await Promise.all([
    db.from("sv_part_votes").select("day_id,trainee_id,part").in("day_id", ids),
    me ? db.from("sv_pos_wishes").select("day_id,positions").in("day_id", ids).eq("trainee_id", me.id) : Promise.resolve({ data: [] } as any),
    db.from("sv_lineups").select("day_id,data,published_at").in("day_id", ids).eq("published", true),
  ]);
  const names = await nameMap([...(votes || []).map((v: any) => v.trainee_id), ...(lines || []).flatMap((l: any) => lineupIds(l.data))]);
  return json({ ok: true, today: today(), days: (days || []).map((d: any) => ({ ...d, open: dayOpen(d) })), votes: votes || [], wishes: wishes || [], lineups: lines || [], names, pref: pref || null, roster });
}
// 희망 포지션 (순위 순, 개수 제한 없음) — 팀 편성 때 이 값을 씀
async function posSave(me: Trainee, b: any) {
  const positions = [...new Set((Array.isArray(b.positions) ? b.positions : []).map(String).filter((p: string) => POS.includes(p)))];
  const row = { trainee_id: me.id, positions, updated_at: new Date().toISOString() };
  const { error } = await db.from("sv_pos_pref").upsert(row);
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true, pref: row });
}
async function dailySave(me: Trainee, b: any) {
  const votes = Array.isArray(b.votes) ? b.votes.slice(0, 30) : [], wishes = Array.isArray(b.wishes) ? b.wishes.slice(0, 30) : [];
  const ids = [...new Set([...votes, ...wishes].map((x: any) => Number(x.day_id)).filter(Boolean))];
  if (!ids.length) return fail("저장할 내용이 없어요.");
  const { data: days } = await db.from("sv_days").select("*").in("id", ids);
  const mine = batchesOf(me.batch);
  const ok = new Map((days || []).filter((d: any) => mine.includes(d.batch) || me.batch === INSTRUCTOR).map((d: any) => [d.id, d]));
  const now = new Date().toISOString(), skipped: string[] = [];
  for (const v of votes) {
    const d: any = ok.get(Number(v.day_id));
    if (!d || !d.part_vote) continue;
    if (!dayOpen(d)) { skipped.push(d.date); continue; }
    if (v.part === null || v.part === "") await db.from("sv_part_votes").delete().eq("day_id", d.id).eq("trainee_id", me.id);
    else if (DPARTS.includes(v.part)) await db.from("sv_part_votes").upsert({ day_id: d.id, trainee_id: me.id, part: v.part, updated_at: now });
  }
  for (const w of wishes) {
    const d: any = ok.get(Number(w.day_id));
    if (!d || !d.system) continue;
    if (!dayOpen(d)) { skipped.push(d.date); continue; }
    const positions = [...new Set((Array.isArray(w.positions) ? w.positions : []).map(String).filter((p: string) => POS.includes(p)))].slice(0, 3);
    await db.from("sv_pos_wishes").upsert({ day_id: d.id, trainee_id: me.id, positions, updated_at: now });
  }
  return json({ ok: true, skipped: [...new Set(skipped)] });
}
// 관리자: 기수의 연수일 전체 + 투표·희망·배정
async function adminDays(batch: string) {
  const { data: days } = await db.from("sv_days").select("*").eq("batch", batch).order("date");
  const ids = (days || []).map((d: any) => d.id);
  const [{ data: votes }, { data: wishes }, { data: lines }] = ids.length ? await Promise.all([
    db.from("sv_part_votes").select("day_id,trainee_id,part,updated_at").in("day_id", ids),
    db.from("sv_pos_wishes").select("day_id,trainee_id,positions,updated_at").in("day_id", ids),
    db.from("sv_lineups").select("*").in("day_id", ids),
  ]) : [{ data: [] }, { data: [] }, { data: [] }] as any;
  const { data: prefs } = await db.from("sv_pos_pref").select("trainee_id,positions,updated_at");
  return json({ ok: true, today: today(), days: (days || []).map((d: any) => ({ ...d, open: dayOpen(d) })), votes: votes || [], wishes: wishes || [], lineups: lines || [], prefs: prefs || [] });
}
async function adminDaySave(b: any) {
  const batch = str(b.batch, 20);
  if (!batch || batch === INSTRUCTOR) return fail("기수를 골라 주세요.");
  const rows = (Array.isArray(b.days) ? b.days : [b]).slice(0, 20).map((x: any) => ({
    ...(x.id ? { id: Number(x.id) } : {}), batch, date: String(x.date || ""), title: str(x.title, 40),
    part_vote: x.part_vote !== false, system: x.system === true, locked: x.locked === true,
  }));
  if (rows.some((r: any) => !/^\d{4}-\d{2}-\d{2}$/.test(r.date))) return fail("날짜를 확인해 주세요.");
  for (const r of rows) {
    const { id, ...rest } = r as any;
    const { error } = id ? await db.from("sv_days").update(rest).eq("id", id) : await db.from("sv_days").upsert(rest, { onConflict: "batch,date" });
    if (error) return fail("저장하지 못했어요: " + (error.message.includes("duplicate") ? "같은 날짜가 이미 있어요." : error.message), 500);
  }
  return json({ ok: true });
}
async function adminLineupSave(b: any, who: string) {
  const day_id = Number(b.day_id);
  const { data: d } = await db.from("sv_days").select("id").eq("id", day_id).maybeSingle();
  if (!d) return fail("연수일을 찾을 수 없어요.", 404);
  const data = b.data && typeof b.data === "object" ? b.data : {};
  if (JSON.stringify(data).length > 60000) return fail("배정 데이터가 너무 커요.");
  const row: Record<string, unknown> = { day_id, data, updated_by: who, updated_at: new Date().toISOString() };
  if ("published" in b) { row.published = b.published === true; row.published_at = b.published === true ? new Date().toISOString() : null; }
  const { error } = await db.from("sv_lineups").upsert(row);
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true });
}

/* ---------------- 에프터서비스 ---------------- */
async function aftercareSave(me: Trainee, b: any) {
  if (typeof b.join_yes !== "boolean") return fail("참여 여부를 골라 주세요.");
  const parts = [...new Set((Array.isArray(b.parts) ? b.parts : []).map(String).filter((p: string) => DPARTS.includes(p)))];
  if (b.join_yes && !parts.length) return fail("연습하고 싶은 파트를 하나 이상 골라 주세요.");
  const row = { trainee_id: me.id, join_yes: b.join_yes, parts: b.join_yes ? parts : [], memo: str(b.memo, 1000) || null, updated_at: new Date().toISOString() };
  const { error } = await db.from("sv_aftercare").upsert(row);
  return error ? fail("저장하지 못했어요.", 500) : json({ ok: true, aftercare: row });
}
async function adminAftercare() {
  const [{ data: a }, { data: t }] = await Promise.all([
    db.from("sv_aftercare").select("*"),
    db.from("vball_trainees").select("id,name,batch,active").neq("batch", INSTRUCTOR).order("name"),
  ]);
  const by = new Map((a || []).map((r: any) => [r.trainee_id, r]));
  return json({ ok: true, parts: DPARTS, rows: (t || []).map((x: any) => ({ ...x, aftercare: by.get(x.id) || null })) });
}

/* ---------------- 슬기 지수 ----------------
 * 저장된 기록을 보고 매번 다시 계산 (이미 한 활동도 자동 반영, 같은 일 반복으로 부풀릴 수 없음)
 * 앱 접속 연수일마다 +1 / 사전 설문 +5 / 희망 포지션 저장 +5
 * 선택 파트 투표 하루 +5 / 배구일기 꽉 찬 공 +5·반쪽 +2
 * 연수 영상: 그 연수일 날짜의 영상을 하나라도 보면 하루 +2 (나중에 봐도 인정) / AI 분석 연수 기간 하루 1번 +2 / 공지·프로그램 글마다 +1 / 연수 후기 +5 / 에프터서비스 응답 +2
 */
const SCORE_ITEMS: [string, string, string][] = [
  ["visit", "앱 접속", "연수일마다 +1"],
  ["survey", "연수 사전 설문", "참여하면 +5"],
  ["pref", "희망 포지션 저장", "저장하면 +5"],
  ["vote", "선택 파트 투표", "하루 +5"],
  ["diary", "배구일기", "점수+일기 +5, 하나만 +2"],
  ["video", "연수 영상 시청", "그날 영상을 보면 하루 +2"],
  ["ai", "AI 동작 분석", "연수일마다 1번 +2"],
  ["notice", "공지·프로그램 확인", "글마다 +1"],
  ["review", "연수 후기", "작성하면 +5"],
  ["aftercare", "에프터서비스 응답", "응답하면 +2"],
];
async function logVisit(t: Trainee | null) {
  if (!t || t.batch === INSTRUCTOR) return;
  await db.from("sv_visits").upsert({ trainee_id: t.id, date: today() }, { onConflict: "trainee_id,date", ignoreDuplicates: true });
}
// 1000행 제한을 넘는 표도 끝까지 읽기
async function allRows(table: string, cols: string, ids: number[], col = "trainee_id") {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).in(col, ids).range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const kstDate = (iso: string) => new Date(new Date(iso).getTime() + 9 * 36e5).toISOString().slice(0, 10);
// 기수별로 따로 계산: 1기·2기를 모두 듣는 사람도 기수마다 별도 점수
// 연수일에 묶인 항목(접속·투표·일기·AI·영상)은 그 기수 날짜만
// (연수 후기는 기수별로 따로 쓰므로 그 기수 후기가 있으면 인정).
// 사전 설문·희망 포지션·공지 확인·에프터서비스 응답은 한 번 하면 두 기수 모두 인정.
async function computeScores(ts: { id: number; batch: string }[]) {
  const ids = ts.map((t) => t.id);
  const out = new Map<number, Map<string, any>>();
  if (!ids.length) return out;
  const [{ data: days }, { data: vids }, visits, sv, pf, votes, diary, vlogs, recs, reads, rv, ac] = await Promise.all([
    db.from("sv_days").select("id,batch,date,part_vote"),
    db.from("sv_videos").select("video_id,date,batches"),
    allRows("sv_visits", "trainee_id,date", ids), allRows("sv_survey", "trainee_id", ids), allRows("sv_pos_pref", "trainee_id", ids),
    allRows("sv_part_votes", "trainee_id,day_id", ids), allRows("sv_diary", "trainee_id,date,content,attack,defense,setting", ids),
    allRows("sv_video_logs", "trainee_id,video_id,at", ids), allRows("vball_records", "trainee_id,created_at", ids),
    allRows("sv_notice_reads", "trainee_id,notice_id,at", ids), allRows("sv_reviews", "trainee_id,batch", ids), allRows("sv_aftercare", "trainee_id,updated_at", ids),
  ]);
  const by = (rows: any[], id: number) => rows.filter((r) => r.trainee_id === id);
  const datesOf = (b: string) => [...new Set((days || []).filter((d: any) => d.batch === b).map((d: any) => d.date as string))].sort();
  for (const t of ts) {
    const res = new Map<string, any>();
    // 연수일이 있는 기수만, 시작 날짜 순으로
    const groups = batchesOf(t.batch).map((b) => ({ b, dates: datesOf(b) })).filter((g) => g.dates.length).sort((x, y) => x.dates[0] < y.dates[0] ? -1 : 1);
    if (!groups.length) groups.push({ b: batchesOf(t.batch)[0], dates: [] });
    groups.forEach((g) => {
      const myDays = (days || []).filter((d: any) => d.batch === g.b), dates = g.dates;
      const first = dates[0], last = dates[dates.length - 1];
      const pts: Record<string, number> = {}, cnt: Record<string, number> = {}, max: Record<string, number | null> = {};
      const vset = new Set(by(visits, t.id).map((v) => v.date));
      cnt.visit = pts.visit = dates.filter((d) => vset.has(d)).length; max.visit = dates.length;
      pts.survey = by(sv, t.id).length ? 5 : 0; max.survey = 5;
      pts.pref = by(pf, t.id).length ? 5 : 0; max.pref = 5;
      const voteDays = new Set(myDays.filter((d: any) => d.part_vote).map((d: any) => d.id));
      cnt.vote = by(votes, t.id).filter((v) => voteDays.has(v.day_id)).length; pts.vote = cnt.vote * 5; max.vote = voteDays.size * 5;
      const dmap = new Map(by(diary, t.id).map((e) => [e.date, e]));
      let dp = 0, dn = 0;
      for (const d of dates) {
        const e: any = dmap.get(d);
        const f = !e ? 0 : ((e.attack != null && e.defense != null && e.setting != null) ? .5 : 0) + ((e.content || "").trim().length >= 10 ? .5 : 0);
        if (f) { dn++; dp += f === 1 ? 5 : 2; }
      }
      pts.diary = dp; cnt.diary = dn; max.diary = dates.length * 5;
      // 영상: 이 기수 연수일 날짜로 올라온 영상을 하나라도 보면 그날 +2 (몇 개를 보든, 언제 보든 같음)
      const dset = new Set(dates);
      const vday = new Map<string, Set<string>>(); // video_id -> 그 영상의 날짜들 (이 기수 대상만)
      for (const v of (vids || []) as any[]) {
        if (!dset.has(v.date) || (v.batches?.length && !v.batches.includes(g.b))) continue;
        if (!vday.has(v.video_id)) vday.set(v.video_id, new Set());
        vday.get(v.video_id)!.add(v.date);
      }
      const vDays = new Set<string>();
      by(vlogs, t.id).forEach((l) => vday.get(l.video_id)?.forEach((d) => vDays.add(d)));
      cnt.video = vDays.size; pts.video = vDays.size * 2; max.video = dates.length * 2;
      const aiDays = new Set(by(recs, t.id).map((r) => kstDate(r.created_at)).filter((d) => first && d >= first && d <= last));
      cnt.ai = aiDays.size; pts.ai = aiDays.size * 2; max.ai = dates.length * 2;
      cnt.notice = pts.notice = new Set(by(reads, t.id).map((r) => r.notice_id)).size; max.notice = null;
      pts.review = by(rv, t.id).some((r) => r.batch === g.b) ? 5 : 0; max.review = 5;
      pts.aftercare = by(ac, t.id).length ? 2 : 0; max.aftercare = 2;
      const items = SCORE_ITEMS.map(([k, label, rule]) => ({ k, label, rule, pts: pts[k] || 0, n: cnt[k] ?? null, max: max[k] ?? null }));
      res.set(g.b, { batch: g.b, total: items.reduce((a, b) => a + b.pts, 0), items, dates });
    });
    out.set(t.id, res);
  }
  return out;
}
async function scoreGet(me: Trainee, withStats = false) {
  const m = (await computeScores([{ id: me.id, batch: me.batch }])).get(me.id)!;
  const list = [...m.values()], t = today();
  // 지금 진행 중이거나 다가오는 기수 (모두 끝났으면 마지막 기수)
  const cur = list.find((g) => g.dates.length && g.dates[g.dates.length - 1] >= t) || list[list.length - 1];
  // 우리 기수 평균·최고 (이름·순위 없이 숫자만). 슬기 지수 화면을 열 때만 계산
  let stats: Record<string, { avg: number; max: number; n: number }> | undefined;
  if (withStats) {
    stats = {};
    const { data: tr } = await db.from("vball_trainees").select("id,batch").eq("active", true).neq("batch", INSTRUCTOR);
    const mine = batchesOf(me.batch);
    const ts = (tr || []).filter((x: any) => batchesOf(x.batch).some((b) => mine.includes(b)));
    const all = await computeScores(ts);
    for (const b of mine) {
      const totals = ts.filter((x: any) => batchesOf(x.batch).includes(b)).map((x: any) => all.get(x.id)?.get(b)?.total ?? 0);
      if (totals.length) stats[b] = { avg: Math.round(totals.reduce((a, c) => a + c, 0) / totals.length * 10) / 10, max: Math.max(...totals), n: totals.length };
    }
  }
  return json({ ok: true, today: t, current: cur?.batch, batches: list, score: cur, stats });
}
async function adminScores(batch: string) {
  const [{ data: tr }, { data: meta }] = await Promise.all([
    db.from("vball_trainees").select("id,name,batch,active").eq("active", true).neq("batch", INSTRUCTOR),
    db.from("sv_score_meta").select("*").eq("batch", batch).maybeSingle(),
  ]);
  const ts = (tr || []).filter((t: any) => batchesOf(t.batch).includes(batch));
  const m = await computeScores(ts);
  const rows = ts.map((t: any) => ({ ...(m.get(t.id)?.get(batch) || { total: 0, items: [] }), id: t.id, name: t.name, batch: t.batch }))
    .sort((a: any, b: any) => b.total - a.total || a.name.localeCompare(b.name, "ko"));
  return json({ ok: true, items: SCORE_ITEMS.map(([k, label, rule]) => ({ k, label, rule })), rows, meta: meta || null });
}
async function adminScoreSnapshot(batch: string, who: string) {
  if (!batch || batch === INSTRUCTOR) return fail("기수를 골라 주세요.");
  const r = await (await adminScores(batch)).json();
  const snapshot = r.rows.map((x: any) => ({ id: x.id, name: x.name, total: x.total, items: Object.fromEntries(x.items.map((i: any) => [i.k, i.pts])) }));
  const row = { batch, snapshot, snap_at: new Date().toISOString(), snap_by: who };
  const { error } = await db.from("sv_score_meta").upsert(row);
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true, meta: row });
}

/* ---------------- 라우터 ---------------- */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("POST 요청만 받아요.", 405);
  try {
    const b = await req.json().catch(() => ({}));
    const a = String(b.action || "");
    if (a === "login") return await login(b);
    if (a === "admin_login") return await adminLogin(b);

    const s = await auth(req);
    if (!s) return fail("로그인이 필요해요.", 401);
    const feats = await featureMap(s.trainee, s.role);
    const need = (k: keyof typeof feats) => feats[k] || s.role !== "trainee" ? null : fail("지금은 열려 있지 않은 기능이에요.", 403);

    if (a === "me") await logVisit(s.trainee);
    // 로그인 유지: 앱을 열 때마다(me) 연수생·강사 토큰을 60일짜리로 새로 발급 (계정 중지·삭제는 매 요청 DB 확인으로 바로 반영)
    if (a === "me") return json({ ok: true, ...(s.trainee ? { token: await issue({ r: s.tok.r, id: s.trainee.id, n: s.trainee.name }, USER_HOURS) } : {}), user: s.trainee ? pub(s.trainee) : { id: null, name: "관리자", batch: "", role: "admin" }, features: feats, notice: await notice(), ...(await flags(s.trainee)) });
    if (a === "survey_get") { if (!s.trainee) return fail("연수생 계정으로 이용해 주세요."); return need("survey") || await surveyGet(s.trainee); }
    if (a === "survey_save") { if (!s.trainee) return fail("연수생 계정으로 이용해 주세요."); return need("survey") || await surveySave(s.trainee, b); }
    if (a === "videos") return need("videos") || await videosList(s.role === "trainee" ? s.trainee!.batch : null);
    if (a === "notices") return await noticesList(s.trainee, s.role);
    if (a === "notice_read") {
      if (s.trainee) await db.from("sv_notice_reads").upsert({ notice_id: Number(b.id), trainee_id: s.trainee.id }, { ignoreDuplicates: true });
      return json({ ok: true });
    }
    if (s.trainee && a.startsWith("diary_")) {
      const blocked = need("diary"); if (blocked) return blocked;
      if (a === "diary_list") {
        const { data } = await db.from("sv_diary").select("*").eq("trainee_id", s.trainee.id).order("date", { ascending: true }).limit(400);
        return json({ ok: true, today: today(), entries: data || [] });
      }
      if (a === "diary_records") return json({ ok: true, records: await myRecords(s.trainee, Array.isArray(b.ids) ? b.ids.map(Number) : undefined) });
      if (a === "diary_save") return await diarySave(s.trainee, b);
      if (a === "diary_feedback") return await diaryFeedback(s.trainee, b);
      if (a === "diary_delete") { await db.from("sv_diary").delete().eq("trainee_id", s.trainee.id).eq("date", String(b.date || "")); return json({ ok: true }); }
    }
    if (a === "daily_get") return need("daily") || await dailyGet(s.trainee, s.role);
    if (a === "pos_save") { if (!s.trainee) return fail("연수생 계정으로 이용해 주세요."); return need("daily") || await posSave(s.trainee, b); }
    if (a === "daily_save") { if (!s.trainee) return fail("연수생 계정으로 이용해 주세요."); return need("daily") || await dailySave(s.trainee, b); }
    if (s.trainee && a === "aftercare_get") {
      const blocked = need("aftercare"); if (blocked) return blocked;
      const { data } = await db.from("sv_aftercare").select("*").eq("trainee_id", s.trainee.id).maybeSingle();
      return json({ ok: true, aftercare: data || null, parts: DPARTS });
    }
    if (s.trainee && a === "aftercare_save") return need("aftercare") || await aftercareSave(s.trainee, b);
    if (a === "score_get") { if (!s.trainee || s.role !== "trainee") return json({ ok: true, score: null }); return need("score") || await scoreGet(s.trainee, b.stats === true); }
    if (s.trainee && a === "review_get") return need("review") || await reviewGet(s.trainee, b);
    if (s.trainee && a === "review_save") return need("review") || await reviewSave(s.trainee, b);
    if (a === "video_log") {
      await db.from("sv_video_logs").insert({ trainee_id: s.trainee?.id ?? null, name: s.tok.n, video_id: str(b.video_id, 20) });
      return json({ ok: true });
    }

    if (a.startsWith("admin_")) {
      if (s.role === "trainee") return fail("강사만 사용할 수 있어요.", 403);
      if (a === "admin_data") return await adminData();
      if (a === "admin_feature") return await featureSave(b);
      if (a === "admin_ai_master") return await aiMasterSave(b);
      if (a === "admin_trainee") return await traineeSave(b);
      if (a === "admin_trainee_bulk") return await traineeBulk(b);
      if (a === "admin_trainee_check") return await traineeCheck(Number(b.id));
      if (a === "admin_trainee_delete") {
        if (s.trainee && Number(b.id) === s.trainee.id) return fail("본인 계정은 삭제할 수 없어요.");
        return await traineeDelete(Number(b.id));
      }
      if (a === "admin_survey") return await surveyList();
      if (a === "admin_videos") {
        const { data } = await db.from("sv_videos").select("*").order("date", { ascending: false });
        return json({ ok: true, videos: data || [] });
      }
      if (a === "admin_video") return await videoSave(b);
      if (a === "admin_video_delete") { await db.from("sv_videos").delete().eq("id", Number(b.id)); return json({ ok: true }); }
      if (a === "admin_logs") {
        const { data } = await db.from("sv_video_logs").select("*").order("at", { ascending: false }).limit(500);
        return json({ ok: true, logs: data || [] });
      }
      if (a === "admin_days") return await adminDays(str(b.batch, 20));
      if (a === "admin_day_save") return await adminDaySave(b);
      if (a === "admin_day_delete") { await db.from("sv_days").delete().eq("id", Number(b.id)); return json({ ok: true }); }
      if (a === "admin_lineup_save") return await adminLineupSave(b, s.tok.n);
      if (a === "admin_aftercare") return await adminAftercare();
      if (a === "admin_scores") return await adminScores(str(b.batch, 20));
      if (a === "admin_score_snapshot") return await adminScoreSnapshot(str(b.batch, 20), s.tok.n);
      if (a === "admin_notices") return await adminNotices();
      if (a === "admin_notice_save") return await noticeSave(b, s.tok.n);
      if (a === "admin_notice_delete") { await db.from("sv_notices").delete().eq("id", Number(b.id)); return json({ ok: true }); }
      if (a === "admin_diary") return await adminDiary();
      if (a === "admin_reviews") return await adminReviews();
      if (a === "admin_review_pick") { let q = db.from("sv_reviews").update({ picked: b.picked === true }).eq("trainee_id", Number(b.trainee_id)); if (b.batch) q = q.eq("batch", str(b.batch, 20)); await q; return json({ ok: true }); }
      if (a === "admin_notice") {
        await db.from("sv_config").upsert({ key: "notice", value: str(b.text, 300) });
        return json({ ok: true });
      }
    }
    return fail("알 수 없는 요청이에요.", 404);
  } catch (e) {
    console.error(e);
    return fail("서버 오류: " + String((e as Error)?.message || e).slice(0, 200), 500);
  }
});
