// 서버 비밀값 불러오기 (값은 Supabase 설정에만 있고 여기에는 이름만 둠)
export const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
export const SECRET = Deno.env.get("SV_TOKEN_SECRET") || SERVICE_KEY;
export const ADMIN_PASSWORD = Deno.env.get("ADMIN_PASSWORD") || "";
export const geminiKey = () => Deno.env.get("GEMINI_API_KEY");
