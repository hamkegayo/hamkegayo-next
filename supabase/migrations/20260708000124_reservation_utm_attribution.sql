-- #336 예약별 최초 유입 경로(first-touch UTM) 저장.
--
-- 근거 조항 (개인정보처리방침):
--   - 제1조 6호 : "이용자가 선택적으로 동의한 경우 광고·마케팅 성과 측정"
--   - 제2조(자동수집정보) : "선택적 쿠키 동의 시 분석·광고용 식별정보"
--   - 제8조 ② : 분석·광고 목적의 기술은 이용자가 쿠키 배너에서 동의한 경우에만 사용한다.
--   → 동의 판단은 브라우저가 한다(동의한 방문자만 값을 보낸다). DB 는 받은 값의 형식·길이만 제한하고,
--     고객 권한으로는 쓰지 못하게 막는다. 서비스 권한(서버 액션 createReservation)만 기록한다.
--   - 제4조 : 예약 기본정보 보유기간(서비스 종료 후 3년)보다 짧게, 예약 생성 후 1년이 지나면 비운다
--     (기획 확정). 3년 파기(personal_data_purged_at)가 먼저 닿으면 그때도 비운다(안전망).
--   - 제12조 ①② : 동의 철회 요청에 필요한 조치 — 회원은 clear_my_reservation_attribution() 으로 본인 예약분을 지운다.
--
-- 파트너 단계 1·2 RPC 에는 노출하지 않는다(이 컬럼을 select 하는 파트너용 RPC 없음).
-- 관리자 상세(admin_get_direct_reservation)는 to_jsonb(r) 로 예약 행 전체를 돌려주므로 RPC 재정의 없이 자동 포함된다.
--
-- 모든 컬럼은 nullable 이라 기존 행·기존 INSERT 에 영향이 없다.

alter table public.reservations
  add column if not exists first_touch_utm_source text
    check (first_touch_utm_source is null
           or (char_length(first_touch_utm_source) between 1 and 100 and first_touch_utm_source !~ '[[:cntrl:]]')),
  add column if not exists first_touch_utm_medium text
    check (first_touch_utm_medium is null
           or (char_length(first_touch_utm_medium) between 1 and 100 and first_touch_utm_medium !~ '[[:cntrl:]]')),
  add column if not exists first_touch_utm_campaign text
    check (first_touch_utm_campaign is null
           or (char_length(first_touch_utm_campaign) between 1 and 100 and first_touch_utm_campaign !~ '[[:cntrl:]]')),
  add column if not exists first_touch_utm_content text
    check (first_touch_utm_content is null
           or (char_length(first_touch_utm_content) between 1 and 100 and first_touch_utm_content !~ '[[:cntrl:]]')),
  add column if not exists first_touch_utm_term text
    check (first_touch_utm_term is null
           or (char_length(first_touch_utm_term) between 1 and 100 and first_touch_utm_term !~ '[[:cntrl:]]')),
  add column if not exists first_touch_fbclid text
    check (first_touch_fbclid is null
           or (char_length(first_touch_fbclid) between 1 and 300 and first_touch_fbclid ~ '^[A-Za-z0-9_.~-]+$')),
  add column if not exists first_touch_gclid text
    check (first_touch_gclid is null
           or (char_length(first_touch_gclid) between 1 and 300 and first_touch_gclid ~ '^[A-Za-z0-9_.~-]+$')),
  add column if not exists first_touch_landing_path text
    check (first_touch_landing_path is null or first_touch_landing_path ~ '^/[A-Za-z0-9/_.~%-]{0,199}$'),
  add column if not exists first_touch_seen_at timestamptz;

comment on column public.reservations.first_touch_utm_source is
  '최초 유입 utm_source. 쿠키 동의 방문자만 기록(처리방침 제2조·제8조 ②). 서버(서비스 권한)만 쓴다.';
comment on column public.reservations.first_touch_fbclid is
  '최초 유입 Meta 클릭 ID. 동의 방문자만. 1년 경과 시 비운다.';
comment on column public.reservations.first_touch_gclid is
  '최초 유입 Google 클릭 ID. 동의 방문자만. 1년 경과 시 비운다.';
comment on column public.reservations.first_touch_landing_path is
  '최초 랜딩 pathname(쿼리 제외).';
comment on column public.reservations.first_touch_seen_at is
  '브라우저가 최초 유입을 기록한 시각.';

-- 고객 권한(authenticated·anon)으로는 쓰지 못한다 — 화면을 우회해 유입 경로를 위조하거나 사후 변경하지 못하게.
-- 서비스 권한(서버 액션)과 파기 트리거(소유자 권한)는 그대로 쓴다.
create or replace function public.guard_reservation_first_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.first_touch_utm_source := null;
    new.first_touch_utm_medium := null;
    new.first_touch_utm_campaign := null;
    new.first_touch_utm_content := null;
    new.first_touch_utm_term := null;
    new.first_touch_fbclid := null;
    new.first_touch_gclid := null;
    new.first_touch_landing_path := null;
    new.first_touch_seen_at := null;
  else
    new.first_touch_utm_source := old.first_touch_utm_source;
    new.first_touch_utm_medium := old.first_touch_utm_medium;
    new.first_touch_utm_campaign := old.first_touch_utm_campaign;
    new.first_touch_utm_content := old.first_touch_utm_content;
    new.first_touch_utm_term := old.first_touch_utm_term;
    new.first_touch_fbclid := old.first_touch_fbclid;
    new.first_touch_gclid := old.first_touch_gclid;
    new.first_touch_landing_path := old.first_touch_landing_path;
    new.first_touch_seen_at := old.first_touch_seen_at;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_reservation_first_touch on public.reservations;
create trigger trg_guard_reservation_first_touch
  before insert or update of first_touch_utm_source, first_touch_utm_medium, first_touch_utm_campaign,
    first_touch_utm_content, first_touch_utm_term, first_touch_fbclid, first_touch_gclid,
    first_touch_landing_path, first_touch_seen_at on public.reservations
  for each row execute function public.guard_reservation_first_touch();

-- 안전망 — 예약 개인정보 3년 파기(처리방침 제4조)가 1년 파기보다 먼저 지나간 행도 남지 않게,
-- 파기 표시(personal_data_purged_at)가 찍히는 순간에 비운다(마이그레이션 88·119 와 같은 방식).
create or replace function public.clear_reservation_first_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.personal_data_purged_at is not null and old.personal_data_purged_at is null then
    new.first_touch_utm_source := null;
    new.first_touch_utm_medium := null;
    new.first_touch_utm_campaign := null;
    new.first_touch_utm_content := null;
    new.first_touch_utm_term := null;
    new.first_touch_fbclid := null;
    new.first_touch_gclid := null;
    new.first_touch_landing_path := null;
    new.first_touch_seen_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_clear_reservation_first_touch on public.reservations;
create trigger trg_clear_reservation_first_touch
  before update of personal_data_purged_at on public.reservations
  for each row execute function public.clear_reservation_first_touch();

-- 1년 파기 — 예약 생성 후 1년이 지난 예약의 유입 경로를 비운다. 매일 실행한다(마이그레이션 90 과 같은 방식).
create or replace function public.purge_expired_reservation_attribution()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  update public.reservations
     set first_touch_utm_source = null, first_touch_utm_medium = null, first_touch_utm_campaign = null,
         first_touch_utm_content = null, first_touch_utm_term = null, first_touch_fbclid = null,
         first_touch_gclid = null, first_touch_landing_path = null, first_touch_seen_at = null
   where created_at < now() - interval '1 year'
     and num_nonnulls(first_touch_utm_source, first_touch_utm_medium, first_touch_utm_campaign,
           first_touch_utm_content, first_touch_utm_term, first_touch_fbclid,
           first_touch_gclid, first_touch_landing_path, first_touch_seen_at) > 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.purge_expired_reservation_attribution() from public, anon, authenticated;
grant execute on function public.purge_expired_reservation_attribution() to service_role;
select cron.schedule('reservation-attribution-purge', '40 18 * * *',
  'select public.purge_expired_reservation_attribution();');

-- 동의 거부·철회 — 로그인 회원이 본인 예약에 기록된 유입 경로를 즉시 지운다.
-- 대상은 auth.uid() 로만 정한다(인자 없음) — 다른 회원의 예약은 건드릴 수 없다.
create or replace function public.clear_my_reservation_attribution()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.reservations
     set first_touch_utm_source = null, first_touch_utm_medium = null, first_touch_utm_campaign = null,
         first_touch_utm_content = null, first_touch_utm_term = null, first_touch_fbclid = null,
         first_touch_gclid = null, first_touch_landing_path = null, first_touch_seen_at = null
   where customer_id = auth.uid()
     and num_nonnulls(first_touch_utm_source, first_touch_utm_medium, first_touch_utm_campaign,
           first_touch_utm_content, first_touch_utm_term, first_touch_fbclid,
           first_touch_gclid, first_touch_landing_path, first_touch_seen_at) > 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.clear_my_reservation_attribution() from public, anon;
grant execute on function public.clear_my_reservation_attribution() to authenticated;
