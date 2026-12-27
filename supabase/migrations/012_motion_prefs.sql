-- 정밀 분석에서 네트로 높이를 잴 수 없을 때 쓰는 연수생 키. 한 번 적으면 어느 기기에서든 다시 씀
create table if not exists public.sv_motion_prefs (
  trainee_id bigint primary key references public.vball_trainees(id) on delete cascade,
  tall smallint not null check (tall between 130 and 220),
  updated_at timestamptz not null default now()
);
alter table public.sv_motion_prefs enable row level security;
revoke all on public.sv_motion_prefs from anon, authenticated;
