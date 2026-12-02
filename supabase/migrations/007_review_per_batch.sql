-- 연수 후기를 기수별로 따로 저장 (1기·2기 모두 듣는 사람은 후기 2편)
alter table sv_reviews add column if not exists batch text;
update sv_reviews r set batch = split_part(t.batch, ',', 1) from vball_trainees t where t.id = r.trainee_id and r.batch is null;
update sv_reviews set batch = '1기' where batch is null;
alter table sv_reviews alter column batch set not null;
alter table sv_reviews drop constraint sv_reviews_pkey;
alter table sv_reviews add constraint sv_reviews_pkey primary key (trainee_id, batch);
