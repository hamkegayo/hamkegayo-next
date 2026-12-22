-- =============================================================
-- 관리자 직접 배정 예약 상세 — 고객 입력 정보 전체 반환 (#335)
--
--  배경: 운영자가 파트너에게 문자로 정보를 따로 전달하고 있다. 상세 RPC(114)가 생년월일·인계자 연락처를
--        빼고 줘서 화면에서 확인할 수 없었다. 이 마이그레이션은 그 세 컬럼을 다시 포함한다.
--
--  근거 조항
--   · 개인정보처리방침 제2조 — 실제 이용자 기본정보(성명·생년월일·연락처·성별), 예약자(보호자) 정보(성명·연락처·관계),
--     예약·이동정보(출발지·병원 주소·이동 관련 선택사항)는 예약 접수·파트너 매칭·서비스 제공 목적으로 처리하는 항목이다(제1조 2호).
--   · 같은 조항 목적 안의 회사 내부 열람이다. 제5조(제3자 제공)·제9조(파트너 접근 기간)는 파트너 대상 규칙이라
--     이 RPC 의 관리자 열람에는 적용되지 않는다. 파트너 쪽 접근 경계(partner_can_access, RLS)는 이 파일이 바꾸지 않는다.
--   · 제13조 — 접근권한 관리: can_manage_reservations()(관리자 + MFA + 전체/정산 duty)와 log_access 접속기록을 그대로 유지한다.
--
--  유지하는 것: security definer · set search_path = '' · 권한 검사 · 접속기록(RESERVATION_DIRECT_VIEW) · revoke/grant.
--  바꾸는 것  : 예약 행에서 patient_birth · handover_phone · backup_handover_phone 을 더 이상 빼지 않는다.
--  결제 정보는 관리자 전용 RPC 이므로 기존과 같이 payment 항목으로 계속 반환한다(파트너에게는 나가지 않는다, 제5조 ⑤).
-- =============================================================

create or replace function public.admin_get_direct_reservation(p_reservation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not public.can_manage_reservations() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.reservations where id = p_reservation and matching_mode = 'admin_direct';
  if not found then raise exception 'reservation_not_found' using errcode = 'P0002'; end if;
  perform public.log_access('RESERVATION_DIRECT_VIEW', 'reservations', p_reservation,
    (select customer_id from public.reservations where id = p_reservation), '직접 배정 예약 상세 조회');

  select jsonb_build_object(
    'reservation', to_jsonb(r),
    'intake', (select to_jsonb(i) from public.reservation_intakes i where i.reservation_id = r.id),
    'refund', (select to_jsonb(f) from public.reservation_refunds f where f.reservation_id = r.id),
    'payment', (select jsonb_build_object('id', p.id, 'status', p.status, 'gross', p.gross_amount,
                  'discount', p.discount_amount, 'campaign_discount', p.campaign_discount_amount,
                  'paid_at', p.paid_at)
                from public.payments p where p.reservation_id = r.id and p.type = 'BASE'
                order by (p.status = 'PAID') desc, p.created_at desc limit 1),
    'service', (select jsonb_build_object('id', s.id, 'status', s.status, 'started_at', s.started_at, 'partner_id', s.partner_id)
                from public.services s where s.reservation_id = r.id),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at, e.id)
                from public.reservation_events e where e.reservation_id = r.id), '[]'::jsonb)
  ) into v
  from public.reservations r where r.id = p_reservation;
  return v;
end $$;
revoke all on function public.admin_get_direct_reservation(uuid) from public, anon;
grant execute on function public.admin_get_direct_reservation(uuid) to authenticated;
