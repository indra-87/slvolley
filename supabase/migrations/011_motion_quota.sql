-- 영상 분석(정밀·간단) 합쳐 하루 10번. 전에 분석한 영상은 횟수를 쓰지 않음 (비용 보호용 하루 전체 요청 상한은 따로 셈)
alter table public.sv_motion_usage add column if not exists calls int not null default 0;
create table if not exists public.sv_motion_videos (
  id bigint generated always as identity primary key,
  trainee_id bigint not null references public.vball_trainees(id) on delete cascade,
  sha text,          -- 파일이 똑같은지
  dur real,          -- 길이(초)
  look text,         -- 장면 3곳의 밝기 무늬 (휴대폰이 파일을 다시 만들어 줘도 알아보려고)
  created_at timestamptz not null default now()
);
create index if not exists sv_motion_videos_trainee_idx on public.sv_motion_videos (trainee_id, created_at desc);
alter table public.sv_motion_videos enable row level security;
revoke all on public.sv_motion_videos from anon, authenticated;

-- 쓸 수 있으면 오늘 쓴 횟수, 못 쓰면 null. p_same = 전에 분석한 영상
create or replace function public.sv_motion_use(p_trainee bigint, p_date date, p_limit int, p_cap int, p_same boolean)
returns int language sql security definer set search_path = '' as $$
  insert into public.sv_motion_usage as u (trainee_id, date, used, calls) values (p_trainee, p_date, case when p_same then 0 else 1 end, 1)
  on conflict (trainee_id, date) do update set used = u.used + case when p_same then 0 else 1 end, calls = u.calls + 1
    where u.calls < p_cap and (p_same or u.used < p_limit)
  returning used;
$$;
create or replace function public.sv_motion_unuse(p_trainee bigint, p_date date, p_same boolean)
returns void language sql security definer set search_path = '' as $$
  update public.sv_motion_usage set used = greatest(used - case when p_same then 0 else 1 end, 0), calls = greatest(calls - 1, 0) where trainee_id = p_trainee and date = p_date;
$$;
revoke all on function public.sv_motion_use(bigint, date, int, int, boolean), public.sv_motion_unuse(bigint, date, boolean) from public, anon, authenticated;
grant execute on function public.sv_motion_use(bigint, date, int, int, boolean), public.sv_motion_unuse(bigint, date, boolean) to service_role;
-- 010의 sv_motion_take, sv_motion_refund 는 더 쓰지 않음
