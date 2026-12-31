-- 관리자·파트너 예약 상세 고객 연락 정보 접근 경계 (#335) — 전체를 begin/rollback 으로 감싼다.
--
--  근거: 개인정보처리방침 제5조 ② [단계 2]·③·⑤, 제9조 ② ④.
--   · 관리자 상세 RPC(admin_get_direct_reservation)는 생년월일·인계자 연락처를 포함한 예약 행 전체를 반환하고 접속기록을 남긴다.
--   · 파트너는 예약 확정 후 + 수행기록 제출 전 + 종료 후 24시간 안(partner_can_access)에만
--     이용자 연락처·예약자 이름/연락처·출발지 상세주소 컬럼을 읽는다(RLS reservations_select_partner).
--   · 매칭 전·미배정·이전 담당·기간 만료 파트너는 읽을 수 없고, 단계 1 RPC 결과에는 해당 값이 없다.
--   · 결제정보는 파트너에게 보이지 않는다.
begin;

create function pg_temp.assert(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'FAIL: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;
create function pg_temp.denied(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'PASS: % (%)', p_label, sqlerrm;
    return;
  end;
  raise exception 'FAIL: % — expected denied', p_label;
end $$;
create function pg_temp.as_user(p_id text, p_role text default 'USER', p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims',
    '{"sub":"'||p_id||'","role":"authenticated","aal":"'||p_aal||'","app_metadata":{"role":"'||p_role||'"}}', true);
$$;
-- 예약 한 건 — 연락 정보는 건마다 구분되는 값으로 넣는다(결과 유출 시 값으로 찾기 위해).
create function pg_temp.mk(p_n int, p_customer uuid, p_mode text, p_hours numeric default 72)
returns uuid language plpgsql as $$
declare v_id uuid := ('00000335-0001-4000-8000-'||lpad(p_n::text,12,'0'))::uuid;
        v_kst timestamp := (now() at time zone 'Asia/Seoul') + make_interval(secs => (p_hours*3600)::int);
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.reservations(id, code, customer_id, plan, patient_name, patient_birth, patient_gender, patient_phone,
    guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration,
    duration_minutes, depart_address, hospital_address, matching_mode, prepaid_amount, fee_rate,
    end_method, handover_name, handover_relation, handover_phone, backup_handover_name, backup_handover_relation, backup_handover_phone)
  values (v_id, 'T335-'||p_n, p_customer, 'basic', 'Pat'||p_n, '1950-05-05', 'female', '0107777'||lpad(p_n::text,4,'0'),
    'Guard'||p_n, '0108888'||lpad(p_n::text,4,'0'), '자녀', 'Test', 'Test', v_kst::date, to_char(v_kst, 'HH24:MI'), to_char(v_kst, 'HH24:MI'), '2시간',
    120, 'Depart-detail-'||p_n, 'Hospital-'||p_n, p_mode, 40000, 0.2,
    'ADULT_HANDOVER', 'Hand'||p_n, '배우자', '0109999'||lpad(p_n::text,4,'0'), 'Back'||p_n, '친척', '0105555'||lpad(p_n::text,4,'0'));
  return v_id;
end $$;
create function pg_temp.pay(p_n int, p_res uuid) returns uuid language plpgsql as $$
declare v_id uuid := ('00000335-0002-4000-8000-'||lpad(p_n::text,12,'0'))::uuid;
begin
  insert into public.payments(id, reservation_id, type, status, order_id, gross_amount, discount_amount,
    commission_amount, payout_amount, commission_rate, transaction_id)
  values (v_id, p_res, 'BASE', 'PENDING'::public.payment_status, 'T335-ORDER-'||p_n, 40000, 0, 8000, 32000, 0.2, 'T335-TID-'||p_n);
  return v_id;
end $$;

-- ---------- 사용자 ----------
insert into auth.users(id, email) values
  ('00000335-0000-4000-8000-000000000001', 'cc-admin@example.invalid'),
  ('00000335-0000-4000-8000-000000000002', 'cc-cust@example.invalid'),
  ('00000335-0000-4000-8000-000000000011', 'cc-p1@example.invalid'),
  ('00000335-0000-4000-8000-000000000012', 'cc-p2@example.invalid');
insert into public.profiles(id, name, role, status) values
  ('00000335-0000-4000-8000-000000000001', 'CC Admin', 'ADMIN', 'ACTIVE'),
  ('00000335-0000-4000-8000-000000000002', 'CC Cust', 'USER', 'ACTIVE'),
  ('00000335-0000-4000-8000-000000000011', 'CC P1', 'PARTNER', 'ACTIVE'),
  ('00000335-0000-4000-8000-000000000012', 'CC P2', 'PARTNER', 'ACTIVE');
insert into public.admin_accounts(profile_id, duty) values ('00000335-0000-4000-8000-000000000001', '운영');

-- ---------- 예약 ----------
--  1 확정(P1 담당)   2 결제 완료·미배정   3 기존 방식 매칭 전(검토 단계)
--  4 확정 후 종료 25시간 경과(P1)   5 확정 후 수행기록 제출 완료(P1)
select pg_temp.mk(1, '00000335-0000-4000-8000-000000000002', 'admin_direct', 72);
select pg_temp.mk(2, '00000335-0000-4000-8000-000000000002', 'admin_direct', 80);
select pg_temp.mk(3, '00000335-0000-4000-8000-000000000002', 'legacy_auto', 90);
select pg_temp.mk(4, '00000335-0000-4000-8000-000000000002', 'admin_direct', 100);
select pg_temp.mk(5, '00000335-0000-4000-8000-000000000002', 'admin_direct', 110);
select pg_temp.pay(1, '00000335-0001-4000-8000-000000000001');
select pg_temp.pay(2, '00000335-0001-4000-8000-000000000002');
select pg_temp.pay(4, '00000335-0001-4000-8000-000000000004');
select pg_temp.pay(5, '00000335-0001-4000-8000-000000000005');
select public.finalize_payment('00000335-0002-4000-8000-000000000001', 'T335-TID-1', now());
select public.finalize_payment('00000335-0002-4000-8000-000000000002', 'T335-TID-2', now());
select public.finalize_payment('00000335-0002-4000-8000-000000000004', 'T335-TID-4', now());
select public.finalize_payment('00000335-0002-4000-8000-000000000005', 'T335-TID-5', now());

select pg_temp.as_user('00000335-0000-4000-8000-000000000001', 'ADMIN');
set local role authenticated;
select public.admin_assign_partner('00000335-0001-4000-8000-000000000001', '00000335-0000-4000-8000-000000000011', 'PHONE');
select public.admin_assign_partner('00000335-0001-4000-8000-000000000004', '00000335-0000-4000-8000-000000000011', 'PHONE');
select public.admin_assign_partner('00000335-0001-4000-8000-000000000005', '00000335-0000-4000-8000-000000000011', 'PHONE');
reset role;
select pg_temp.assert((select count(*) from public.reservations where code in ('T335-1','T335-4','T335-5') and status = 'CONFIRMED'::public.reservation_status) = 3, 'setup: three confirmed reservations');
select pg_temp.assert((select status::text from public.reservations where code = 'T335-2') = 'MATCHING', 'setup: unassigned stays MATCHING');
-- 4: 종료 후 25시간 경과, 5: 수행기록 제출 완료
update public.services set status = 'COMPLETED', started_at = now() - interval '28 hours', ended_at = now() - interval '25 hours'
  where reservation_id = '00000335-0001-4000-8000-000000000004';
insert into public.reports(service_id, partner_id, status, submitted_at)
  select id, partner_id, 'SUBMITTED', now() from public.services where reservation_id = '00000335-0001-4000-8000-000000000005';

-- =============================================================
-- 1. 관리자 상세 RPC — 생년월일·인계자 연락처 포함 전체, 접속기록, 권한
-- =============================================================
select pg_temp.as_user('00000335-0000-4000-8000-000000000001', 'ADMIN');
set local role authenticated;
select pg_temp.assert((public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')->'reservation'->>'patient_birth') = '1950-05-05', 'admin detail returns patient_birth');
select pg_temp.assert((public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')->'reservation'->>'handover_phone') = '0109999' || '0001', 'admin detail returns handover_phone');
select pg_temp.assert((public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')->'reservation'->>'backup_handover_phone') = '0105555' || '0001', 'admin detail returns backup_handover_phone');
select pg_temp.assert((public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')->'reservation'->>'patient_phone') = '0107777' || '0001', 'admin detail returns patient_phone');
select pg_temp.assert((public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')->'reservation'->>'guardian_phone') = '0108888' || '0001', 'admin detail returns guardian_phone');
select pg_temp.assert((public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')->'reservation'->>'depart_address') = 'Depart-detail-1', 'admin detail returns depart_address');
-- 결제 정보는 관리자 전용 항목으로 계속 반환된다
select pg_temp.assert((public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')->'payment'->>'status') = 'PAID', 'admin detail keeps payment summary');
reset role;
select pg_temp.assert(exists (select 1 from public.access_logs where action = 'RESERVATION_DIRECT_VIEW'
  and target_id = '00000335-0001-4000-8000-000000000001' and actor_id = '00000335-0000-4000-8000-000000000001'), 'admin detail view is access-logged');

select pg_temp.as_user('00000335-0000-4000-8000-000000000001', 'ADMIN', 'aal1');   -- MFA 없음
set local role authenticated;
select pg_temp.denied($q$select public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')$q$, 'admin without MFA denied');
reset role;
select pg_temp.as_user('00000335-0000-4000-8000-000000000011', 'PARTNER');
set local role authenticated;
select pg_temp.denied($q$select public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')$q$, 'partner cannot call admin detail');
reset role;
select pg_temp.as_user('00000335-0000-4000-8000-000000000002');
set local role authenticated;
select pg_temp.denied($q$select public.admin_get_direct_reservation('00000335-0001-4000-8000-000000000001')$q$, 'customer cannot call admin detail');
reset role;

-- =============================================================
-- 2. 담당 파트너 — 확정 후 기간 안에는 새 컬럼을 읽는다
-- =============================================================
select pg_temp.as_user('00000335-0000-4000-8000-000000000011', 'PARTNER');
set local role authenticated;
select pg_temp.assert(public.partner_can_access('00000335-0001-4000-8000-000000000001') is true, 'assigned partner is inside the stage-2 window');
select pg_temp.assert((select patient_phone from public.reservations where id = '00000335-0001-4000-8000-000000000001') = '0107777' || '0001', 'assigned partner reads patient_phone');
select pg_temp.assert((select guardian_name from public.reservations where id = '00000335-0001-4000-8000-000000000001') = 'Guard1', 'assigned partner reads guardian_name');
select pg_temp.assert((select guardian_phone from public.reservations where id = '00000335-0001-4000-8000-000000000001') = '0108888' || '0001', 'assigned partner reads guardian_phone');
select pg_temp.assert((select depart_address from public.reservations where id = '00000335-0001-4000-8000-000000000001') = 'Depart-detail-1', 'assigned partner reads depart_address');
-- 결제정보는 파트너에게 제공하지 않는다 (제5조 ⑤)
select pg_temp.assert((select count(*) from public.payments) = 0, 'partner cannot read payments');
-- 서비스 상세와 같은 조회 모양(조인)으로도 읽힌다
select pg_temp.assert((select count(*) from public.services s join public.reservations r on r.id = s.reservation_id
  where s.id = (select id from public.services where reservation_id = '00000335-0001-4000-8000-000000000001') and r.patient_phone is not null) = 1, 'service detail join exposes the contact columns to the assigned partner');
reset role;

-- =============================================================
-- 3. 차단 — 미배정 파트너 · 매칭 전 · 기간 만료 · 수행기록 제출 완료
-- =============================================================
select pg_temp.as_user('00000335-0000-4000-8000-000000000012', 'PARTNER');   -- 배정되지 않은 파트너
set local role authenticated;
select pg_temp.assert((select count(*) from public.reservations where id = '00000335-0001-4000-8000-000000000001') = 0, 'unassigned partner cannot read a confirmed reservation');
select pg_temp.assert((select count(patient_phone) from public.reservations) = 0, 'unassigned partner reads no contact values at all');
reset role;

select pg_temp.as_user('00000335-0000-4000-8000-000000000011', 'PARTNER');   -- 담당 파트너라도 해당 시점에는 차단
set local role authenticated;
select pg_temp.assert((select count(*) from public.reservations where id = '00000335-0001-4000-8000-000000000002') = 0, 'pre-assignment (admin_direct, paid) is not readable');
select pg_temp.assert((select count(*) from public.reservations where id = '00000335-0001-4000-8000-000000000003') = 0, 'pre-matching review reservation row is not readable');
select pg_temp.assert(public.partner_can_access('00000335-0001-4000-8000-000000000004') is false, 'access window closed 24h after service end');
select pg_temp.assert((select count(*) from public.reservations where id = '00000335-0001-4000-8000-000000000004') = 0, 'expired reservation row is not readable');
select pg_temp.assert(public.partner_can_access('00000335-0001-4000-8000-000000000005') is false, 'access closed once the report is submitted');
select pg_temp.assert((select count(*) from public.reservations where id = '00000335-0001-4000-8000-000000000005') = 0, 'submitted-report reservation row is not readable');
reset role;

-- =============================================================
-- 4. 단계 1 RPC — 연락처·성명·출발지 상세주소가 결과에 없다
-- =============================================================
select pg_temp.as_user('00000335-0000-4000-8000-000000000012', 'PARTNER');
set local role authenticated;
select pg_temp.assert((select count(*) from public.partner_list_open_reservations()) >= 1, 'stage-1 list returns the pre-matching reservation');
select pg_temp.assert(not exists (
  select 1 from public.partner_list_open_reservations() t
   where to_jsonb(t) ?| array['patient_phone', 'guardian_name', 'guardian_phone', 'depart_address', 'patient_name', 'patient_birth',
                              'handover_phone', 'backup_handover_phone', 'handover_name']), 'stage-1 list has no contact or identity keys');
select pg_temp.assert(not exists (
  select 1 from public.partner_list_open_reservations() t
   where to_jsonb(t)::text ~ '(0107777|0108888|0109999|0105555)[0-9]{4}|Depart-detail|Guard[0-9]|Pat[0-9]'), 'stage-1 list values carry no contact or detailed address');
select pg_temp.assert((select count(*) from public.partner_get_open_reservation('00000335-0001-4000-8000-000000000003')) = 1, 'stage-1 detail returns the pre-matching reservation');
select pg_temp.assert(not exists (
  select 1 from public.partner_get_open_reservation('00000335-0001-4000-8000-000000000003') t
   where to_jsonb(t) ?| array['patient_phone', 'guardian_name', 'guardian_phone', 'depart_address', 'patient_name', 'patient_birth',
                              'handover_phone', 'backup_handover_phone', 'handover_name']
      or to_jsonb(t)::text ~ '(0107777|0108888|0109999|0105555)[0-9]{4}|Depart-detail|Guard[0-9]|Pat[0-9]'), 'stage-1 detail has no contact, name or detailed address');
-- 직접 배정 예약은 단계 1 검토 대상이 아니다
select pg_temp.denied($q$select * from public.partner_get_open_reservation('00000335-0001-4000-8000-000000000002')$q$, 'admin_direct reservation is not exposed through the stage-1 detail');
reset role;

rollback;
