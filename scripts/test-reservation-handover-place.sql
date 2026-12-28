-- 예약 인계 장소 및 상세 정보 (#340) — 전체를 begin/rollback 으로 감싼다.
--
--  근거: 개인정보처리방침 제4조 · 제5조 ② [단계 2]·③ · 제9조 ② ④ · 제11조.
--   · 확정 후 담당 파트너만(수행기록 제출 전·종료 24시간 안) handover_place 를 읽는다.
--   · 매칭 전(단계 1) RPC 결과에는 없다.
--   · 빈 값·300자 초과는 거절하고 null 은 허용한다(기존 예약).
--   · 보유기간 파기 표시(personal_data_purged_at)가 찍히면 비운다.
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
declare v_id uuid := ('00000340-0001-4000-8000-'||lpad(p_n::text,12,'0'))::uuid;
        v_kst timestamp := (now() at time zone 'Asia/Seoul') + make_interval(secs => (p_hours*3600)::int);
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.reservations(id, code, customer_id, plan, patient_name, patient_birth, patient_gender, patient_phone,
    guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration,
    duration_minutes, depart_address, hospital_address, matching_mode, prepaid_amount, fee_rate,
    end_method, handover_name, handover_relation, handover_phone, backup_handover_name, backup_handover_relation, backup_handover_phone)
  values (v_id, 'T340-'||p_n, p_customer, 'basic', 'Pat'||p_n, '1950-05-05', 'female', '0107777'||lpad(p_n::text,4,'0'),
    'Guard'||p_n, '0108888'||lpad(p_n::text,4,'0'), '자녀', 'Test', 'Test', v_kst::date, to_char(v_kst, 'HH24:MI'), to_char(v_kst, 'HH24:MI'), '2시간',
    120, 'Depart-detail-'||p_n, 'Hospital-'||p_n, p_mode, 40000, 0.2,
    'ADULT_HANDOVER', 'Hand'||p_n, '배우자', '0109999'||lpad(p_n::text,4,'0'), 'Back'||p_n, '친척', '0105555'||lpad(p_n::text,4,'0'));
  return v_id;
end $$;
create function pg_temp.pay(p_n int, p_res uuid) returns uuid language plpgsql as $$
declare v_id uuid := ('00000340-0002-4000-8000-'||lpad(p_n::text,12,'0'))::uuid;
begin
  insert into public.payments(id, reservation_id, type, status, order_id, gross_amount, discount_amount,
    commission_amount, payout_amount, commission_rate, transaction_id)
  values (v_id, p_res, 'BASE', 'PENDING'::public.payment_status, 'T340-ORDER-'||p_n, 40000, 0, 8000, 32000, 0.2, 'T340-TID-'||p_n);
  return v_id;
end $$;

-- ---------- 사용자 ----------
insert into auth.users(id, email) values
  ('00000340-0000-4000-8000-000000000001', 'hp-admin@example.invalid'),
  ('00000340-0000-4000-8000-000000000002', 'hp-cust@example.invalid'),
  ('00000340-0000-4000-8000-000000000011', 'hp-p1@example.invalid'),
  ('00000340-0000-4000-8000-000000000012', 'hp-p2@example.invalid');
insert into public.profiles(id, name, role, status) values
  ('00000340-0000-4000-8000-000000000001', 'HP Admin', 'ADMIN', 'ACTIVE'),
  ('00000340-0000-4000-8000-000000000002', 'HP Cust', 'USER', 'ACTIVE'),
  ('00000340-0000-4000-8000-000000000011', 'HP P1', 'PARTNER', 'ACTIVE'),
  ('00000340-0000-4000-8000-000000000012', 'HP P2', 'PARTNER', 'ACTIVE');
insert into public.admin_accounts(profile_id, duty) values ('00000340-0000-4000-8000-000000000001', '정산');

-- ---------- 예약 ----------
--  1 확정(P1 담당)   2 결제 완료·미배정   3 기존 방식 매칭 전(검토 단계)
--  4 확정 후 종료 25시간 경과(P1)   5 확정 후 수행기록 제출 완료(P1)
select pg_temp.mk(1, '00000340-0000-4000-8000-000000000002', 'admin_direct', 72);
select pg_temp.mk(2, '00000340-0000-4000-8000-000000000002', 'admin_direct', 80);
select pg_temp.mk(3, '00000340-0000-4000-8000-000000000002', 'legacy_auto', 90);
select pg_temp.mk(4, '00000340-0000-4000-8000-000000000002', 'admin_direct', 100);
select pg_temp.mk(5, '00000340-0000-4000-8000-000000000002', 'admin_direct', 110);
select pg_temp.pay(1, '00000340-0001-4000-8000-000000000001');
select pg_temp.pay(2, '00000340-0001-4000-8000-000000000002');
select pg_temp.pay(4, '00000340-0001-4000-8000-000000000004');
select pg_temp.pay(5, '00000340-0001-4000-8000-000000000005');
select public.finalize_payment('00000340-0002-4000-8000-000000000001', 'T340-TID-1', now());
select public.finalize_payment('00000340-0002-4000-8000-000000000002', 'T340-TID-2', now());
select public.finalize_payment('00000340-0002-4000-8000-000000000004', 'T340-TID-4', now());
select public.finalize_payment('00000340-0002-4000-8000-000000000005', 'T340-TID-5', now());

select pg_temp.as_user('00000340-0000-4000-8000-000000000001', 'ADMIN');
set local role authenticated;
select public.admin_assign_partner('00000340-0001-4000-8000-000000000001', '00000340-0000-4000-8000-000000000011', 'PHONE');
select public.admin_assign_partner('00000340-0001-4000-8000-000000000004', '00000340-0000-4000-8000-000000000011', 'PHONE');
select public.admin_assign_partner('00000340-0001-4000-8000-000000000005', '00000340-0000-4000-8000-000000000011', 'PHONE');
reset role;
select pg_temp.assert((select count(*) from public.reservations where code in ('T340-1','T340-4','T340-5') and status = 'CONFIRMED'::public.reservation_status) = 3, 'setup: three confirmed reservations');
select pg_temp.assert((select status::text from public.reservations where code = 'T340-2') = 'MATCHING', 'setup: unassigned stays MATCHING');
-- 4: 종료 후 25시간 경과, 5: 수행기록 제출 완료
update public.services set status = 'COMPLETED', started_at = now() - interval '28 hours', ended_at = now() - interval '25 hours'
  where reservation_id = '00000340-0001-4000-8000-000000000004';
insert into public.reports(service_id, partner_id, status, submitted_at)
  select id, partner_id, 'SUBMITTED', now() from public.services where reservation_id = '00000340-0001-4000-8000-000000000005';

update public.reservations set handover_place = 'Place-detail-' || right(code, 1) where code like 'T340-%';

-- =============================================================
-- 1. 길이·공백 제약
-- =============================================================
select pg_temp.denied($q$update public.reservations set handover_place = '   ' where id = '00000340-0001-4000-8000-000000000001'$q$, 'blank handover_place rejected');
select pg_temp.denied($q$update public.reservations set handover_place = repeat('a', 301) where id = '00000340-0001-4000-8000-000000000001'$q$, 'handover_place over 300 chars rejected');

-- 성인 인계가 아니면 INSERT 부터 거절한다 (check_violation 23514)
create function pg_temp.ins(p_code text, p_end text) returns void language sql as $$
  insert into public.reservations(code, customer_id, plan, patient_name, patient_birth, patient_gender, patient_phone,
    guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration,
    duration_minutes, depart_address, hospital_address, prepaid_amount, fee_rate, end_method, handover_place)
  values (p_code, '00000340-0000-4000-8000-000000000002', 'basic', 'Pat', '1950-05-05', 'female', '01077770000',
    'Guard', '01088880000', '자녀', 'Test', 'Test', current_date + 5, '10:00', '10:00', '2시간',
    120, 'Depart', 'Hospital', 40000, 0.2, p_end, 'Place-insert');
$$;
select pg_temp.ins('T340-ADULT', 'ADULT_HANDOVER');
do $$
declare v_end text; v_constraint text;
begin
  foreach v_end in array array['INDEPENDENT', null] loop
    begin
      perform pg_temp.ins('T340-REJECT', v_end);
      raise exception 'FAIL: handover_place accepted for end_method %', coalesce(v_end, 'null');
    exception when check_violation then   -- 23514
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'reservations_handover_place_check' then
        raise exception 'FAIL: unexpected constraint %', v_constraint;
      end if;
      raise notice 'PASS: handover_place rejected for end_method %', coalesce(v_end, 'null');
    end;
  end loop;
end $$;

-- =============================================================
-- 2. 관리자 상세 RPC 가 새 컬럼을 반환한다
-- =============================================================
select pg_temp.as_user('00000340-0000-4000-8000-000000000001', 'ADMIN');
set local role authenticated;
select pg_temp.assert((public.admin_get_direct_reservation('00000340-0001-4000-8000-000000000001')->'reservation'->>'handover_place') = 'Place-detail-1', 'admin detail returns handover_place');
reset role;

-- =============================================================
-- 3. 단계 2 RLS 경계
-- =============================================================
select pg_temp.as_user('00000340-0000-4000-8000-000000000011', 'PARTNER');
set local role authenticated;
select pg_temp.assert((select handover_place from public.reservations where id = '00000340-0001-4000-8000-000000000001') = 'Place-detail-1', 'assigned partner reads handover_place');
select pg_temp.assert((select count(*) from public.reservations where id in ('00000340-0001-4000-8000-000000000002', '00000340-0001-4000-8000-000000000003', '00000340-0001-4000-8000-000000000004', '00000340-0001-4000-8000-000000000005')) = 0, 'unassigned, pre-matching, expired and report-submitted rows are not readable');
reset role;
select pg_temp.as_user('00000340-0000-4000-8000-000000000012', 'PARTNER');
set local role authenticated;
select pg_temp.assert((select count(handover_place) from public.reservations) = 0, 'other partner reads no handover_place at all');

-- =============================================================
-- 4. 단계 1 RPC 미노출
-- =============================================================
select pg_temp.assert((select count(*) from public.partner_list_open_reservations()) >= 1, 'stage-1 list returns the pre-matching reservation');
select pg_temp.assert(not exists (
  select 1 from public.partner_list_open_reservations() t
   where to_jsonb(t) ? 'handover_place' or to_jsonb(t)::text like '%Place-detail%'), 'stage-1 list has no handover_place');
select pg_temp.assert(not exists (
  select 1 from public.partner_get_open_reservation('00000340-0001-4000-8000-000000000003') t
   where to_jsonb(t) ? 'handover_place' or to_jsonb(t)::text like '%Place-detail%'), 'stage-1 detail has no handover_place');
reset role;

-- =============================================================
-- 5. 보유기간 파기
-- =============================================================
select set_config('request.jwt.claims', '', true);
update public.reservations set personal_data_purged_at = now() where id = '00000340-0001-4000-8000-000000000004';
select pg_temp.assert((select handover_place from public.reservations where id = '00000340-0001-4000-8000-000000000004') is null, 'purge clears handover_place');
-- run_retention_purge 처럼 end_method 를 함께 비워도 제약에 걸리지 않는다
update public.reservations set end_method = null, handover_name = null, handover_relation = null, handover_phone = null,
    backup_handover_name = null, backup_handover_relation = null, backup_handover_phone = null, personal_data_purged_at = now()
  where id = '00000340-0001-4000-8000-000000000005';
select pg_temp.assert((select handover_place from public.reservations where id = '00000340-0001-4000-8000-000000000005') is null, 'purge that also clears end_method succeeds');
select pg_temp.assert((select handover_place from public.reservations where id = '00000340-0001-4000-8000-000000000001') = 'Place-detail-1', 'unpurged reservation keeps handover_place');

rollback;
