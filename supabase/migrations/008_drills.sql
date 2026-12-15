-- 훈련 프로그램 (drill.html 에서 만들고, 오늘의 연수 프로그램 글에 [[훈련:번호]] 로 연결)
-- 읽기는 공개 함수 drill_list / drill_get, 쓰기는
--   ① 앱 강사 로그인: sv-api 의 admin_drill_save / admin_drill_delete (pw_hash 없음)
--   ② 앱 밖에서 쓰는 경우: drill_save / drill_delete (프로그램별 편집 비밀번호, 관리자 비밀번호는 vball_drill_config)
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.vball_drills (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  title text not null,
  author text not null default '',
  category text not null default '기타',
  description text not null default '',
  data jsonb not null,
  pw_hash text
);
alter table public.vball_drills alter column pw_hash drop not null;
alter table public.vball_drills enable row level security;

create table if not exists public.vball_drill_config (
  id int primary key default 1 check (id = 1),
  master_hash text not null
);
alter table public.vball_drill_config enable row level security;

create or replace function public.drill_list()
returns table (id bigint, title text, author text, category text, description text, updated_at timestamptz, step_count int)
language sql security definer set search_path = public
as $$
  select d.id, d.title, d.author, d.category, d.description, d.updated_at,
         coalesce(jsonb_array_length(d.data->'steps'), 0)
  from public.vball_drills d order by d.updated_at desc;
$$;

create or replace function public.drill_get(p_id bigint)
returns table (id bigint, title text, author text, category text, description text, updated_at timestamptz, data jsonb)
language sql security definer set search_path = public
as $$
  select d.id, d.title, d.author, d.category, d.description, d.updated_at, d.data
  from public.vball_drills d where d.id = p_id;
$$;

create or replace function public.drill_pw_ok(p_id bigint, p_pw text)
returns boolean
language plpgsql security definer set search_path = public, extensions
as $$
declare h text; m text; found_row boolean;
begin
  select true, pw_hash into found_row, h from public.vball_drills where id = p_id;
  if found_row is null then return false; end if;
  select master_hash into m from public.vball_drill_config where id = 1;
  if m is not null and m = crypt(coalesce(p_pw,''), m) then return true; end if;
  return h is not null and h = crypt(coalesce(p_pw,''), h);
end $$;

create or replace function public.drill_save(
  p_id bigint, p_pw text, p_title text, p_author text, p_category text, p_description text, p_data jsonb)
returns bigint
language plpgsql security definer set search_path = public, extensions
as $$
declare new_id bigint;
begin
  if coalesce(length(trim(p_title)),0) = 0 then raise exception '제목을 입력해 주세요'; end if;
  if coalesce(length(p_pw),0) < 4 then raise exception '비밀번호는 4자 이상이어야 합니다'; end if;
  if length(p_data::text) > 600000 then raise exception '프로그램이 너무 큽니다'; end if;
  if p_id is null then
    insert into public.vball_drills (title, author, category, description, data, pw_hash)
    values (left(p_title,100), left(coalesce(p_author,''),50), left(coalesce(p_category,'기타'),30),
            left(coalesce(p_description,''),2000), p_data, crypt(p_pw, gen_salt('bf')))
    returning id into new_id;
    return new_id;
  end if;
  if not public.drill_pw_ok(p_id, p_pw) then raise exception '비밀번호가 맞지 않습니다'; end if;
  update public.vball_drills set
    title = left(p_title,100), author = left(coalesce(p_author,''),50),
    category = left(coalesce(p_category,'기타'),30), description = left(coalesce(p_description,''),2000),
    data = p_data, updated_at = now()
  where id = p_id;
  return p_id;
end $$;

create or replace function public.drill_delete(p_id bigint, p_pw text)
returns boolean
language plpgsql security definer set search_path = public, extensions
as $$
begin
  if not public.drill_pw_ok(p_id, p_pw) then raise exception '비밀번호가 맞지 않습니다'; end if;
  delete from public.vball_drills where id = p_id;
  return true;
end $$;

revoke all on public.vball_drills from anon, authenticated;
revoke all on public.vball_drill_config from anon, authenticated;
grant execute on function public.drill_list() to anon, authenticated;
grant execute on function public.drill_get(bigint) to anon, authenticated;
grant execute on function public.drill_pw_ok(bigint, text) to anon, authenticated;
grant execute on function public.drill_save(bigint, text, text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.drill_delete(bigint, text) to anon, authenticated;
-- 관리자 비밀번호(vball_drill_config.master_hash)는 저장소에 적지 않고 DB에서 직접 넣습니다.
