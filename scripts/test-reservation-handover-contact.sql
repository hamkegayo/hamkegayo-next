-- 인계자·대체 인계자 저장 제약 (#342) — reservations_handover_contact_check
--   · 성인 인계(ADULT_HANDOVER)가 아니면 6개 컬럼 중 하나라도 값이 있는 INSERT·UPDATE 를 거절한다.
--   · 성인 인계 예약과 값이 없는 독립 귀가 예약은 그대로 저장된다.
--   · 실제 파기 함수(run_retention_purge)가 제약에 걸리지 않는다.
begin;

create function pg_temp.assert(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAIL: %', p_msg; end if;
  raise notice 'PASS: %', p_msg;
end $$;
-- 다른 제약이 아니라 이 제약이 거절했는지까지 확인한다 (check_violation 23514)
create function pg_temp.rejected(p_sql text, p_msg text) returns void language plpgsql as $$
declare v_constraint text;
begin
  begin
    execute p_sql;
  exception when check_violation then
    get stacked diagnostics v_constraint = constraint_name;
    perform pg_temp.assert(v_constraint = 'reservations_handover_contact_check', p_msg);
    return;
  end;
  raise exception 'FAIL: accepted — %', p_msg;
end $$;

insert into auth.users(id, email) values ('00000342-0000-4000-8000-000000000001', 'hc-cust@example.invalid');
insert into public.profiles(id, name, role, status) values
  ('00000342-0000-4000-8000-000000000001', 'HC Cust', 'USER', 'ACTIVE');

create function pg_temp.ins(p_code text, p_end text) returns void language sql as $$
  insert into public.reservations(code, customer_id, plan, patient_name, patient_birth, patient_gender, patient_phone,
    guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration,
    duration_minutes, depart_address, hospital_address, prepaid_amount, fee_rate, end_method)
  values (p_code, '00000342-0000-4000-8000-000000000001', 'basic', 'Pat', '1950-05-05', 'female', '01077770000',
    'Guard', '01088880000', '자녀', 'Test', 'Test', current_date + 5, '10:00', '10:00', '2시간',
    120, 'Depart', 'Hospital', 40000, 0.2, p_end);
$$;
select pg_temp.ins('T342-ADULT', 'ADULT_HANDOVER');
select pg_temp.ins('T342-INDEP', 'INDEPENDENT');
select pg_temp.ins('T342-NULL', null);
select pg_temp.assert((select count(*) from public.reservations where code like 'T342-%') = 3, 'reservations without handover contacts are saved');

-- 6개 컬럼 각각 — 성인 인계는 저장, 독립 귀가·미기재는 거절
do $$
declare v_col text; v_code text;
begin
  foreach v_col in array array['handover_name','handover_relation','handover_phone',
                               'backup_handover_name','backup_handover_relation','backup_handover_phone'] loop
    execute format('update public.reservations set %I = %L where code = %L', v_col, 'Value', 'T342-ADULT');
    foreach v_code in array array['T342-INDEP','T342-NULL'] loop
      perform pg_temp.rejected(
        format('update public.reservations set %I = %L where code = %L', v_col, 'Value', v_code),
        format('%s rejected on %s', v_col, v_code));
    end loop;
  end loop;
end $$;
select pg_temp.assert((select num_nonnulls(handover_name, handover_relation, handover_phone,
    backup_handover_name, backup_handover_relation, backup_handover_phone) = 6
  from public.reservations where code = 'T342-ADULT'), 'adult handover keeps all six contact columns');

-- INSERT 경로
select pg_temp.rejected(format(
  'insert into public.reservations(code, customer_id, prepaid_amount, fee_rate, end_method, handover_name) values (%L, %L, 40000, 0.2, %s, %L)',
  'T342-REJECT', '00000342-0000-4000-8000-000000000001', v, 'Value'), 'insert rejected for end_method ' || v)
from unnest(array['''INDEPENDENT''', 'null']) v;

-- 인계자 값을 남긴 채 독립 귀가로 바꿀 수 없고, 함께 비우면 바꿀 수 있다
select pg_temp.rejected($q$update public.reservations set end_method = 'INDEPENDENT' where code = 'T342-ADULT'$q$,
  'switching to INDEPENDENT with contacts left is rejected');
savepoint before_switch;
update public.reservations set end_method = 'INDEPENDENT', handover_name = null, handover_relation = null, handover_phone = null,
    backup_handover_name = null, backup_handover_relation = null, backup_handover_phone = null
  where code = 'T342-ADULT';
select pg_temp.assert((select end_method from public.reservations where code = 'T342-ADULT') = 'INDEPENDENT', 'switching with contacts cleared succeeds');
rollback to savepoint before_switch;

-- 실제 3년 파기 함수가 제약에 막히지 않고 6개 컬럼을 비운다
update public.reservations set status = 'CANCELLED'::public.reservation_status, cancelled_at = now() - interval '4 years'
  where code = 'T342-ADULT';
select public.run_retention_purge();
select pg_temp.assert((select personal_data_purged_at is not null and end_method is null
    and num_nonnulls(handover_name, handover_relation, handover_phone,
      backup_handover_name, backup_handover_relation, backup_handover_phone) = 0
  from public.reservations where code = 'T342-ADULT'), 'retention purge clears contacts and end_method together');

rollback;
