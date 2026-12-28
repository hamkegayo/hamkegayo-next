-- #340 예약 인계 장소 및 상세 정보. 성인 인계(end_method = 'ADULT_HANDOVER') 예약에서만 받는다.
--
-- 근거
--   · 파트너 현장업무 매뉴얼 1장·12단계 — 종료방식과 인계 조건을 예약 화면에서 확인한 뒤 인계한다.
--   · 개인정보처리방침 제5조 ② [단계 2]·③, 제9조 ②·④ — 확정 후 담당 파트너에게만(수행기록 제출 완료 또는
--     종료 후 24시간까지) 제공한다. 매칭 전(단계 1) RPC 에는 넣지 않는다.
--     파트너 열람은 기존 RLS(reservations_select_partner → partner_can_access)를 그대로 쓴다.
--   · 관리자 상세 RPC(admin_get_direct_reservation)는 to_jsonb(r) 이라 새 컬럼을 그대로 반환한다.
--
-- 기존 예약은 null 이다. 화면이 필수로 받으며 DB 는 하위 호환을 위해 nullable 로 둔다.
-- 성인 인계가 아닌 예약(end_method 가 null 인 기존 예약 포함)에는 값을 넣을 수 없다.
alter table public.reservations
  add column if not exists handover_place text
    constraint reservations_handover_place_check
    check (
      handover_place is null
      or (end_method is not distinct from 'ADULT_HANDOVER'
          and char_length(btrim(handover_place)) between 1 and 300)
    );

comment on column public.reservations.handover_place is
  '인계 장소 및 상세 정보 (#340). 성인 인계에서만 입력. 출발지 주소(depart_address)와 별개이며 확정 후에만 파트너에게 제공한다.';

-- 처리방침 제4조(예약·서비스 기본정보 서비스 종료 후 3년)·제11조 ① — 보유기간이 지나면 파기한다.
-- 파기 함수(run_retention_purge) 본문을 다시 쓰지 않고, 파기 표시가 찍히는 순간에 비운다(마이그레이션 88 과 같은 방식).
create or replace function public.clear_reservation_handover_place()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.personal_data_purged_at is not null and old.personal_data_purged_at is null then
    new.handover_place := null;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_clear_reservation_handover_place on public.reservations;
create trigger trg_clear_reservation_handover_place
  before update of personal_data_purged_at on public.reservations
  for each row execute function public.clear_reservation_handover_place();
