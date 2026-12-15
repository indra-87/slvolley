// 슬기로운 배구생활 · 훈련 프로그램 저장 API (sv-drill)
// sv-api 와 같은 로그인 토큰(강사 계정 또는 관리자 비밀번호)으로 훈련 프로그램을 저장·삭제합니다.
// 읽기는 공개 DB 함수 drill_list / drill_get 을 씁니다.
// 요청: POST { action: "save" | "delete", ... }  /  Authorization: Bearer <sv 토큰>
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const fail = (message: string, s = 400) => json({ ok: false, message }, s);

const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE_KEY, { auth: { persistSession: false } });
const SECRET = Deno.env.get("SV_TOKEN_SECRET") || SERVICE_KEY; // sv-api 와 같아야 함
const INSTRUCTOR = "강사";
const str = (x: unknown, n = 200) => String(x ?? "").trim().slice(0, n);

/* 토큰 확인 (sv-api 의 readToken 과 같은 방식) */
const enc = new TextEncoder();
let keyP: Promise<CryptoKey> | null = null;
const hkey = () => keyP ??= crypto.subtle.importKey("raw", enc.encode("sv:" + SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));
async function sign(p: string) { return b64u(await crypto.subtle.sign("HMAC", await hkey(), enc.encode(p))); }
type Tok = { r: "t" | "i" | "a"; id: number | null; n: string; e: number };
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
// 강사(또는 관리자 비밀번호 로그인)만 통과. 계정 중지는 바로 반영
async function instructor(req: Request): Promise<{ name: string } | null> {
  const t = await readToken(req);
  if (!t) return null;
  if (t.r === "a") return { name: "" };
  const { data } = await db.from("vball_trainees").select("name,batch,active").eq("id", t.id).maybeSingle();
  if (!data || !data.active || data.batch !== INSTRUCTOR) return null;
  return { name: data.name };
}

async function save(b: any, author: string) {
  const title = str(b.title, 100);
  if (!title) return fail("훈련 제목을 입력해 주세요.");
  const data = b.data;
  if (!data || typeof data !== "object" || !Array.isArray(data.steps) || !Array.isArray(data.objects)) return fail("훈련 내용이 올바르지 않아요.");
  if (JSON.stringify(data).length > 600000) return fail("훈련 내용이 너무 커요.");
  const row = {
    title, author: str(b.author, 50) || author, category: str(b.category, 30) || "기타",
    description: str(b.description, 2000), data, updated_at: new Date().toISOString(),
  };
  if (b.id) {
    const { data: up, error } = await db.from("vball_drills").update(row).eq("id", Number(b.id)).select("id");
    if (error) return fail("저장하지 못했어요: " + error.message, 500);
    if (!up || !up.length) return fail("이 훈련을 찾을 수 없어요. 삭제되었을 수 있어요.", 404);
    return json({ ok: true, id: Number(b.id) });
  }
  const { data: ins, error } = await db.from("vball_drills").insert(row).select("id").single();
  return error ? fail("저장하지 못했어요: " + error.message, 500) : json({ ok: true, id: ins.id });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("POST 요청만 받아요.", 405);
  try {
    const b = await req.json().catch(() => ({}));
    const who = await instructor(req);
    if (!who) return fail("강사 로그인이 필요해요.", 401);
    if (b.action === "save") return await save(b, who.name);
    if (b.action === "delete") {
      const { error } = await db.from("vball_drills").delete().eq("id", Number(b.id));
      return error ? fail("삭제하지 못했어요: " + error.message, 500) : json({ ok: true });
    }
    return fail("알 수 없는 요청이에요.");
  } catch (e) {
    return fail("서버 오류: " + (e instanceof Error ? e.message : String(e)), 500);
  }
});
