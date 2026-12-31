-- 루트 단독 정산·대체 재다운로드와 직원 2인 검증 유지 (#355). 전체를 begin/rollback 으로 감싼다.
begin;

create function pg_temp.assert(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'FAIL: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;
create function pg_temp.fails(p_sql text, p_state text, p_message text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state and sqlerrm = p_message then raise notice 'PASS: % (%)', p_label, sqlerrm; return; end if;
    raise exception 'FAIL: % — % %', p_label, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL: % — expected % %', p_label, p_state, p_message;
end $$;
-- n: 1 루트 · 2 직원 · 3 다른 직원 · 4 고객 · 5 파트너
create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('00000355-0000-4000-8000-00000000000' || n)::uuid;
$$;
create function pg_temp.as_admin(n int) returns void language sql as $$
  select set_config('request.jwt.claims',
    '{"sub":"'||pg_temp.uid(n)||'","role":"authenticated","aal":"aal2","app_metadata":{"role":"ADMIN","status":"ACTIVE"}}', true);
$$;
-- n번째 픽스처의 정산·배치 id
create function pg_temp.sid(n int) returns uuid language sql as $$
  select ('00000355-0000-4000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid;
$$;
create function pg_temp.bid(n int) returns uuid language sql security definer as $$
  select batch_id from public.transfer_batch_settlements where settlement_id = pg_temp.sid(n);
$$;
create function pg_temp.issue(n int, p_reason text default '테스트 이체 파일 발급') returns text language sql as $$
  select format('select * from public.admin_issue_transfer_file(%L, %L)', pg_temp.bid(n), p_reason);
$$;
create function pg_temp.complete(n int, p_status text default 'COMPLETED') returns text language sql as $$
  select format('select public.admin_record_transfer_result(%L, %L, %L, %L)',
    pg_temp.bid(n), p_status, '은행 결과 대조 355', '테스트 지급 결과 확인');
$$;
create function pg_temp.logged(p_action text, n int, p_actor int, p_reason text) returns boolean language sql as $$
  select exists (select 1 from public.access_logs
    where action = p_action and target_id = pg_temp.bid(n) and actor_id = pg_temp.uid(p_actor) and reason = p_reason);
$$;

insert into auth.users(id, email)
select pg_temp.uid(n), 'solo-' || n || '@example.invalid' from generate_series(1, 5) n;
insert into public.profiles(id, name, role, status, email)
select pg_temp.uid(n), 'Solo ' || n,
       (case when n <= 3 then 'ADMIN' when n = 4 then 'USER' else 'PARTNER' end)::public.user_role,
       'ACTIVE', 'solo-' || n || '@example.invalid'
  from generate_series(1, 5) n;
insert into public.admin_accounts(profile_id, duty) values
  (pg_temp.uid(1), '전체'), (pg_temp.uid(2), '운영'), (pg_temp.uid(3), '운영');
insert into public.partner_accounts(profile_id, login_id) values (pg_temp.uid(5), 'solo-partner-355');
insert into public.partner_payouts(partner_id, bank_code, bank_name, account_number, account_last4, holder_name)
values (pg_temp.uid(5), '004', '테스트은행', '123456789012', '9012', '테스트');

-- 결제 완료 + 서비스 완료 + 검토 대기 정산
do $$
declare n int; v_res uuid; v_sv uuid; v_pay uuid;
begin
  for n in 1..8 loop
    v_res := gen_random_uuid(); v_sv := gen_random_uuid(); v_pay := gen_random_uuid();
    insert into public.reservations(id, code, customer_id, plan, patient_name, patient_birth, patient_gender, patient_phone, guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration, duration_minutes, depart_address, hospital_address)
    values (v_res, 'TEST-355-' || n, pg_temp.uid(4), 'basic', 'Test', '1960-01-01', 'female', '01000000000', 'Test', '01000000000', 'self', 'Test', 'Test', '2099-01-01', '09:00', '09:00', '2시간', 120, 'Test', 'Test');
    insert into public.services(id, reservation_id, partner_id, status) values (v_sv, v_res, pg_temp.uid(5), 'COMPLETED');
    insert into public.payments(id, reservation_id, type, status, order_id, gross_amount, discount_amount, commission_amount, payout_amount)
    values (v_pay, v_res, 'BASE', 'PAID', 'TEST-355-' || n, 40000, 0, 0, 40000);
    insert into public.settlements(id, service_id, partner_id, payment_id, amount, fee, net)
    values (pg_temp.sid(n), v_sv, pg_temp.uid(5), v_pay, 40000, 0, 40000);
  end loop;
end $$;

-- 승인자·생성자를 정해 배치를 만든다.
create function pg_temp.batch(n int, p_approver int, p_creator int) returns void language plpgsql as $$
begin
  perform pg_temp.as_admin(p_approver);
  perform public.admin_approve_settlements(array[pg_temp.sid(n)], '테스트 정산 승인');
  perform pg_temp.as_admin(p_creator);
  perform public.admin_create_transfer_batch(array[pg_temp.sid(n)], '테스트 배치 생성');
end $$;

-- ---------- 1. 루트 1인 단독: 승인 → 배치 → 발급 → 지급 완료 ----------
select pg_temp.batch(1, 1, 1);
select pg_temp.as_admin(1);
set local role authenticated;
select pg_temp.assert((select count(*) from public.admin_issue_transfer_file(pg_temp.bid(1), '  루트 단독 발급 사유  ') where account_number = '123456789012') = 1, 'root issues own approved and created batch');
select public.admin_record_transfer_result(pg_temp.bid(1), 'COMPLETED', '은행 결과 대조 355', '루트 단독 지급 확인');
reset role;
select pg_temp.assert(pg_temp.logged('TRANSFER_FILE_DOWNLOAD', 1, 1, '[루트 단독] 루트 단독 발급 사유'), 'solo issue is marked');
select pg_temp.assert(pg_temp.logged('TRANSFER_RESULT_RECORD', 1, 1, '[루트 단독] COMPLETED / 은행 결과 대조 355 / 루트 단독 지급 확인'), 'solo completion is marked');
select pg_temp.assert((select status = 'PAID' from public.settlements where id = pg_temp.sid(1)), 'settlement paid');
select pg_temp.assert((select account_number is null from public.transfer_batch_items where batch_id = pg_temp.bid(1)), 'account number purged');
select pg_temp.assert((select reason = '루트 단독 지급 확인' from public.transfer_batch_results where batch_id = pg_temp.bid(1)), 'result reason keeps original text');

-- ---------- 2. 직원이 발급한 파일을 루트가 대체 재다운로드 ----------
select pg_temp.batch(2, 3, 3);
select pg_temp.as_admin(2);
set local role authenticated;
select pg_temp.assert((select issued_by_name is null and issued_at is null
  from public.admin_list_transfer_batches(500) where id = pg_temp.bid(2)), 'list has no issuer before issue');
select count(*) from public.admin_issue_transfer_file(pg_temp.bid(2), '직원 최초 발급');
select pg_temp.assert((select issued_by_name = 'Solo 2' and issued_at is not null
  from public.admin_list_transfer_batches(500) where id = pg_temp.bid(2)), 'list shows first issuer');
reset role;
-- 한 트랜잭션에서는 now() 가 같으므로, 재다운로드가 시각을 덮어쓰는지 보려고 과거로 옮긴다.
update public.transfer_batches set issued_at = now() - interval '1 day' where id = pg_temp.bid(2);
-- 루트의 대체 재다운로드
select pg_temp.as_admin(1);
set local role authenticated;
select pg_temp.fails(pg_temp.issue(2, '짧음'), '22023', 'invalid_reason', 'root substitute download needs reason');
select pg_temp.assert((select count(*) from public.admin_issue_transfer_file(pg_temp.bid(2), '담당자 부재로 대체 다운로드')) = 1, 'root re-downloads another issuer file');
reset role;
select pg_temp.assert(pg_temp.logged('TRANSFER_FILE_DOWNLOAD', 2, 2, '직원 최초 발급'), 'staff issue has no tag');
select pg_temp.assert(pg_temp.logged('TRANSFER_FILE_DOWNLOAD', 2, 1, '[루트 대체 재다운로드] 담당자 부재로 대체 다운로드'), 'substitute download is marked');
select pg_temp.assert((select issued_by = pg_temp.uid(2) from public.transfer_batches where id = pg_temp.bid(2)), 'original issuer is kept');
set local role authenticated;
select pg_temp.assert((select issued_by_name = 'Solo 2' and issued_at = now() - interval '1 day'
  from public.admin_list_transfer_batches(500) where id = pg_temp.bid(2)), 'list keeps first issuer and time after substitute download');
reset role;
select pg_temp.as_admin(2);
set local role authenticated;
select pg_temp.assert((select count(*) from public.admin_issue_transfer_file(pg_temp.bid(2), '직원 본인 재다운로드')) = 1, 'original issuer can re-download after root');
-- 루트가 승인·생성에 관여하지 않은 지급 완료는 표시가 없다.
reset role;
select pg_temp.as_admin(1);
set local role authenticated;
select public.admin_record_transfer_result(pg_temp.bid(2), 'COMPLETED', '은행 결과 대조 355', '일반 지급 확인');
reset role;
select pg_temp.assert(pg_temp.logged('TRANSFER_RESULT_RECORD', 2, 1, 'COMPLETED / 은행 결과 대조 355 / 일반 지급 확인'), 'independent completion has no tag');

-- ---------- 3. 직원의 2인 검증 유지 ----------
select pg_temp.batch(3, 2, 2);  -- 본인 승인·생성
select pg_temp.batch(4, 2, 1);  -- 본인 승인만
select pg_temp.batch(5, 1, 2);  -- 본인 생성만
select pg_temp.batch(6, 1, 1);  -- 직원 3 이 발급, 직원 2 는 무관
select pg_temp.as_admin(3);
set local role authenticated;
select count(*) from public.admin_issue_transfer_file(pg_temp.bid(4), '다른 직원 발급');
select count(*) from public.admin_issue_transfer_file(pg_temp.bid(6), '다른 직원 발급');
reset role;
select pg_temp.as_admin(2);
set local role authenticated;
select pg_temp.fails(pg_temp.issue(3), '42501', 'independent_approver_required', 'staff cannot issue own approved and created batch');
select pg_temp.fails(pg_temp.issue(5), '42501', 'second_admin_required', 'staff cannot issue own created batch');
select pg_temp.fails(pg_temp.issue(4), '42501', 'independent_approver_required', 'staff cannot issue own approved batch');
select pg_temp.fails(pg_temp.complete(4), '42501', 'independent_approver_required', 'staff cannot complete own approved batch');
select pg_temp.fails(pg_temp.issue(6), '42501', 'issuer_mismatch', 'staff cannot re-download another issuer file');
reset role;

-- ---------- 4. 루트도 승인 이력 없는 정산과 종료 배치는 차단 ----------
update public.settlements set approved_by = null where id = pg_temp.sid(6);
select pg_temp.as_admin(1);
set local role authenticated;
select pg_temp.fails(pg_temp.issue(6), '42501', 'independent_approver_required', 'root cannot issue unknown approver');
select pg_temp.fails(pg_temp.complete(6), '42501', 'independent_approver_required', 'root cannot complete unknown approver');
-- 1번은 COMPLETED, 7번은 CANCELLED
select pg_temp.fails(pg_temp.issue(1), '23514', 'batch_not_issuable', 'root cannot download completed batch');
reset role;
select pg_temp.batch(7, 1, 1);
select pg_temp.as_admin(1);
select set_config('test.cancelled', pg_temp.bid(7)::text, true);
set local role authenticated;
select public.admin_record_transfer_result(current_setting('test.cancelled')::uuid, 'CANCELLED', '은행 결과 대조 355', '전건 미지급 취소');
select pg_temp.fails(format('select * from public.admin_issue_transfer_file(%L, %L)', current_setting('test.cancelled'), '취소 배치 발급 시도'), '23514', 'batch_not_issuable', 'root cannot download cancelled batch');
select pg_temp.fails(format('select public.admin_record_transfer_result(%L, %L, %L, %L)', current_setting('test.cancelled'), 'COMPLETED', '은행 결과 대조 355', '취소 배치 완료 시도'), '23514', 'batch_not_recordable', 'root cannot complete cancelled batch');
reset role;
select pg_temp.assert(not exists(select 1 from public.access_logs where action = 'TRANSFER_RESULT_RECORD'
  and target_id = current_setting('test.cancelled')::uuid and reason like '[루트%'), 'cancellation has no tag');

-- ---------- 5. 대체 재다운로드와 단독 처리가 겹치면 표시를 둘 다 남긴다 ----------
select pg_temp.batch(8, 1, 1);  -- 루트가 승인·생성, 직원이 최초 발급
select pg_temp.as_admin(2);
set local role authenticated;
select count(*) from public.admin_issue_transfer_file(pg_temp.bid(8), '직원 최초 발급');
reset role;
select pg_temp.as_admin(1);
set local role authenticated;
select count(*) from public.admin_issue_transfer_file(pg_temp.bid(8), '루트 승인 배치 대체 다운로드');
reset role;
select pg_temp.assert(pg_temp.logged('TRANSFER_FILE_DOWNLOAD', 8, 1, '[루트 대체 재다운로드] [루트 단독] 루트 승인 배치 대체 다운로드'), 'substitute and solo marks are both kept');

-- ---------- 6. 입력 사유는 시스템 표시를 흉내 낼 수 없다 ----------
select pg_temp.as_admin(2);
set local role authenticated;
select pg_temp.fails(pg_temp.issue(8, '[루트 단독] 위장 사유'), '22023', 'invalid_reason', 'reason cannot start with the root mark');
select pg_temp.fails(pg_temp.issue(8, E'  \n[루트 대체 재다운로드] 위장 사유'), '22023', 'invalid_reason', 'leading whitespace does not bypass');
reset role;

-- ---------- 7. 내부 함수는 직접 호출할 수 없다 ----------
select pg_temp.assert(not has_function_privilege('authenticated', 'public.admin_issue_transfer_file_before_approver_guard(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.admin_record_transfer_result_before_approver_guard(uuid,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_issue_transfer_file(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_record_transfer_result(uuid,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_list_transfer_batches(integer)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_list_transfer_batches(integer)', 'execute'), 'function grants unchanged');

rollback;
