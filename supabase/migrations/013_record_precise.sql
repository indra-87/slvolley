-- 영상 하나에 기록 하나: 간단분석 기록에 같은 영상의 정밀분석 결과를 덧붙임
alter table public.vball_records add column if not exists precise jsonb;
comment on column public.vball_records.precise is '같은 영상의 동작 정밀분석 결과(간단분석 기록에 덧붙임)';
