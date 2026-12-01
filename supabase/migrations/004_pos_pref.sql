-- 희망 포지션을 날마다 받지 않고 한 번 받아 두고(순위 순), 팀 편성 전까지 언제든 수정
create table if not exists sv_pos_pref (
  trainee_id bigint primary key,
  positions text[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table sv_pos_pref enable row level security;
