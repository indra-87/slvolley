-- 선택 파트 이름 변경: 세트 → 세터 (초보 연수생이 '세트'를 헷갈려 해서)
alter table sv_part_votes drop constraint if exists sv_part_votes_part_check;
update sv_part_votes set part = '세터' where part = '세트';
update sv_aftercare set parts = array_replace(parts, '세트', '세터') where '세트' = any(parts);
alter table sv_part_votes add constraint sv_part_votes_part_check check (part in ('리시브', '수비', '공격', '세터'));
