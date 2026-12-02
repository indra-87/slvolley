-- 슬기 지수: 연수 후기를 처음 쓴 시각 (1기·2기 모두 듣는 사람의 기수별 후기 점수 구분용)
alter table sv_reviews add column if not exists created_at timestamptz;
update sv_reviews set created_at = updated_at where created_at is null;
alter table sv_reviews alter column created_at set default now();
