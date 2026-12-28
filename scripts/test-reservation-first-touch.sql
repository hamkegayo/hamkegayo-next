-- #336 예약 최초 유입 경로(first-touch UTM) — 별도 테이블 형식 제약 · 고객/파트너 접근 차단 · 1년 파기 · 동의 철회 삭제 · 3년 파기 폴백 · 관리자 상세 · 파트너 RPC 미노출. Transaction-local fixtures; always rolled back.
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

create function pg_temp.denied(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when insufficient_privilege then
    raise notice 'PASS: %', p_label;
    return;
  end;
  raise exception 'FAIL: %', p_label;
end;
$$;

select pg_temp.assert(not exists (select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'reservations' and column_name like 'first\_touch%'), 'reservations has no first_touch columns');

-- 서비스 권한(서버 액션)은 기록할 수 있다.
set local role service_role;
insert into public.reservation_attributions(reservation_id, first_touch_utm_source, first_touch_utm_medium, first_touch_utm_campaign,
  first_touch_utm_content, first_touch_utm_term, first_touch_fbclid, first_touch_gclid, first_touch_landing_path, first_touch_seen_at)
values ('00000336-0000-4000-8000-000000000102', 'meta', 'cpc', '겨울캠페인', 'a1', '병원동행',
  'IwAR_abc-123.x~y', 'Cj0KCQ.x_y-z', '/service', '2026-12-20T01:02:03Z');
reset role;
select pg_temp.assert((select first_touch_utm_source = 'meta' and first_touch_utm_campaign = '겨울캠페인' and first_touch_landing_path = '/service' from public.reservation_attributions where reservation_id = '00000336-0000-4000-8000-000000000102'), 'service role can record first touch');

-- 형식·길이 제약
select pg_temp.rejected($q$update public.reservation_attributions set first_touch_utm_source = repeat('a', 101) where reservation_id = '00000336-0000-4000-8000-000000000102'$q$, 'utm longer than 100 rejected');
select pg_temp.rejected($q$update public.reservation_attributions set first_touch_utm_source = '' where reservation_id = '00000336-0000-4000-8000-000000000102'$q$, 'empty utm rejected');
select pg_temp.rejected($q$update public.reservation_attributions set first_touch_utm_medium = E'cpc\nx' where reservation_id = '00000336-0000-4000-8000-000000000102'$q$, 'control character in utm rejected');
select pg_temp.rejected($q$update public.reservation_attributions set first_touch_fbclid = 'bad value<script>' where reservation_id = '00000336-0000-4000-8000-000000000102'$q$, 'malformed fbclid rejected');
select pg_temp.rejected($q$update public.reservation_attributions set first_touch_gclid = repeat('a', 301) where reservation_id = '00000336-0000-4000-8000-000000000102'$q$, 'gclid longer than 300 rejected');
select pg_temp.rejected($q$update public.reservation_attributions set first_touch_landing_path = 'https://evil.example/x' where reservation_id = '00000336-0000-4000-8000-000000000102'$q$, 'absolute url landing path rejected');
select pg_temp.rejected($q$update public.reservation_attributions set first_touch_landing_path = '/a?token=1' where reservation_id = '00000336-0000-4000-8000-000000000102'$q$, 'landing path with query rejected');

-- 고객 권한으로는 본인 예약 것도 읽거나 쓰지 못한다.
grant execute on function pg_temp.denied(text, text) to authenticated;
select set_config('request.jwt.claims', '{"sub":"00000336-0000-4000-8000-000000000101","role":"authenticated"}', true);
set local role authenticated;
select pg_temp.denied('select * from public.reservation_attributions', 'customer cannot select attribution');
select pg_temp.denied($q$insert into public.reservation_attributions(reservation_id) values ('00000336-0000-4000-8000-000000000102')$q$, 'customer cannot insert attribution');
select pg_temp.denied($q$update public.reservation_attributions set first_touch_utm_source = 'forged'$q$, 'customer cannot update attribution');
select pg_temp.denied('delete from public.reservation_attributions', 'customer cannot delete attribution directly');
reset role;

-- 단계 2: 확정 담당 파트너는 예약 행은 읽지만 유입 경로는 읽지 못한다 (처리방침 제5조 ②).
insert into auth.users(id, email, raw_app_meta_data) values
('00000336-0000-4000-8000-000000000301', 'first-touch-partner@example.invalid', '{}'),
('00000336-0000-4000-8000-000000000401', 'first-touch-admin@example.invalid', '{}');
insert into public.profiles(id, name, role, status) values
('00000336-0000-4000-8000-000000000301', 'First Touch Partner', 'PARTNER', 'ACTIVE'),
('00000336-0000-4000-8000-000000000401', 'First Touch Admin', 'ADMIN', 'ACTIVE');
insert into public.admin_accounts(profile_id, duty) values ('00000336-0000-4000-8000-000000000401', '정산');
select set_config('request.jwt.claims', '', true);
update public.reservations set matching_mode = 'admin_direct', status = 'CONFIRMED', confirmed_partner_id = '00000336-0000-4000-8000-000000000301'
 where id = '00000336-0000-4000-8000-000000000102';
select set_config('request.jwt.claims', '{"sub":"00000336-0000-4000-8000-000000000301","role":"authenticated","app_metadata":{"role":"PARTNER"}}', true);
set local role authenticated;
select pg_temp.assert((select count(*) = 1 from public.reservations where id = '00000336-0000-4000-8000-000000000102'), 'assigned partner reads the stage 2 reservation');
do $$
begin
  perform 1 from public.reservation_attributions;
  raise exception 'FAIL: partner select on reservation_attributions was allowed';
exception when insufficient_privilege then
  if sqlstate <> '42501' then raise; end if;
  raise notice 'PASS: stage 2 partner select on reservation_attributions is denied with 42501';
end;
$$;
reset role;

-- 관리자 상세 RPC 는 예약 JSON 에 합쳐 돌려준다.
select set_config('request.jwt.claims', '{"sub":"00000336-0000-4000-8000-000000000401","role":"authenticated","aal":"aal2","app_metadata":{"role":"ADMIN"}}', true);
set local role authenticated;
select pg_temp.assert((select v->'reservation'->>'first_touch_utm_source' = 'meta' and v->'reservation'->>'first_touch_fbclid' = 'IwAR_abc-123.x~y'
    and v->'reservation'->>'code' = 'TEST-FT-336' and not (v->'reservation' ? 'reservation_id')
  from public.admin_get_direct_reservation('00000336-0000-4000-8000-000000000102') v), 'admin detail returns first touch');
reset role;
select set_config('request.jwt.claims', '{"sub":"00000336-0000-4000-8000-000000000101","role":"authenticated"}', true);
set local role authenticated;
select pg_temp.denied($q$select public.admin_get_direct_reservation('00000336-0000-4000-8000-000000000102')$q$, 'customer cannot call admin detail');
reset role;
select set_config('request.jwt.claims', '', true);

-- 1년 파기: 예약 생성 후 1년이 지난 행만 비운다.
insert into auth.users(id, email, raw_app_meta_data) values
('00000336-0000-4000-8000-000000000201', 'first-touch-other@example.invalid', '{}');
insert into public.profiles(id, name, role) values
('00000336-0000-4000-8000-000000000201', 'First Touch Other', 'USER');
-- 104: 1년 초과, 105: 1년 미만, 106: 다른 회원
insert into public.reservations(id, code, customer_id, created_at, plan, patient_name, patient_birth, patient_gender, patient_phone, guardian_name, guardian_phone, relation, treatment, purpose, use_date, arrive_time, reserve_time, duration, duration_minutes, depart_address, hospital_address)
select f.id::uuid, f.code, f.customer::uuid, f.created, 'basic', 'Test', '1960-01-01', 'female', '01000000000', 'Test', '01000000000', '본인', 'Test', 'Test', '2099-01-01', '09:00', '09:00', '2시간', 120,
  '서울특별시 강남구 테헤란로 1', '서울특별시 강남구 테헤란로 2'
from (values
  ('00000336-0000-4000-8000-000000000104', 'TEST-FT-336-C', '00000336-0000-4000-8000-000000000101', now() - interval '1 year' - interval '1 day'),
  ('00000336-0000-4000-8000-000000000105', 'TEST-FT-336-D', '00000336-0000-4000-8000-000000000101', now() - interval '1 year' + interval '1 day'),
  ('00000336-0000-4000-8000-000000000106', 'TEST-FT-336-E', '00000336-0000-4000-8000-000000000201', now())
) as f(id, code, customer, created);
insert into public.reservation_attributions(reservation_id, first_touch_utm_source)
select id, 'meta' from public.reservations where code in ('TEST-FT-336-C', 'TEST-FT-336-D', 'TEST-FT-336-E');
create function pg_temp.has_touch(p_n text) returns boolean language sql as $$
  select exists (select 1 from public.reservation_attributions where reservation_id = ('00000336-0000-4000-8000-000000000' || p_n)::uuid);
$$;

select pg_temp.assert(not has_function_privilege('authenticated', 'public.purge_expired_reservation_attribution()', 'execute')
  and not has_function_privilege('anon', 'public.purge_expired_reservation_attribution()', 'execute')
  and has_function_privilege('service_role', 'public.purge_expired_reservation_attribution()', 'execute'), 'purge is service_role only');
select pg_temp.assert((select count(*) = 1 from cron.job where jobname = 'reservation-attribution-purge'), 'purge cron is scheduled');
select public.purge_expired_reservation_attribution();
select pg_temp.assert(not pg_temp.has_touch('104'), 'attribution older than 1 year is purged');
select pg_temp.assert(pg_temp.has_touch('105'), 'attribution younger than 1 year is kept');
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
select pg_temp.assert(not pg_temp.has_touch('102') and not pg_temp.has_touch('105'), 'clear rpc removes own attribution');
select pg_temp.assert(pg_temp.has_touch('106'), 'clear rpc keeps other customers attribution');

-- 파트너 단계 1 RPC 정의는 first_touch 를 다루지 않는다.
select pg_temp.assert((select count(*) >= 2 and bool_and(pg_get_functiondef(p.oid) not like '%first_touch%' and pg_get_function_result(p.oid) not like '%first_touch%')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('partner_list_open_reservations', 'partner_get_open_reservation')), 'partner stage 1 RPCs do not expose first touch');

-- 3년 파기 폴백: 파기 표시를 찍는 순간 삭제한다.
insert into public.reservation_attributions(reservation_id, first_touch_utm_source)
values ('00000336-0000-4000-8000-000000000102', 'meta');
update public.reservations set depart_address = null, hospital_address = null, personal_data_purged_at = now()
 where id = '00000336-0000-4000-8000-000000000102';
select pg_temp.assert(not pg_temp.has_touch('102') and pg_temp.has_touch('106'), 'purge marker deletes first touch');

-- 예약 삭제 시 함께 삭제
delete from public.reservations where id = '00000336-0000-4000-8000-000000000106';
select pg_temp.assert(not pg_temp.has_touch('106'), 'reservation delete cascades');
rollback;
