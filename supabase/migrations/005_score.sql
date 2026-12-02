-- 슬기 지수: 접속 기록, 기능 ON/OFF, 결과 확정(시상용 스냅샷)
create table if not exists sv_visits (
  trainee_id bigint not null,
  date date not null,
  first_at timestamptz not null default now(),
  primary key (trainee_id, date)
);
alter table sv_visits enable row level security;

create table if not exists sv_score_meta (
  batch text primary key,
  snapshot jsonb,
  snap_at timestamptz,
  snap_by text
);
alter table sv_score_meta enable row level security;

alter table sv_features drop constraint if exists sv_features_feature_check;
alter table sv_features add constraint sv_features_feature_check
  check (feature in ('survey','videos','diary','review','daily','aftercare','score'));
insert into sv_features (batch, feature, enabled) values ('1기','score',true), ('2기','score',true)
  on conflict do nothing;
