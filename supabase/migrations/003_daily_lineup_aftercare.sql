-- 연수일별 선택 파트 투표, 시스템훈련·연습게임 희망 포지션, 팀·포지션 배정(A~C안), 에프터서비스 신청
alter table public.sv_features drop constraint if exists sv_features_feature_check;
alter table public.sv_features add constraint sv_features_feature_check
  check (feature in ('survey','videos','diary','review','daily','aftercare'));

-- 연수일 (기수별). part_vote: 선택 파트 투표를 받는 날, system: 시스템훈련·연습게임이 있는 날
create table if not exists public.sv_days (
  id         bigint generated always as identity primary key,
  batch      text not null,
  date       date not null,
  title      text not null default '',
  part_vote  boolean not null default true,
  system     boolean not null default false,
  locked     boolean not null default false,   -- 투표·희망 포지션 마감
  created_at timestamptz not null default now(),
  unique (batch, date)
);

-- 선택 파트 투표 (연수일마다 1명 1표, 바꿀 수 있음)
create table if not exists public.sv_part_votes (
  day_id     bigint not null references public.sv_days(id) on delete cascade,
  trainee_id bigint not null,
  part       text not null check (part in ('리시브','수비','공격','세트')),
  updated_at timestamptz not null default now(),
  primary key (day_id, trainee_id)
);

-- 희망 포지션 (연수일마다, 순서 = 1·2·3지망)
create table if not exists public.sv_pos_wishes (
  day_id     bigint not null references public.sv_days(id) on delete cascade,
  trainee_id bigint not null,
  positions  text[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (day_id, trainee_id)
);

-- 팀·포지션 배정 (연수일마다 1개). data = {participants, teams, plans(A~C)}
create table if not exists public.sv_lineups (
  day_id       bigint primary key references public.sv_days(id) on delete cascade,
  data         jsonb not null default '{}'::jsonb,
  published    boolean not null default false,
  published_at timestamptz,
  updated_by   text,
  updated_at   timestamptz not null default now()
);

-- 에프터서비스(연수 후 개인연습) 신청
create table if not exists public.sv_aftercare (
  trainee_id bigint primary key,
  join_yes   boolean not null,
  parts      text[] not null default '{}',
  memo       text,
  updated_at timestamptz not null default now()
);

alter table public.sv_days       enable row level security;
alter table public.sv_part_votes enable row level security;
alter table public.sv_pos_wishes enable row level security;
alter table public.sv_lineups    enable row level security;
alter table public.sv_aftercare  enable row level security;

insert into public.sv_features (batch, feature, enabled) values
  ('1기','daily',true), ('2기','daily',true), ('1기','aftercare',false), ('2기','aftercare',false)
on conflict do nothing;
