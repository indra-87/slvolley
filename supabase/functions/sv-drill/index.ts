// 슬기로운 배구생활 · 훈련 프로그램 저장 API (sv-drill)
// sv-api 와 같은 로그인 토큰(강사 계정 또는 관리자 비밀번호)으로 훈련 프로그램을 저장·삭제합니다.
// 읽기는 공개 DB 함수 drill_list / drill_get 을 씁니다.
// 요청: POST { action: "save" | "delete" | "generate", ... }  /  Authorization: Bearer <sv 토큰>
// generate: 강사가 글로 쓴 훈련 방법 → 단계별 움직임 초안 (Gemini, GEMINI_API_KEY 는 sv-api 와 같은 비밀값)
//   mode "new" 처음부터 / "append" context.at 단계 뒤에 이어지는 단계만 / "edit" context.at 단계 하나만 고침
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

/* 글로 쓴 훈련 설명 → 단계별 움직임 초안 (Gemini). 결과는 편집기에서 검증·보정한 뒤 강사가 고침 */
const ACTS = "이동, 달리기, 대기, 맨 뒤로, 공 줍기, 리시브 준비, 언더 리시브, 오버 리시브, 언더 패스, 오버 패스, 토스, 공 던져주기, 스파이크, 페인트, 서브, 점프 서브, 수비 준비, 디그, 다이빙 디그, 커버, 블로킹, 2인 블로킹, 블로킹 준비";
const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"];
async function gemini(prompt: string) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("AI 키가 설정되어 있지 않아요.");
  let last: unknown = null;
  for (const model of GEMINI_MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, responseMimeType: "application/json" } }),
      });
      const d = await r.json();
      if (!r.ok) { last = new Error(d?.error?.message || r.statusText); continue; }
      const t = d?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (t) return t as string;
      last = new Error("AI 응답이 비어 있어요.");
    } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error("AI 호출 실패");
}
const RULES_XY = `[좌표] 단위 m. 배구 코트는 x 0~18, y 0~9. 네트는 x=9 세로선. 공격선은 x=6, x=12.
- 연수생은 보통 오른쪽 코트(x 9~18). 강사가 공을 넘겨주면 강사는 왼쪽 네트 앞(x 7~8.5)에, 같은 편에서 주면 x 10~13.
- 블로킹은 네트 바로 앞(x 9.4~9.8), 스파이크·공격은 공격선 안쪽, 서브는 엔드라인 밖(x 18.5).
- 쓸 수 있는 범위: x -1~19, y -1.5~10.5. 사람끼리는 1m 이상 떨어지게.`;
const RULES_STEP = `- 한 단계 = 한 가지 핵심 움직임(공이 한 번 오가거나 사람이 한 번 이동).
- 사람 위치는 [x, y]. 공 위치는 [x, y] 또는 공을 가진 사람의 id 문자열(그 사람 손에 있음).
- 공이 이동하는 단계에는 보내는 사람과 받는 사람의 act를 함께 적고, arc에 공 궤적("high" 높게, "mid" 보통, "line" 강하게 직선)을 적어.
- act 동작은 반드시 다음 중에서만: ${ACTS}
- caption: 연수생에게 보일 짧은 한국어 문장 한 개 (예: "강사가 1번에게 공을 던져줍니다.").
- 받은 사람이 줄 맨 뒤로 갈 때는 그 단계 bend에 {"id": 1.3}을 넣어 줄 옆으로 돌아가게 하고 act는 "맨 뒤로".`;
const MODE_HEAD: Record<string, string> = {
  append: `너는 배구 연수 강사가 만들고 있는 훈련 애니메이션(코트를 위에서 내려다본 단계별 움직임)에 단계를 덧붙이는 도우미야.
지금까지 만든 훈련이 아래 [지금 훈련]에 있어. state는 ${"${AT}"}단계가 끝났을 때 각 대상의 위치야(공은 [x,y] 또는 들고 있는 사람 id).
강사의 요청대로, 그 상태에서 바로 이어지는 새 단계만 만들어. 이미 있는 단계는 다시 쓰지 마.`,
  edit: `너는 배구 연수 강사가 만들고 있는 훈련 애니메이션(코트를 위에서 내려다본 단계별 움직임)의 한 단계를 고치는 도우미야.
지금까지 만든 훈련이 아래 [지금 훈련]에 있어. 고칠 단계는 ${"${AT}"}단계이고, state는 그 바로 앞 단계가 끝났을 때 각 대상의 위치야(공은 [x,y] 또는 들고 있는 사람 id). current는 지금 ${"${AT}"}단계의 설명과 동작이야.
강사의 요청대로 고친 ${"${AT}"}단계 하나만 만들어. 다른 단계는 만들지 마.`,
};
async function generate(b: any) {
  const text = str(b.text, 2500).replace(/<<<|>>>/g, "");
  if (text.length < 5) return fail("훈련 방법을 조금 더 자세히 써 주세요.");
  const mode = b.mode === "append" || b.mode === "edit" ? b.mode : "new";
  let prompt: string;
  if (mode === "new") {
    prompt = `너는 배구 연수 강사가 글로 쓴 훈련 방법을, 코트를 위에서 내려다본 단계별 움직임 애니메이션 데이터(JSON)로 바꾸는 도우미야.

${RULES_XY}

[대상] objects: {"id","type","label"}
- type "coach": 강사, label "강사"(두 명이면 "강2")
- type "player": 연수생, label "1","2",… (세터 등 역할이 있으면 "세터"처럼 3글자 이내)
- type "ball": 공 (훈련에 공이 여러 개면 여러 개), type "cone": 콘·표적
- 글에 인원이 없으면 연수생 4명.

[단계] steps 배열.
- 첫 단계는 시작 위치: 모든 대상의 pos를 적어.
- 다음 단계부터는 이번 단계에 위치가 바뀌는 대상만 pos에 적어.
${RULES_STEP}
- 4~14단계. 같은 동작이 반복되는 훈련은 두 번째 사람 차례까지만 보여주고, 마지막 caption에 "같은 방법으로 반복"을 넣어.

[줄 서기] 줄 서서 차례로 하는 훈련이면 queue에 {"members":[줄 순서대로 id], "slots":[[x,y], …]}(간격 1m, slots[0]이 줄 맨 앞)를 적고 시작 위치도 slots에 맞춰. 줄 서기가 아니면 queue는 null.

[출력] 아래 모양의 JSON 하나만.
{"title":"짧은 훈련 이름","category":"리시브|토스|스파이크|서브|블로킹|수비|워밍업|게임|기타 중 하나","description":"훈련 목적 한두 문장","court":"full 또는 half(한쪽 코트만 쓰면)",
 "objects":[…], "queue":null,
 "steps":[{"caption":"…","pos":{"c1":[7.5,4.5],"p1":[14,4.5],"b1":"c1"},"act":{},"arc":{},"bend":{}}]}

[강사가 쓴 훈련 방법] (<<< >>> 사이)
<<<
${text}
>>>`;
  } else {
    const ctx = b.context && typeof b.context === "object" ? b.context : null;
    const ctxText = ctx ? JSON.stringify(ctx) : "";
    if (!ctx || !Array.isArray(ctx.objects) || ctxText.length > 30000) return fail("지금 훈련 내용을 읽지 못했어요. 새로고침 후 다시 해 보세요.");
    const at = String(Number(ctx.at) || 1);
    prompt = `${MODE_HEAD[mode].replaceAll("${AT}", at)}

${RULES_XY}

[단계 규칙]
- 위치·동작에는 [지금 훈련]의 대상 id를 그대로 써.
- pos에는 이번 단계에 위치가 바뀌는 대상만 적어 (state에서 달라지는 것만).
${RULES_STEP}
- 꼭 필요할 때만 새 대상을 new_objects에 {"id","type","label"}로 추가해 (기존 id와 겹치지 않게, 연수생 label은 다음 번호).
${mode === "append" ? "- 새 단계는 1~12개." : "- steps에는 고친 단계 딱 1개."}

[출력] 아래 모양의 JSON 하나만.
{"new_objects":[], "steps":[{"caption":"…","pos":{"대상id":[x,y],"공id":"사람id"},"act":{},"arc":{},"bend":{}}]}

[지금 훈련]
${ctxText}

[강사의 요청] (<<< >>> 사이)
<<<
${text}
>>>`;
  }
  try {
    const raw = await gemini(prompt);
    const j = JSON.parse(raw.replace(/^\s*```(?:json)?/, "").replace(/```\s*$/, "").trim());
    if (!j || !Array.isArray(j.steps) || !j.steps.length || (mode === "new" && !Array.isArray(j.objects))) return fail("AI가 훈련을 만들지 못했어요. 글을 조금 바꿔서 다시 해 보세요.", 502);
    return json({ ok: true, mode, script: j });
  } catch (e) {
    return fail("AI가 훈련을 만들지 못했어요: " + (e instanceof Error ? e.message : String(e)), 502);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("POST 요청만 받아요.", 405);
  try {
    const b = await req.json().catch(() => ({}));
    const who = await instructor(req);
    if (!who) return fail("강사 로그인이 필요해요.", 401);
    if (b.action === "save") return await save(b, who.name);
    if (b.action === "generate") return await generate(b);
    if (b.action === "delete") {
      const { error } = await db.from("vball_drills").delete().eq("id", Number(b.id));
      return error ? fail("삭제하지 못했어요: " + error.message, 500) : json({ ok: true });
    }
    return fail("알 수 없는 요청이에요.");
  } catch (e) {
    return fail("서버 오류: " + (e instanceof Error ? e.message : String(e)), 500);
  }
});
