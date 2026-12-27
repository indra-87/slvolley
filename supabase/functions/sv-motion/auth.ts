// 로그인 토큰 확인과 DB 연결 (sv-api 와 같은 방식)
import { createClient } from "npm:@supabase/supabase-js@2";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
export const db = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE_KEY, { auth: { persistSession: false } });
const SECRET = Deno.env.get("SV_TOKEN_SECRET") || SERVICE_KEY; // sv-api 와 같아야 함

/* 토큰 확인 (sv-api 의 readToken 과 같은 방식) */
const enc = new TextEncoder();
let keyP: Promise<CryptoKey> | null = null;
const hkey = () => keyP ??= crypto.subtle.importKey("raw", enc.encode("sv:" + SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));
async function sign(p: string) { return b64u(await crypto.subtle.sign("HMAC", await hkey(), enc.encode(p))); }
export type Tok = { r: "t" | "i" | "a"; id: number | null; n: string; e: number };
export async function readToken(req: Request): Promise<Tok | null> {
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
