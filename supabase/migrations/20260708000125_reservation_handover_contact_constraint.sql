-- #342 성인 인계가 아닌 예약에는 인계자·대체 인계자 정보를 저장할 수 없게 DB 에서 막는다.
--
-- 인계자는 이용자 본인이 아닌 제3자다. 독립 귀가에는 필요 없는 정보이므로 서버 액션(createReservation)이 이미 null 로
-- 저장하며, 이 제약은 그 처리를 우회하거나 빠뜨린 쓰기를 막는 마지막 방어선이다.
--
-- 종료 방식이 없는(null) 기존 예약도 같은 규칙을 적용한다(마이그레이션 123 의 handover_place 와 같은 기준).
-- 기존 값은 여기서 지우지 않는다. 위반하는 행이 남아 있으면 제약 추가가 실패해 마이그레이션 전체가 되돌아간다.
-- 3년 파기(run_retention_purge)는 end_method 와 6개 컬럼을 한 문장에서 함께 비우므로 제약에 걸리지 않는다.
alter table public.reservations
  add constraint reservations_handover_contact_check
  check (
    end_method is not distinct from 'ADULT_HANDOVER'
    or num_nonnulls(
      handover_name, handover_relation, handover_phone,
      backup_handover_name, backup_handover_relation, backup_handover_phone
    ) = 0
  );

comment on constraint reservations_handover_contact_check on public.reservations is
  '인계자·대체 인계자 정보는 성인 인계(ADULT_HANDOVER) 예약에만 저장한다 (#342).';
