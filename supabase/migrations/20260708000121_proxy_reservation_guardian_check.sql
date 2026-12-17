-- #326: 대리 예약 이용자 본인 확인 링크·인증(USER_DIRECT / PENDING_USER)을 걷어내고 보호자 동의 체크(GUARDIAN_CHECK)로 전환
--
-- 근거 조항 (개인정보처리방침):
--   - 제10조 ②: 회사가 이용자 본인의 동의를 확인하기 위한 절차를 운영한다(#326 결정 1: 파트너·운영자가 서비스 밖에서 수행)
--               → 서비스 안 링크·본인 인증은 두지 않고, 보호자의 동의 체크만 서버 시각으로 기록한다.
--               (이 체크는 본인 의사 확인의 증거가 아니라 보호자의 동의 체크 기록이다.)
--   - 제10조 ④: 진료·검사 내용의 보호자 전달(share_medical_info)은 보호자가 선택한다.
--   - 제5조 ②·④·⑥: 매칭 전 최소 건강정보 제공 동의(pre_matching_health_*)는 그대로 유지한다.
--
-- 구조
--   1. reservations 동의 체크 제약에 GUARDIAN_CHECK 분기 추가 (레거시 USER_DIRECT·GUARDIAN_PROXY 분기 유지)
--   2. guard_reservation_user_consent — 신규 INSERT 는 SELF·GUARDIAN_CHECK 만, share_medical_info 보호자 선택 허용
--   3. PENDING_USER 차단(트리거·partner_in_review·notify_partners_new_request) 원복
--   4. expire_past_matchings — USER_CONSENT_EXPIRED·토큰 폐기·보호자 전용 문구 제거(EXPIRED 로 복귀)
--   5. 본인 동의 토큰 테이블·RPC 제거
--
-- 기존 동의 기록 보존: reservations 의 user_consent_*·proxy_* 컬럼은 삭제하지 않는다.
-- 이미 USER_DIRECT/PENDING_USER/CANCELLED 로 남은 행과 cancel_reason = 'USER_CONSENT_EXPIRED' 허용도 유지한다.

-- =============================================================
-- 1. 동의 정합성 체크
-- =============================================================
alter table public.reservations
  drop constraint if exists reservations_user_consent_check;

alter table public.reservations
  add constraint reservations_user_consent_check
  check (
    (
      user_consent_mode = 'SELF'
      and user_consent_status = 'NOT_REQUIRED'
      and user_consent_requested_at is null
      and user_consent_confirmed_at is null
      and proxy_reason_code is null
      and proxy_reason_detail is null
      and proxy_authority_confirmed_at is null
      and proxy_authority_version is null
    )
    -- 레거시(#306): 신규 INSERT 는 트리거가 막고, 기존 행만 이 분기로 유지한다.
    or (
      user_consent_mode = 'USER_DIRECT'
      and user_consent_status in ('PENDING_USER', 'CONFIRMED')
      and user_consent_requested_at is not null
      and ((user_consent_status = 'CONFIRMED') = (user_consent_confirmed_at is not null))
      and proxy_reason_code is null
      and proxy_reason_detail is null
      and proxy_authority_confirmed_at is null
      and proxy_authority_version is null
    )
    or (
      user_consent_mode = 'GUARDIAN_PROXY'
      and user_consent_status = 'CONFIRMED'
      and user_consent_requested_at is null
      and user_consent_confirmed_at is not null
      and proxy_reason_code in ('LACKS_CAPACITY', 'CANNOT_OPERATE', 'OTHER_LEGAL_OR_DE_FACTO')
      and (
        personal_data_purged_at is not null
        or (proxy_reason_detail is not null
            and char_length(btrim(proxy_reason_detail)) between 10 and 500)
      )
      and proxy_authority_confirmed_at is not null
      and proxy_authority_version is not null
      and proxy_authority_version ~ '^\d{4}-\d{2}-\d{2}$'
    )
    -- #326: 보호자가 동의 체크를 한 대리 예약 (본인 의사 확인은 회사가 서비스 밖에서 수행)
    or (
      user_consent_mode = 'GUARDIAN_CHECK'
      and user_consent_status = 'CONFIRMED'
      and user_consent_requested_at is null
      and user_consent_confirmed_at is not null
      and proxy_reason_code is null
      and proxy_reason_detail is null
      and proxy_authority_confirmed_at is null
      and proxy_authority_version is not null
      and proxy_authority_version ~ '^\d{4}-\d{2}-\d{2}$'
    )
  );

comment on column public.reservations.user_consent_mode is
  '동의 주체. SELF 본인 예약 / GUARDIAN_CHECK 대리 예약 + 보호자 동의 체크(처리방침 제10조 ②의 이용자 본인 의사 확인은 회사(파트너·운영자)가 서비스 밖에서 수행, #326) / USER_DIRECT·GUARDIAN_PROXY 는 #306 레거시 기록(신규 불가).';
comment on column public.reservations.user_consent_status is
  '동의 상태. NOT_REQUIRED 본인 예약 / CONFIRMED 보호자 동의 체크 완료 / PENDING_USER 는 #306 레거시 기록(신규 불가).';
comment on column public.reservations.user_consent_confirmed_at is
  '보호자 동의 체크(GUARDIAN_CHECK) 또는 레거시 본인·대리 동의 확정 시각. 서버 시각.';
comment on column public.reservations.proxy_authority_version is
  '처리방침(문구) 버전. GUARDIAN_CHECK 는 보호자 동의 체크 시점의 버전, 레거시 GUARDIAN_PROXY 는 대리 권한 확인 시점의 버전.';

-- =============================================================
-- 2. 불변성 · INSERT 서버 시각 강제 (authenticated/anon 한정)
-- =============================================================
create or replace function public.guard_reservation_user_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- 동의 증거는 사후에 바꿀 수 없다.
    if new.user_consent_mode is distinct from old.user_consent_mode
       or new.user_consent_status is distinct from old.user_consent_status
       or new.user_consent_requested_at is distinct from old.user_consent_requested_at
       or new.user_consent_confirmed_at is distinct from old.user_consent_confirmed_at
       or new.proxy_reason_code is distinct from old.proxy_reason_code
       or new.proxy_reason_detail is distinct from old.proxy_reason_detail
       or new.proxy_authority_confirmed_at is distinct from old.proxy_authority_confirmed_at
       or new.proxy_authority_version is distinct from old.proxy_authority_version
       or new.user_consent_channel is distinct from old.user_consent_channel then
      raise exception 'user_consent_immutable' using errcode = '42501';
    end if;
    -- 제10조 ④ — SELF·GUARDIAN_CHECK 는 예약자(보호자)가 진료 내용 전달 여부를 정한다.
    -- 레거시 USER_DIRECT·GUARDIAN_PROXY 행은 기존대로 고객 권한으로 바꿀 수 없다.
    if old.user_consent_mode not in ('SELF', 'GUARDIAN_CHECK')
       and new.share_medical_info is distinct from old.share_medical_info then
      raise exception 'user_consent_immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  -- INSERT
  new.user_consent_channel := null;
  if new.user_consent_mode = 'SELF' then
    if new.relation is distinct from '본인' then
      raise exception 'proxy_consent_mode_required' using errcode = '23514';
    end if;
    if new.user_consent_status <> 'NOT_REQUIRED' then
      raise exception 'user_consent_forged' using errcode = '42501';
    end if;
    new.user_consent_requested_at := null;
    new.user_consent_confirmed_at := null;
    new.proxy_reason_code := null;
    new.proxy_reason_detail := null;
    new.proxy_authority_confirmed_at := null;
    new.proxy_authority_version := null;
    return new;
  end if;

  if new.relation is not distinct from '본인' then
    raise exception 'proxy_consent_mode_invalid' using errcode = '23514';
  end if;

  -- 신규 대리 예약은 GUARDIAN_CHECK 만 허용한다 (USER_DIRECT·GUARDIAN_PROXY 신규 INSERT 차단).
  if new.user_consent_mode = 'GUARDIAN_CHECK' then
    if new.user_consent_status <> 'CONFIRMED'
       or new.proxy_authority_version is null
       or new.proxy_authority_version !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'user_consent_forged' using errcode = '42501';
    end if;
    new.user_consent_requested_at := null;
    new.user_consent_confirmed_at := now();
    new.proxy_reason_code := null;
    new.proxy_reason_detail := null;
    new.proxy_authority_confirmed_at := null;
    -- share_medical_info 는 보호자가 선택한 값을 그대로 둔다.
    return new;
  end if;

  raise exception 'user_consent_forged' using errcode = '42501';
end;
$$;

-- =============================================================
-- 3. PENDING_USER 차단 제거
-- =============================================================
-- 이슈 #326 Constraints: 운영 PENDING_USER 건 처리가 끝나기 전에는
-- 차단 제거 마이그레이션을 운영에 적용하지 않는다.
-- 활성(MATCHING) PENDING_USER 가 남아 있으면 차단을 풀 때 본인 동의 없는
-- 건이 파트너에게 노출되므로 적용을 중단한다. 이미 CANCELLED 인 레거시 행은 통과.
do $$
declare
  v_active int;
begin
  select count(*) into v_active
    from public.reservations
   where user_consent_status = 'PENDING_USER'
     and status = 'MATCHING'::public.reservation_status;
  if v_active > 0 then
    raise exception
      'active PENDING_USER reservations remain (%); resolve them before applying #326',
      v_active;
  end if;
end $$;

drop trigger if exists trg_guard_pending_user_consent_matching on public.reservations;
drop function if exists public.guard_pending_user_consent_matching();
drop trigger if exists trg_res_apps_pending_consent_guard on public.reservation_applications;
drop function if exists public.guard_pending_user_consent_applications();

-- 111 의 정의로 복귀
create or replace function public.partner_in_review(res_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.reservations r
     where r.id = res_id
       and r.status = 'MATCHING'::public.reservation_status
       and r.matching_mode = 'legacy_auto'
       and not exists (
         select 1
           from public.reservation_applications a
          where a.reservation_id = r.id
            and a.partner_id = auth.uid()
            and a.status in ('REJECTED'::public.application_status,
                             'NOT_SELECTED'::public.application_status)
       )
  );
$$;

create or replace function public.notify_partners_new_request(
  p_reservation uuid,
  p_day_kind    text,
  p_title       text,
  p_body        text
)
returns table (partner_id uuid, email text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_res    public.reservations;
  v_arrive time;
begin
  if p_day_kind is null or p_day_kind not in ('WEEKDAY', 'SATURDAY', 'HOLIDAY') then
    raise exception 'invalid_day_kind' using errcode = '22023';
  end if;

  select * into v_res from public.reservations
   where id = p_reservation
     and status = 'MATCHING'::public.reservation_status
     and matching_mode = 'legacy_auto';
  if not found then
    return;
  end if;

  v_arrive := make_time(
    least((regexp_match(v_res.arrive_time, '(\d{1,2})'))[1]::int, 23),
    least(coalesce((regexp_match(v_res.arrive_time, '\d{1,2}\D+(\d{1,2})'))[1]::int, 0), 59),
    0);

  return query
  with targets as (
    select ap.partner_id, p.email
      from public.partner_activity_profiles ap
      join public.profiles p on p.id = ap.partner_id
     where p.role = 'PARTNER' and p.status = 'ACTIVE'
       and cardinality(ap.regions) > 0
       and (
         coalesce(public.partner_activity_region_covers(ap.regions, v_res.depart_region_code), false)
         or coalesce(public.partner_activity_region_covers(ap.regions, v_res.hospital_region_code), false)
         or (v_res.depart_region_code is null
             and public.partner_activity_address_matches(ap.regions, v_res.depart_address))
         or (v_res.hospital_region_code is null
             and public.partner_activity_address_matches(ap.regions, v_res.hospital_address))
       )
       and case p_day_kind
             when 'WEEKDAY'  then v_arrive between ap.weekday_start  and ap.weekday_end
             when 'SATURDAY' then v_arrive between ap.saturday_start and ap.saturday_end
             else                 v_arrive between ap.holiday_start  and ap.holiday_end
           end
  ),
  inserted as (
    insert into public.notifications (recipient_id, type, title, body, link, dedupe_key)
    select t.partner_id, 'NEW_REQUEST', p_title, p_body,
           '/partner/requests/' || v_res.id::text,
           'new-request:' || v_res.id::text
      from targets t
    on conflict (recipient_id, dedupe_key) do nothing
    returning recipient_id
  )
  select i.recipient_id, t.email
    from inserted i
    join targets t on t.partner_id = i.recipient_id
    left join public.partner_notification_prefs np on np.partner_id = i.recipient_id
   where coalesce(np.email_new_request, true)
     and nullif(trim(t.email), '') is not null;
end;
$$;

-- =============================================================
-- 4. 만료 정리 — 111 의 EXPIRED 처리로 복귀 (USER_CONSENT_EXPIRED 사유 허용은 기존 행 보존용으로 유지)
-- =============================================================
create or replace function public.expire_past_matchings()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected integer;
begin
  with expired as (
    update public.reservations
       set status = 'CANCELLED',
           cancel_reason = 'EXPIRED',
           cancelled_at = now()
     where status = 'MATCHING'
       and arrive_time ~ '\d'
       and public.reservation_start_at(use_date, arrive_time) < now()
       and not (matching_mode = 'admin_direct' and paid_at is not null)
       -- 승인 진행 중(PENDING 결제)이면 건드리지 않는다 — 승인 직후 매칭 대기로 가야 한다
       and not (matching_mode = 'admin_direct'
                and exists (select 1 from public.payments p
                             where p.reservation_id = reservations.id
                               and p.type = 'BASE' and p.status = 'PENDING'
                               and p.created_at > now() - interval '30 minutes'))
    returning id, customer_id
  ), notified as (
    insert into public.notifications (recipient_id, type, title, body, link)
    select e.customer_id,
           'RESERVATION_CANCELLED',
           '서비스 시작 시각이 지나 예약이 취소되었어요',
           '파트너가 정해지지 않은 채 서비스 시작 예정시각이 지나 예약이 자동으로 취소되었습니다.',
           '/mypage/reservations/' || e.id::text
      from expired e
    returning 1
  )
  select count(*)::integer into affected from expired;

  return affected;
end;
$$;

comment on function public.expire_past_matchings() is
  '파트너 미정(결제 전) 상태로 서비스 시작 예정시각(arrive_time)이 지난 매칭을 취소하고 이용자에게 알린다. (#326 에서 본인 동의 대기 분기 제거)';

comment on column public.reservations.cancel_reason is
  '취소 사유. EXPIRED(자동 만료) / USER_CONSENT_EXPIRED(#310 레거시: 이용자 본인 동의 없이 시작 시각 경과, 신규 발생 없음) / USER(본인 취소) / REFUND(환불) / ADMIN(운영센터). null 은 취소되지 않았거나 기록 이전의 건이다.';

-- =============================================================
-- 5. 본인 동의 토큰 테이블·RPC 제거 (#326 에서 제거하기로 확정)
-- =============================================================
drop function if exists public.issue_user_consent_token(uuid, text, text);
drop function if exists public.get_user_consent_token_state(text);
drop function if exists public.verify_user_consent_identity(text, date, text);
drop function if exists public.submit_user_consent(text, date, text, boolean, boolean, text);
drop function if exists public.user_consent_attempt(text, date, text);
drop table if exists public.reservation_consent_tokens cascade;
