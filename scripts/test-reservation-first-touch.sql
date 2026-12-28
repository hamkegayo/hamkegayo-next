-- #336 예약 최초 유입 경로(first-touch UTM) — 형식 제약 · 고객 권한 쓰기 차단 · 1년 파기 · 동의 철회 삭제 · 3년 파기 폴백 · 파트너 RPC 미노출. Transaction-local fixtures; always rolled back.
begin;
create function pg_temp.assert(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'FAIL: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end;
$$;
create function pg_temp.rejected(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when check_violation then
    raise notice 'PASS: %', p_label;
    return;
  end;
  raise exception 'FAIL: %', p_label;
end;
$$;
insert into auth.users(id, email, raw_app_meta_data) values
('00000336-0000-4000-8000-000000000101', 'first-touch-owner@example.invalid', '{}');
insert into public.profiles(id, name, role) values
('00000336-0000-4000-8000-000000000101', 'First Touch Owner', 'USER');
insert into public.reservations(id, code, customer_id, plan, patient_name, patient_birth, patient_gender, patient_phone, guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration, duration_minutes, depart_address, hospital_address)
values ('00000336-0000-4000-8000-000000000102', 'TEST-FT-336', '00000336-0000-4000-8000-000000000101', 'basic', 'Test', '1960-01-01', 'female', '01000000000', 'Test', '01000000000', '본인', 'Test', 'Test', '2099-01-01', '09:00', '09:00', '2시간', 120,
  '서울특별시 강남구 테헤란로 1', '서울특별시 강남구 테헤란로 2');

-- 기존 방식 INSERT(유입 경로 없음)는 그대로 통과하고 컬럼은 null 이다.
select pg_temp.assert((select first_touch_utm_source is null and first_touch_fbclid is null and first_touch_seen_at is null from public.reservations where id = '00000336-0000-4000-8000-000000000102'), 'legacy insert leaves attribution null');

-- 서비스 권한(서버 액션)은 기록할 수 있다.
update public.reservations set
  first_touch_utm_source = 'meta', first_touch_utm_medium = 'cpc', first_touch_utm_campaign = '겨울캠페인',
  first_touch_utm_content = 'a1', first_touch_utm_term = '병원동행',
  first_touch_fbclid = 'IwAR_abc-123.x~y', first_touch_gclid = 'Cj0KCQ.x_y-z',
  first_touch_landing_path = '/service', first_touch_seen_at = '2026-12-20T01:02:03Z'
 where id = '00000336-0000-4000-8000-000000000102';
select pg_temp.assert((select first_touch_utm_source = 'meta' and first_touch_utm_campaign = '겨울캠페인' and first_touch_landing_path = '/service' from public.reservations where id = '00000336-0000-4000-8000-000000000102'), 'service role can record first touch');

-- 형식·길이 제약
select pg_temp.rejected($q$update public.reservations set first_touch_utm_source = repeat('a', 101) where id = '00000336-0000-4000-8000-000000000102'$q$, 'utm longer than 100 rejected');
select pg_temp.rejected($q$update public.reservations set first_touch_utm_source = '' where id = '00000336-0000-4000-8000-000000000102'$q$, 'empty utm rejected');
select pg_temp.rejected($q$update public.reservations set first_touch_utm_medium = E'cpc\nx' where id = '00000336-0000-4000-8000-000000000102'$q$, 'control character in utm rejected');
select pg_temp.rejected($q$update public.reservations set first_touch_fbclid = 'bad value<script>' where id = '00000336-0000-4000-8000-000000000102'$q$, 'malformed fbclid rejected');
select pg_temp.rejected($q$update public.reservations set first_touch_gclid = repeat('a', 301) where id = '00000336-0000-4000-8000-000000000102'$q$, 'gclid longer than 300 rejected');
select pg_temp.rejected($q$update public.reservations set first_touch_landing_path = 'https://evil.example/x' where id = '00000336-0000-4000-8000-000000000102'$q$, 'absolute url landing path rejected');
select pg_temp.rejected($q$update public.reservations set first_touch_landing_path = '/a?token=1' where id = '00000336-0000-4000-8000-000000000102'$q$, 'landing path with query rejected');

-- 고객 권한으로는 쓰지 못한다(화면을 우회한 위조·사후 변경 차단).
grant execute on function pg_temp.assert(boolean, text) to authenticated;
select set_config('request.jwt.claims', '{"sub":"00000336-0000-4000-8000-000000000101","role":"authenticated"}', true);
set local role authenticated;
update public.reservations set first_touch_utm_source = 'forged', first_touch_gclid = null, first_touch_seen_at = null where id = '00000336-0000-4000-8000-000000000102';
reset role;
select pg_temp.assert((select first_touch_utm_source = 'meta' and first_touch_gclid = 'Cj0KCQ.x_y-z' and first_touch_seen_at is not null from public.reservations where id = '00000336-0000-4000-8000-000000000102'), 'customer update cannot change first touch');

set local role authenticated;
insert into public.reservations(id, code, customer_id, plan, patient_name, patient_birth, patient_gender, patient_phone, guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration, duration_minutes, depart_address, hospital_address, first_touch_utm_source, first_touch_fbclid)
values ('00000336-0000-4000-8000-000000000103', 'TEST-FT-336-B', '00000336-0000-4000-8000-000000000101', 'basic', 'Test', '1960-01-01', 'female', '01000000000', 'Test', '01000000000', '본인', 'Test', 'Test', '2099-01-01', '09:00', '09:00', '2시간', 120,
  '서울특별시 강남구 테헤란로 1', '서울특별시 강남구 테헤란로 2', 'forged', 'forged-id');
reset role;
select pg_temp.assert((select first_touch_utm_source is null and first_touch_fbclid is null from public.reservations where id = '00000336-0000-4000-8000-000000000103'), 'customer insert cannot set first touch');

-- 고객은 자기 예약의 유입 경로를 읽을 수는 있다(본인 정보).
select set_config('request.jwt.claims', '{"sub":"00000336-0000-4000-8000-000000000101","role":"authenticated"}', true);
set local role authenticated;
select pg_temp.assert((select first_touch_utm_source = 'meta' from public.reservations where id = '00000336-0000-4000-8000-000000000102'), 'customer can read own first touch');
reset role;

-- 1년 파기: 예약 생성 후 1년이 지난 행만 비운다.
insert into auth.users(id, email, raw_app_meta_data) values
('00000336-0000-4000-8000-000000000201', 'first-touch-other@example.invalid', '{}');
insert into public.profiles(id, name, role) values
('00000336-0000-4000-8000-000000000201', 'First Touch Other', 'USER');
-- 104: 1년 초과, 105: 1년 미만, 106: 다른 회원
insert into public.reservations(id, code, customer_id, created_at, plan, patient_name, patient_birth, patient_gender, patient_phone, guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration, duration_minutes, depart_address, hospital_address, first_touch_utm_source, first_touch_seen_at)
select f.id::uuid, f.code, f.customer::uuid, f.created, 'basic', 'Test', '1960-01-01', 'female', '01000000000', 'Test', '01000000000', '본인', 'Test', 'Test', '2099-01-01', '09:00', '09:00', '2시간', 120,
  '서울특별시 강남구 테헤란로 1', '서울특별시 강남구 테헤란로 2', 'meta', f.created
from (values
  ('00000336-0000-4000-8000-000000000104', 'TEST-FT-336-C', '00000336-0000-4000-8000-000000000101', now() - interval '1 year' - interval '1 day'),
  ('00000336-0000-4000-8000-000000000105', 'TEST-FT-336-D', '00000336-0000-4000-8000-000000000101', now() - interval '1 year' + interval '1 day'),
  ('00000336-0000-4000-8000-000000000106', 'TEST-FT-336-E', '00000336-0000-4000-8000-000000000201', now())
) as f(id, code, customer, created);

select pg_temp.assert(not has_function_privilege('authenticated', 'public.purge_expired_reservation_attribution()', 'execute')
  and not has_function_privilege('anon', 'public.purge_expired_reservation_attribution()', 'execute')
  and has_function_privilege('service_role', 'public.purge_expired_reservation_attribution()', 'execute'), 'purge is service_role only');
select pg_temp.assert((select count(*) = 1 from cron.job where jobname = 'reservation-attribution-purge'), 'purge cron is scheduled');
select public.purge_expired_reservation_attribution();
select pg_temp.assert((select first_touch_utm_source is null and first_touch_seen_at is null from public.reservations where id = '00000336-0000-4000-8000-000000000104'), 'attribution older than 1 year is purged');
select pg_temp.assert((select first_touch_utm_source = 'meta' and first_touch_seen_at is not null from public.reservations where id = '00000336-0000-4000-8000-000000000105'), 'attribution younger than 1 year is kept');

-- 동의 철회: 본인 예약만 지운다.
select pg_temp.assert(not has_function_privilege('anon', 'public.clear_my_reservation_attribution()', 'execute'), 'anon cannot execute clear rpc');
select set_config('request.jwt.claims', '', true);
do $$
begin
  set local role authenticated;
  begin
    perform public.clear_my_reservation_attribution();
  exception when insufficient_privilege then
    raise notice 'PASS: clear rpc without auth.uid() raises 42501';
    return;
  end;
  raise exception 'FAIL: clear rpc without auth.uid() raises 42501';
end;
$$;
reset role;
select set_config('request.jwt.claims', '{"sub":"00000336-0000-4000-8000-000000000101","role":"authenticated"}', true);
set local role authenticated;
select public.clear_my_reservation_attribution();
reset role;
select pg_temp.assert((select count(*) = 0 from public.reservations where customer_id = '00000336-0000-4000-8000-000000000101' and id <> '00000336-0000-4000-8000-000000000102' and (first_touch_utm_source is not null or first_touch_seen_at is not null))
  and (select first_touch_utm_source is null and first_touch_fbclid is null and first_touch_gclid is null and first_touch_landing_path is null from public.reservations where id = '00000336-0000-4000-8000-000000000102'), 'clear rpc removes own attribution');
select pg_temp.assert((select first_touch_utm_source = 'meta' from public.reservations where id = '00000336-0000-4000-8000-000000000106'), 'clear rpc keeps other customers attribution');

-- 파트너 단계 1 RPC 정의는 first_touch 를 다루지 않는다.
select pg_temp.assert((select count(*) >= 2 and bool_and(pg_get_functiondef(p.oid) not like '%first_touch%' and pg_get_function_result(p.oid) not like '%first_touch%')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('partner_list_open_reservations', 'partner_get_open_reservation')), 'partner stage 1 RPCs do not expose first touch');

-- 3년 파기 폴백: 파기 표시를 찍는 순간 비운다.
update public.reservations set first_touch_utm_source = 'meta', first_touch_utm_medium = 'cpc', first_touch_seen_at = now()
 where id = '00000336-0000-4000-8000-000000000102';
update public.reservations set depart_address = null, hospital_address = null, personal_data_purged_at = now()
 where id = '00000336-0000-4000-8000-000000000102';
select pg_temp.assert((select first_touch_utm_source is null and first_touch_utm_medium is null and first_touch_utm_campaign is null
                            and first_touch_utm_content is null and first_touch_utm_term is null and first_touch_fbclid is null
                            and first_touch_gclid is null and first_touch_landing_path is null and first_touch_seen_at is null
                       from public.reservations where id = '00000336-0000-4000-8000-000000000102'), 'purge clears first touch');
rollback;
