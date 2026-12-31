-- 관리자 2계층(전체=루트, 운영=직원)과 루트 보호 (#353). 전체를 begin/rollback 으로 감싼다.
begin;

create function pg_temp.assert(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'FAIL: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;
create function pg_temp.fails(p_sql text, p_state text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state then raise notice 'PASS: % (%)', p_label, sqlerrm; return; end if;
    raise exception 'FAIL: % — % %', p_label, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL: % — expected %', p_label, p_state;
end $$;
create function pg_temp.as_admin(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims',
    '{"sub":"'||p_id||'","role":"authenticated","aal":"aal2","app_metadata":{"role":"ADMIN","status":"ACTIVE"}}', true);
$$;

-- 1 루트 · 2 직원 · 3 두 번째 루트 · 4 일반 이용자 · 5 파트너 가입용 · 6 관리자 발급용
insert into auth.users(id, email)
select ('00000353-0000-4000-8000-00000000000' || n)::uuid, 'tier-' || n || '@example.invalid'
  from generate_series(1, 6) n;
insert into public.profiles(id, name, role, status, email) values
  ('00000353-0000-4000-8000-000000000001', 'Root', 'ADMIN', 'ACTIVE', 'tier-1@example.invalid'),
  ('00000353-0000-4000-8000-000000000002', 'Staff', 'ADMIN', 'ACTIVE', 'tier-2@example.invalid'),
  ('00000353-0000-4000-8000-000000000003', 'Root Two', 'ADMIN', 'ACTIVE', 'tier-3@example.invalid'),
  ('00000353-0000-4000-8000-000000000004', 'Member', 'USER', 'ACTIVE', 'tier-4@example.invalid'),
  ('00000353-0000-4000-8000-000000000006', 'New Staff', 'USER', 'ACTIVE', 'tier-6@example.invalid');
insert into public.admin_accounts(profile_id, duty) values
  ('00000353-0000-4000-8000-000000000001', '전체'),
  ('00000353-0000-4000-8000-000000000002', '운영'),
  ('00000353-0000-4000-8000-000000000003', '전체');

-- ---------- CHECK 제약 ----------
select pg_temp.fails($q$update public.admin_accounts set duty='심사' where profile_id='00000353-0000-4000-8000-000000000002'$q$, '23514', 'legacy duty rejected');
select pg_temp.fails($q$update public.admin_accounts set duty=null where profile_id='00000353-0000-4000-8000-000000000002'$q$, '23514', 'null duty rejected');

-- ---------- 직원: 관리자 관리는 전부 42501 ----------
select pg_temp.as_admin('00000353-0000-4000-8000-000000000002');
set local role authenticated;
select pg_temp.assert(not public.can_manage_admins(), 'staff cannot manage admins');
select pg_temp.fails($q$select public.admin_grant_role('00000353-0000-4000-8000-000000000006','운영','직원의 발급 시도')$q$, '42501', 'staff cannot issue admin');
select pg_temp.fails($q$select * from public.admin_list_admin_accounts()$q$, '42501', 'staff cannot list admins');
select pg_temp.fails($q$select * from public.admin_list_role_grants()$q$, '42501', 'staff cannot list history');
select pg_temp.fails($q$select public.admin_revoke_role('00000353-0000-4000-8000-000000000001','직원의 말소 시도')$q$, '42501', 'staff cannot revoke');
select pg_temp.fails($q$select public.admin_set_account_status('00000353-0000-4000-8000-000000000001','SUSPENDED','직원의 정지 시도')$q$, '42501', 'staff cannot suspend admin');
select pg_temp.fails($q$select public.admin_set_account_status('00000353-0000-4000-8000-000000000003','ACTIVE','직원의 해제 시도')$q$, '42501', 'staff cannot restore admin');
select pg_temp.fails($q$select public.admin_authorize_password_reissue('00000353-0000-4000-8000-000000000001','직원의 재발급 시도')$q$, '42501', 'staff cannot reissue password');
select pg_temp.assert((select count(*) from public.admin_accounts) = 1, 'staff reads only own admin row');
select pg_temp.assert((select count(*) from public.admin_role_grants) = 0, 'staff cannot read grant history table');

-- ---------- 직원: 운영 업무는 전부 가능 ----------
select pg_temp.assert(public.can_issue_accounts() and public.can_review_qualifications()
  and public.can_manage_settlements() and public.can_manage_reservations()
  and public.can_manage_opening_event(), 'staff has every operational permission');
select public.admin_register_partner_account('00000353-0000-4000-8000-000000000005', 'tier-partner-353', '직원의 파트너 발급');
select public.admin_review_publication_queue('직원의 후기 공개 확인');
select count(*) from public.admin_list_settlements();
select count(*) from public.admin_list_waiting_reservations();
select public.admin_opening_event();
select count(*) from public.admin_list_service_exceptions();
select count(*) from public.admin_find_member_for_withdrawal('tier-4@example.invalid');
select public.admin_payment_incident_summary();
select public.admin_social_unlink_summary();
select public.admin_set_account_status('00000353-0000-4000-8000-000000000004','SUSPENDED','이용자 계정 정지 확인');
reset role;
select pg_temp.assert((select status = 'SUSPENDED' from public.profiles where id='00000353-0000-4000-8000-000000000004'), 'staff can still suspend a member');
select pg_temp.assert(exists(select 1 from public.partner_accounts where login_id='tier-partner-353'), 'staff issued partner account');

-- ---------- 루트 ----------
select pg_temp.as_admin('00000353-0000-4000-8000-000000000001');
insert into auth.sessions(id, user_id) values (gen_random_uuid(), '00000353-0000-4000-8000-000000000002');
set local role authenticated;
select pg_temp.fails($q$select public.admin_grant_role('00000353-0000-4000-8000-000000000006','전체','루트 발급 시도')$q$, '42501', 'root duty cannot be issued');
select public.admin_grant_role('00000353-0000-4000-8000-000000000006','운영','신규 직원 발급');
select pg_temp.assert((select count(*) from public.admin_list_admin_accounts()
  where profile_id::text like '00000353-%') = 4, 'root lists admins');
select pg_temp.fails($q$select public.admin_revoke_role('00000353-0000-4000-8000-000000000001','자기 말소 시도')$q$, '42501', 'root cannot revoke self');
select pg_temp.fails($q$select public.admin_set_account_status('00000353-0000-4000-8000-000000000001','SUSPENDED','자기 정지 시도')$q$, '42501', 'root cannot suspend self');
select pg_temp.fails($q$select public.admin_revoke_role('00000353-0000-4000-8000-000000000002','짧음')$q$, '22023', 'revoke needs reason');
select pg_temp.fails($q$select public.admin_set_account_status('00000353-0000-4000-8000-000000000002','SUSPENDED',null)$q$, '22023', 'status change needs reason');
select pg_temp.fails($q$select public.admin_set_account_status('00000353-0000-4000-8000-000000000002','WITHDRAWN','허용되지 않는 상태')$q$, '22023', 'admin status limited');
select public.admin_set_account_status('00000353-0000-4000-8000-000000000002','SUSPENDED','직원 계정 정지');
reset role;
select pg_temp.assert(not exists(select 1 from auth.sessions where user_id='00000353-0000-4000-8000-000000000002'), 'suspend ends sessions');

-- 정지 전에 받은 토큰(클레임은 ACTIVE)으로는 아무것도 읽지 못한다.
select pg_temp.as_admin('00000353-0000-4000-8000-000000000002');
set local role authenticated;
select pg_temp.assert(not public.is_admin(), 'suspended token is not admin');
select pg_temp.assert(not exists(select 1 from public.profiles where id <> '00000353-0000-4000-8000-000000000002'), 'suspended token reads no profiles');
select pg_temp.fails($q$select * from public.admin_list_reservations()$q$, '42501', 'suspended token cannot list reservations');
select pg_temp.fails($q$select * from public.admin_get_reservation(gen_random_uuid(), '정지 후 열람 시도')$q$, '42501', 'suspended token cannot read reservation');
reset role;
select pg_temp.as_admin('00000353-0000-4000-8000-000000000001');

set local role authenticated;
select public.admin_set_account_status('00000353-0000-4000-8000-000000000002','ACTIVE','직원 정지 해제');
select public.admin_authorize_password_reissue('00000353-0000-4000-8000-000000000002','직원 비밀번호 분실');
reset role;
insert into auth.sessions(id, user_id) values (gen_random_uuid(), '00000353-0000-4000-8000-000000000003');
set local role authenticated;
select public.admin_revoke_role('00000353-0000-4000-8000-000000000003','두 번째 루트 말소');
select pg_temp.assert((select count(*) from public.admin_list_role_grants(200)
  where target_email like 'tier-%' and action in ('GRANT','SUSPEND','RESTORE','REISSUE','REVOKE')) >= 5, 'history has every action');
reset role;
select pg_temp.assert(not exists(select 1 from auth.sessions where user_id='00000353-0000-4000-8000-000000000003'), 'revoke ends sessions');
select pg_temp.assert((select role = 'USER' and status = 'SUSPENDED' from public.profiles where id='00000353-0000-4000-8000-000000000003'), 'revoked root becomes suspended user');
select pg_temp.assert((select banned_until > now() + interval '99 years' from auth.users where id='00000353-0000-4000-8000-000000000003'), 'revoked account is banned from sign-in');

-- 말소된 계정은 role 이 USER 여도 직원이 상태를 바꾸지 못한다.
select pg_temp.as_admin('00000353-0000-4000-8000-000000000002');
set local role authenticated;
select pg_temp.fails($q$select public.admin_set_account_status('00000353-0000-4000-8000-000000000003','ACTIVE','직원의 말소 계정 복구 시도')$q$, '42501', 'staff cannot reactivate revoked admin');
reset role;
select pg_temp.assert((select status = 'SUSPENDED' from public.profiles where id='00000353-0000-4000-8000-000000000003'), 'revoked account stays suspended');
select pg_temp.as_admin('00000353-0000-4000-8000-000000000001');
set local role authenticated;
select public.admin_set_account_status('00000353-0000-4000-8000-000000000003','SUSPENDED','루트의 말소 계정 상태 확인');
reset role;

-- 말소 전에 받은 토큰으로는 아무것도 읽지 못한다.
select pg_temp.as_admin('00000353-0000-4000-8000-000000000003');
set local role authenticated;
select pg_temp.assert(not public.is_admin(), 'revoked token is not admin');
select pg_temp.assert(not exists(select 1 from public.profiles where id <> '00000353-0000-4000-8000-000000000003'), 'revoked token reads no profiles');
select pg_temp.assert(not exists(select 1 from public.access_logs), 'revoked token reads no access logs');
select pg_temp.fails($q$select * from public.admin_list_reservations()$q$, '42501', 'revoked token cannot list reservations');
select pg_temp.fails($q$select * from public.admin_get_reservation(gen_random_uuid(), '말소 후 열람 시도')$q$, '42501', 'revoked token cannot read reservation');
reset role;

-- 끊긴 세션의 토큰은 정지를 풀어도 되살아나지 않는다.
insert into auth.sessions(id, user_id) values
  ('00000353-0000-4000-8000-0000000000aa', '00000353-0000-4000-8000-000000000002');
create function pg_temp.as_session(p_session text) returns void language sql as $$
  select set_config('request.jwt.claims',
    '{"sub":"00000353-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2","session_id":"'||p_session||'","app_metadata":{"role":"ADMIN","status":"ACTIVE"}}', true);
$$;
select pg_temp.as_session('00000353-0000-4000-8000-0000000000aa');
select pg_temp.assert(public.is_admin() and public.is_admin_live(), 'live session token works');
select pg_temp.as_session('00000353-0000-4000-8000-0000000000bb');
select pg_temp.assert(not public.is_admin() and not public.is_admin_live(), 'ended session token is rejected');

-- 직원은 타인의 관리자 프로필과 관리자 관리 기록을 직접 읽지 못한다.
select pg_temp.as_admin('00000353-0000-4000-8000-000000000002');
set local role authenticated;
select pg_temp.assert((select count(*) from public.profiles where role = 'ADMIN') = 1, 'staff reads only own admin profile');
select pg_temp.assert(exists(select 1 from public.profiles where id = '00000353-0000-4000-8000-000000000004'), 'staff still reads members');
select pg_temp.assert(not exists(select 1 from public.access_logs
  where actor_id <> '00000353-0000-4000-8000-000000000002'
    and (action in ('ADMIN_GRANT','ADMIN_REVOKE','ADMIN_PASSWORD_REISSUE','ADMIN_ACCOUNT_LIST','ADMIN_ROLE_HISTORY_LIST')
      or action = 'ACCOUNT_STATUS' and subject_id in (
        '00000353-0000-4000-8000-000000000002', '00000353-0000-4000-8000-000000000003'))), 'staff cannot read admin management logs');
reset role;
select pg_temp.as_admin('00000353-0000-4000-8000-000000000001');
set local role authenticated;
select pg_temp.assert((select count(*) from public.access_logs where action in ('ADMIN_GRANT','ADMIN_REVOKE','ADMIN_PASSWORD_REISSUE')
  and actor_id = '00000353-0000-4000-8000-000000000001') >= 3, 'root reads admin management logs');
select pg_temp.assert(exists(select 1 from public.admin_list_role_grants(200) where target_email = 'tier-3@example.invalid' and action = 'REVOKE'), 'history keeps revoked admin');
select pg_temp.assert(not exists(select 1 from public.admin_list_role_grants(200) where target_email = 'tier-4@example.invalid'), 'history excludes member suspension');
reset role;

-- 말소된 루트의 남은 토큰으로는 남은 루트를 말소·정지할 수 없다.
select pg_temp.as_admin('00000353-0000-4000-8000-000000000003');
set local role authenticated;
select pg_temp.fails($q$select public.admin_revoke_role('00000353-0000-4000-8000-000000000001','말소된 루트의 시도')$q$, '42501', 'revoked root cannot revoke');
select pg_temp.fails($q$select public.admin_set_account_status('00000353-0000-4000-8000-000000000001','SUSPENDED','말소된 루트의 시도')$q$, '42501', 'revoked root cannot suspend');
reset role;

rollback;
