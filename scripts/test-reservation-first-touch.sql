-- #336 예약 최초 유입 경로(first-touch UTM) — 형식 제약 · 고객 권한 쓰기 차단 · 3년 파기 · 관리자 상세 포함. Transaction-local fixtures; always rolled back.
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

-- 처리방침 제4조 3년 파기: 파기 표시를 찍는 순간 비운다.
update public.reservations set depart_address = null, hospital_address = null, personal_data_purged_at = now()
 where id = '00000336-0000-4000-8000-000000000102';
select pg_temp.assert((select first_touch_utm_source is null and first_touch_utm_medium is null and first_touch_utm_campaign is null
                            and first_touch_utm_content is null and first_touch_utm_term is null and first_touch_fbclid is null
                            and first_touch_gclid is null and first_touch_landing_path is null and first_touch_seen_at is null
                       from public.reservations where id = '00000336-0000-4000-8000-000000000102'), 'purge clears first touch');
rollback;
