-- #326: 대리 예약 보호자 동의 체크(GUARDIAN_CHECK) / 불변성 / 레거시 기록 보존 / 파트너 노출 테스트
-- 처리방침 제10조 ②·④. 트랜잭션 안의 전용 fixture만 사용하고 모두 롤백한다.
begin;

create function pg_temp.assert(ok boolean, label text) returns void
language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'FAIL: %', label;
  end if;
  raise notice 'PASS: %', label;
end $$;

create function pg_temp.expect_sqlstate(sql text, expected_state text, label text) returns void
language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute sql;
  exception when others then
    v_state := sqlstate;
    if v_state = expected_state then
      raise notice 'PASS: % (sqlstate=%)', label, v_state;
      return;
    end if;
    raise exception 'FAIL: % — expected %, got % (%)', label, expected_state, v_state, sqlerrm;
  end;
  raise exception 'FAIL: % — expected %, but succeeded', label, expected_state;
end $$;

-- 예약 INSERT 헬퍼 (호출한 역할 권한으로 실행되어 트리거가 그대로 적용된다)
create function pg_temp.ins(
  p_id uuid, p_code text, p_relation text, p_mode text, p_status text,
  p_reason_code text default null, p_reason_detail text default null,
  p_share boolean default false, p_requested timestamptz default null,
  p_confirmed timestamptz default null, p_authority_version text default null,
  p_health_at timestamptz default null, p_health_version text default null
) returns void
language plpgsql as $$
begin
  insert into public.reservations (
    id, code, customer_id, plan,
    patient_name, patient_birth, patient_gender, patient_phone,
    guardian_name, guardian_phone, relation,
    treatment, purpose,
    use_date, arrive_time, reserve_time, duration, duration_minutes,
    depart_address, hospital_name, hospital_address,
    mobility_status, cognitive_status, share_medical_info,
    pre_matching_health_consented_at, pre_matching_health_consent_version,
    user_consent_mode, user_consent_status,
    user_consent_requested_at, user_consent_confirmed_at,
    proxy_reason_code, proxy_reason_detail, proxy_authority_confirmed_at, proxy_authority_version
  ) values (
    p_id, p_code, '00000306-0000-4000-8000-000000000001', 'basic',
    '이용자306', '1950-01-01', 'female', '010-1111-2222',
    '보호자', '010-3333-4444', p_relation,
    '내과', '정기검진',
    '2026-12-30', '09:00', '10:00', '2시간', 120,
    '서울특별시 강남구 역삼동 1-1', '테스트병원', '서울특별시 서초구 반포대로 58',
    '부축 필요', '의사소통 원활', p_share,
    p_health_at, p_health_version,
    p_mode, p_status,
    p_requested, p_confirmed,
    p_reason_code, p_reason_detail,
    case when p_mode = 'GUARDIAN_PROXY' then p_confirmed else null end,
    p_authority_version
  );
end $$;

grant execute on function
  pg_temp.assert(boolean, text),
  pg_temp.expect_sqlstate(text, text, text),
  pg_temp.ins(uuid, text, text, text, text, text, text, boolean, timestamptz, timestamptz, text, timestamptz, text)
to anon, authenticated, service_role;

insert into auth.users (id, email) values
  ('00000306-0000-4000-8000-000000000001', 'customer-306@example.invalid'),
  ('00000306-0000-4000-8000-000000000002', 'partner-306@example.invalid'),
  ('00000306-0000-4000-8000-000000000003', 'other-306@example.invalid');

insert into public.profiles (id, name, role, status) values
  ('00000306-0000-4000-8000-000000000001', 'Customer 306', 'USER', 'ACTIVE'),
  ('00000306-0000-4000-8000-000000000002', 'Partner 306', 'PARTNER', 'ACTIVE'),
  ('00000306-0000-4000-8000-000000000003', 'Other 306', 'USER', 'ACTIVE');

insert into public.partner_accounts (profile_id, login_id) values
  ('00000306-0000-4000-8000-000000000002', 'partner-306');

-- =============================================================
-- Case 1: 체크 제약 정합성 (postgres 권한 시드)
-- =============================================================
select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000a1', 'T326-BADSELF', '본인', 'SELF', 'PENDING_USER')$q$,
  '23514', 'SELF 인데 PENDING_USER 상태는 체크 제약 거부');

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000a2', 'T326-GC-NOVER', '자녀', 'GUARDIAN_CHECK', 'CONFIRMED',
       null, null, false, null, now(), null)$q$,
  '23514', 'GUARDIAN_CHECK 인데 처리방침 버전이 없으면 체크 제약 거부');

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000a3', 'T326-GC-REASON', '자녀', 'GUARDIAN_CHECK', 'CONFIRMED',
       'LACKS_CAPACITY', null, false, null, now(), '2026-09-06')$q$,
  '23514', 'GUARDIAN_CHECK 에 대리 사유 코드가 있으면 체크 제약 거부');

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000a4', 'T326-GC-PENDING', '자녀', 'GUARDIAN_CHECK', 'PENDING_USER',
       null, null, false, null, null, '2026-09-06')$q$,
  '23514', 'GUARDIAN_CHECK 인데 PENDING_USER 상태는 체크 제약 거부');

-- 레거시 기록(#306)은 postgres 권한으로 그대로 보존된다
select pg_temp.ins('00000306-0000-4000-8000-0000000000f1', 'T306-LEGACY-DIRECT', '자녀', 'USER_DIRECT', 'PENDING_USER',
  null, null, false, now());
select pg_temp.ins('00000306-0000-4000-8000-0000000000f2', 'T306-LEGACY-PROXY', '자녀', 'GUARDIAN_PROXY', 'CONFIRMED',
  'LACKS_CAPACITY', '치매로 의사능력이 제한되어 직접 동의가 어렵습니다.', false, null, now(), '2026-09-06');
select pg_temp.assert(
  (select count(*) = 2 from public.reservations
    where id in ('00000306-0000-4000-8000-0000000000f1', '00000306-0000-4000-8000-0000000000f2')),
  '레거시 USER_DIRECT·GUARDIAN_PROXY 행은 체크 제약을 통과해 보존됨');

-- 이미 USER_CONSENT_EXPIRED 로 취소된 예약 보존
update public.reservations
   set status = 'CANCELLED', cancel_reason = 'USER_CONSENT_EXPIRED', cancelled_at = now()
 where id = '00000306-0000-4000-8000-0000000000f1';
select pg_temp.assert(
  (select cancel_reason = 'USER_CONSENT_EXPIRED' from public.reservations
    where id = '00000306-0000-4000-8000-0000000000f1'),
  'USER_CONSENT_EXPIRED 취소 사유는 계속 허용됨(기존 행 보존)');

-- =============================================================
-- Case 2: 고객(authenticated) INSERT 위조 차단 · 서버 시각 강제
-- =============================================================
select set_config('request.jwt.claims',
  '{"sub":"00000306-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000b1', 'T326-SELF-PROXYREL', '자녀', 'SELF', 'NOT_REQUIRED')$q$,
  '23514', '본인이 아닌 관계를 SELF 로 등록할 수 없음');

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000b2', 'T326-GC-SELFREL', '본인', 'GUARDIAN_CHECK', 'CONFIRMED',
       null, null, false, null, null, '2026-09-06')$q$,
  '23514', '본인 관계에는 GUARDIAN_CHECK 를 쓸 수 없음');

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000b3', 'T326-NEW-DIRECT', '자녀', 'USER_DIRECT', 'PENDING_USER')$q$,
  '42501', '신규 USER_DIRECT INSERT 는 차단됨');

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000b4', 'T326-NEW-PROXY', '자녀', 'GUARDIAN_PROXY', 'CONFIRMED',
       'LACKS_CAPACITY', '충분히 긴 대리 사유 상세 설명', false, null, now(), '2026-09-06')$q$,
  '42501', '신규 GUARDIAN_PROXY INSERT 는 차단됨');

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000b5', 'T326-GC-PENDING', '자녀', 'GUARDIAN_CHECK', 'PENDING_USER',
       null, null, false, null, null, '2026-09-06')$q$,
  '42501', 'GUARDIAN_CHECK 를 PENDING_USER 로 위조 INSERT 불가');

select pg_temp.expect_sqlstate(
  $q$select pg_temp.ins('00000306-0000-4000-8000-0000000000b6', 'T326-GC-BADVER', '자녀', 'GUARDIAN_CHECK', 'CONFIRMED',
       null, null, false, null, null, 'v1')$q$,
  '42501', 'GUARDIAN_CHECK 의 처리방침 버전 형식이 틀리면 거부');

-- 정상: 보호자 확인 체크 (시각 서버 강제, 사유·서약 비움, share_medical_info 는 보호자 선택값 유지)
select pg_temp.ins('00000306-0000-4000-8000-0000000000c1', 'T326-GC', '자녀', 'GUARDIAN_CHECK', 'CONFIRMED',
  'LACKS_CAPACITY', '무시되어야 하는 사유 상세 설명', true,
  '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z', '2026-09-06', now(), '2026-09-06');
select pg_temp.assert(
  (select user_consent_confirmed_at = now() and user_consent_requested_at is null
          and proxy_reason_code is null and proxy_reason_detail is null
          and proxy_authority_confirmed_at is null
          and proxy_authority_version = '2026-09-06'
          and share_medical_info = true
     from public.reservations where id = '00000306-0000-4000-8000-0000000000c1'),
  'GUARDIAN_CHECK 확정 시각은 서버 now() 로 강제, 사유·서약은 비워지고 share_medical_info 는 보호자 선택값 유지');

select pg_temp.ins('00000306-0000-4000-8000-0000000000c2', 'T326-GC-NOSHARE', '자녀', 'GUARDIAN_CHECK', 'CONFIRMED',
  null, null, false, null, null, '2026-09-06', now(), '2026-09-06');
select pg_temp.assert(
  (select share_medical_info = false from public.reservations where id = '00000306-0000-4000-8000-0000000000c2'),
  'GUARDIAN_CHECK 에서 share_medical_info=false 선택도 그대로 저장');

-- 본인 예약
select pg_temp.ins('00000306-0000-4000-8000-0000000000c3', 'T326-SELFRES', '본인', 'SELF', 'NOT_REQUIRED');
select pg_temp.assert(
  (select user_consent_status = 'NOT_REQUIRED' from public.reservations
    where id = '00000306-0000-4000-8000-0000000000c3'),
  '본인 예약은 기존 흐름 그대로 NOT_REQUIRED');

-- 사후 변경 불가
select pg_temp.expect_sqlstate(
  $q$update public.reservations set user_consent_confirmed_at = now() + interval '1 day'
      where id = '00000306-0000-4000-8000-0000000000c1'$q$,
  '42501', '고객이 동의 확정 시각을 사후 변경 불가');
select pg_temp.expect_sqlstate(
  $q$update public.reservations set user_consent_mode = 'SELF', user_consent_status = 'NOT_REQUIRED'
      where id = '00000306-0000-4000-8000-0000000000c1'$q$,
  '42501', '고객이 동의 모드를 사후 변경 불가');
select pg_temp.expect_sqlstate(
  $q$update public.reservations set proxy_authority_version = '2000-01-01'
      where id = '00000306-0000-4000-8000-0000000000c1'$q$,
  '42501', '고객이 처리방침 버전 기록을 사후 변경 불가');
select pg_temp.expect_sqlstate(
  $q$update public.reservations set user_consent_channel = 'SMS'
      where id = '00000306-0000-4000-8000-0000000000c1'$q$,
  '42501', '고객이 user_consent_channel 을 UPDATE 불가');

-- 제10조 ④: GUARDIAN_CHECK 는 보호자(예약자)가 share_medical_info 를 바꿀 수 있다
update public.reservations set share_medical_info = false
 where id = '00000306-0000-4000-8000-0000000000c1';
select pg_temp.assert(
  (select share_medical_info = false from public.reservations where id = '00000306-0000-4000-8000-0000000000c1'),
  'GUARDIAN_CHECK 예약은 보호자가 share_medical_info 를 변경할 수 있음');
update public.reservations set share_medical_info = true
 where id = '00000306-0000-4000-8000-0000000000c3';
select pg_temp.assert(
  (select share_medical_info from public.reservations where id = '00000306-0000-4000-8000-0000000000c3'),
  'SELF 예약은 본인이 share_medical_info 를 변경할 수 있음(회귀)');

-- 레거시 행의 share_medical_info 는 그대로 불변
select pg_temp.expect_sqlstate(
  $q$update public.reservations set share_medical_info = true
      where id = '00000306-0000-4000-8000-0000000000f2'$q$,
  '42501', '레거시 GUARDIAN_PROXY 행의 share_medical_info 는 고객이 바꿀 수 없음');

reset role;

-- =============================================================
-- Case 3: GUARDIAN_CHECK 예약은 즉시 파트너에게 노출·지원·확정 가능
-- =============================================================
select set_config('request.jwt.claims',
  '{"sub":"00000306-0000-4000-8000-000000000002","role":"authenticated","app_metadata":{"role":"PARTNER"}}', true);
set local role authenticated;

select pg_temp.assert(
  (select count(*) = 1 from public.partner_list_open_reservations(200, 0)
    where id = '00000306-0000-4000-8000-0000000000c1'),
  'GUARDIAN_CHECK 예약은 파트너 목록에 바로 노출됨');
select pg_temp.assert(
  (select count(*) = 1 from public.partner_get_open_reservation('00000306-0000-4000-8000-0000000000c1')),
  'GUARDIAN_CHECK 예약 상세를 파트너가 열 수 있음');
select pg_temp.assert(
  (select count(*) = 1 from public.partner_open_reservation_matches(
     array['00000306-0000-4000-8000-0000000000c1'::uuid])),
  'GUARDIAN_CHECK 예약은 일치 여부 RPC 에도 나옴');
select pg_temp.assert(
  (select count(*) = 1 from public.partner_list_open_reservations(200, 0)
    where id = '00000306-0000-4000-8000-0000000000c3'),
  '본인(SELF) 예약은 기존처럼 파트너 목록에 노출됨');
insert into public.reservation_applications (reservation_id, partner_id, status)
values ('00000306-0000-4000-8000-0000000000c1', '00000306-0000-4000-8000-000000000002', 'ACCEPTED');
select pg_temp.assert(
  (select count(*) = 1 from public.reservation_applications
    where reservation_id = '00000306-0000-4000-8000-0000000000c1'),
  'GUARDIAN_CHECK 예약에 파트너 지원 가능');

reset role;

update public.reservations set confirmed_partner_id = '00000306-0000-4000-8000-000000000002'
 where id = '00000306-0000-4000-8000-0000000000c1';
select pg_temp.assert(
  (select confirmed_partner_id is not null from public.reservations
    where id = '00000306-0000-4000-8000-0000000000c1'),
  'GUARDIAN_CHECK 예약은 파트너 확정 가능(PENDING_USER 차단 제거)');

-- 레거시 PENDING_USER 차단 트리거·함수는 제거됨
select pg_temp.assert(
  not exists (select 1 from pg_trigger
               where tgname in ('trg_guard_pending_user_consent_matching', 'trg_res_apps_pending_consent_guard')),
  'PENDING_USER 차단 트리거가 제거됨');
select pg_temp.assert(
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public'
                 and p.proname in ('guard_pending_user_consent_matching', 'guard_pending_user_consent_applications')),
  'PENDING_USER 차단 함수가 제거됨');

-- =============================================================
-- Case 4: 토큰 테이블·RPC 제거
-- =============================================================
select pg_temp.assert(
  to_regclass('public.reservation_consent_tokens') is null,
  'reservation_consent_tokens 테이블이 제거됨');
select pg_temp.assert(
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public'
                 and p.proname in ('issue_user_consent_token', 'get_user_consent_token_state',
                                   'user_consent_attempt', 'verify_user_consent_identity', 'submit_user_consent')),
  '본인 동의 토큰 RPC 가 모두 제거됨');

-- =============================================================
-- Case 5: 보유기간 만료 파기 시 레거시 자유서술 대리 사유가 남지 않는다 (personal_data_purged_at 기준)
-- =============================================================
update public.reservations set personal_data_purged_at = now()
 where id = '00000306-0000-4000-8000-0000000000f2';
select pg_temp.assert(
  (select proxy_reason_detail is null and proxy_reason_code = 'LACKS_CAPACITY'
          and user_consent_mode = 'GUARDIAN_PROXY'
     from public.reservations where id = '00000306-0000-4000-8000-0000000000f2'),
  '파기 후 레거시 proxy_reason_detail 은 비워지고 분류 코드·동의 이력은 유지됨');

-- =============================================================
-- Case 6: 서비스 시작 시각이 지난 예약 만료 — PENDING_USER 분기 없이 모두 EXPIRED
-- =============================================================
select pg_temp.ins('00000306-0000-4000-8000-0000000000e1', 'T326-EXP-GC', '부모', 'GUARDIAN_CHECK', 'CONFIRMED',
  null, null, false, null, now(), '2026-09-06', now(), '2026-09-06');
update public.reservations
   set use_date = (now() at time zone 'Asia/Seoul')::date - 1
 where id = '00000306-0000-4000-8000-0000000000e1';

select public.expire_past_matchings();

select pg_temp.assert(
  (select status = 'CANCELLED' and cancel_reason = 'EXPIRED'
     from public.reservations where id = '00000306-0000-4000-8000-0000000000e1'),
  '시작 시각이 지난 GUARDIAN_CHECK 예약은 EXPIRED 로 만료됨');
select pg_temp.assert(
  (select count(*) = 1 from public.notifications
    where link = '/mypage/reservations/00000306-0000-4000-8000-0000000000e1'
      and title = '서비스 시작 시각이 지나 예약이 취소되었어요'),
  '기존 만료 문구로 안내함');

rollback;
