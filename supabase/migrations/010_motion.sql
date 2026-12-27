-- 움직임 정밀 분석(sv-motion): 관절 기록과 숫자, 하루 사용 횟수
-- 읽기·쓰기는 서버 함수(service_role)만. RLS 켜고 정책을 두지 않는 것은 의도한 설계
create table if not exists public.sv_motion (
  id bigint generated always as identity primary key,
  trainee_id bigint not null references public.vball_trainees(id) on delete cascade,
  record_id bigint unique references public.vball_records(id) on delete cascade,
  motion text not null,
  toss_tag text,
  metrics jsonb not null default '{}'::jsonb,
  feedback jsonb not null,
  track jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists sv_motion_trainee_idx on public.sv_motion (trainee_id, motion, created_at desc);
create table if not exists public.sv_motion_usage (
  trainee_id bigint not null references public.vball_trainees(id) on delete cascade,
  date date not null,
  used int not null default 0,
  primary key (trainee_id, date)
);
alter table public.sv_motion enable row level security;
alter table public.sv_motion_usage enable row level security;
revoke all on public.sv_motion, public.sv_motion_usage from anon, authenticated;

-- 하루 횟수 한 번 쓰기: 남아 있으면 쓴 횟수, 다 썼으면 null (동시에 눌러도 넘지 않음)
create or replace function public.sv_motion_take(p_trainee bigint, p_date date, p_limit int)
returns int language sql security definer set search_path = '' as $$
  insert into public.sv_motion_usage as u (trainee_id, date, used) values (p_trainee, p_date, 1)
  on conflict (trainee_id, date) do update set used = u.used + 1 where u.used < p_limit
  returning used;
$$;
create or replace function public.sv_motion_refund(p_trainee bigint, p_date date)
returns void language sql security definer set search_path = '' as $$
  update public.sv_motion_usage set used = greatest(used - 1, 0) where trainee_id = p_trainee and date = p_date;
$$;
revoke all on function public.sv_motion_take(bigint, date, int), public.sv_motion_refund(bigint, date) from public, anon, authenticated;
grant execute on function public.sv_motion_take(bigint, date, int), public.sv_motion_refund(bigint, date) to service_role;
