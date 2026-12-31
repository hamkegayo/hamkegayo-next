-- #353 관리자 계정 유형 2계층(전체=루트, 운영=직원)과 루트 보호.
--
--  전체(루트) 전용 : 관리자 계정 발급(운영만) · 목록 · 이력 · 정지/해제 · 말소 · 임시 비밀번호 재발급
--  전체 + 운영     : 파트너 발급 · 심사 · 정산 · 예약 배정/환불 · 이벤트 · 후기 공개 · 예외/보상
--
-- 근거: 개인정보처리방침 제13조(접근권한 관리·접근통제), 고시 제5조 ③(권한 부여·말소 내역)
--       ④(취급자별 계정). 기존 마이그레이션은 수정하지 않는다.

-- ---------- 1. duty 이관 ----------
-- 계정·심사·정산만 운영으로 옮긴다. null 이나 그 밖의 값은 지금 업무 권한이 하나도 없는
-- 계정이라, 자동으로 권한을 주지 않고 적용을 멈춰 사람이 유형을 정하게 한다.
do $$
begin
  if exists (
       select 1 from public.admin_accounts
        where duty is null or duty not in ('전체', '운영', '계정', '심사', '정산'))
  then
    raise exception 'admin_accounts.duty 가 비어 있거나 알 수 없는 계정이 있습니다. 각 계정의 duty 를 전체 또는 운영으로 정한 뒤 다시 적용하세요.';
  end if;
end $$;

-- 권한 범위가 바뀌므로 이전 값을 권한 변경 내역에 남긴다(고시 제5조 ③). 처리자는 마이그레이션이라 null.
insert into public.admin_role_grants (actor_id, target_id, action, reason)
select null, profile_id, 'GRANT', '#353 관리자 유형 이관: ' || duty || ' → 운영'
  from public.admin_accounts
 where duty in ('계정', '심사', '정산');

update public.admin_accounts set duty = '운영' where duty in ('계정', '심사', '정산');

-- 활성 관리자가 있는데 루트가 없으면 관리자를 관리할 사람이 사라진다. 적용을 멈춘다.
do $$
begin
  if exists (
       select 1 from public.profiles
        where role = 'ADMIN'::public.user_role and status = 'ACTIVE'::public.account_status)
     and not exists (
       select 1 from public.profiles p
         join public.admin_accounts a on a.profile_id = p.id
        where p.role = 'ADMIN'::public.user_role
          and p.status = 'ACTIVE'::public.account_status
          and a.duty = '전체')
  then
    raise exception '활성 루트(duty=전체) 관리자가 없습니다. 루트로 지정할 계정의 admin_accounts.duty 를 먼저 전체로 바꾼 뒤 다시 적용하세요.';
  end if;
end $$;

alter table public.admin_accounts drop constraint if exists admin_accounts_duty_check;
alter table public.admin_accounts add constraint admin_accounts_duty_check
  check (coalesce(duty, '') in ('전체', '운영'));

comment on column public.admin_accounts.duty is
  '관리자 유형. 전체 = 루트, 운영 = 직원 (#353).';

alter type public.admin_grant_action add value if not exists 'REISSUE';

-- ---------- 2. 권한 판정 ----------
-- 말소·정지·재발급은 이미 발급된 액세스 토큰에도 바로 적용돼야 한다. 세션 삭제는 리프레시와
-- getUser() 만 막으므로, 판정할 때마다 DB 의 현재 권한과 세션을 다시 확인한다.
create or replace function public.is_admin_live()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.profiles p
      join auth.users u on u.id = p.id
     where p.id = auth.uid()
       and p.role = 'ADMIN'::public.user_role
       and p.status = 'ACTIVE'::public.account_status
       and coalesce((u.raw_app_meta_data ->> 'must_change_password')::boolean, false) = false
  )
  and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
  -- 끊긴 세션의 토큰은 계정이 다시 활성화돼도 쓸 수 없다. session_id 가 없는 토큰은 위 조건만 본다.
  and (auth.jwt() ->> 'session_id' is null or exists (
    select 1 from auth.sessions s
     where s.user_id = auth.uid() and s.id::text = auth.jwt() ->> 'session_id'));
$$;

-- RLS·읽기 RPC 용. 클레임만 믿지 않고 is_admin_live() 까지 통과해야 한다.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'ADMIN'
     and coalesce(auth.jwt() -> 'app_metadata' ->> 'status', '') = 'ACTIVE'
     and coalesce((auth.jwt() -> 'app_metadata' ->> 'must_change_password')::boolean, false) = false
     and public.is_admin_live();
$$;
comment on function public.is_admin() is
  '관리자 판정(aal2 필수). 클레임과 DB 의 현재 권한·세션을 함께 본다. 정책에서는 (select public.is_admin()) 으로 감싼다.';

-- 관리자이거나 관리자였던 계정. 말소된 관리자는 role 이 USER 라 이력까지 본다.
create or replace function public.is_admin_history_target(p_target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() and (
    exists (select 1 from public.profiles
             where id = p_target and role = 'ADMIN'::public.user_role)
    or exists (select 1 from public.admin_role_grants
                where target_id = p_target
                  and action in ('GRANT'::public.admin_grant_action,
                                 'REVOKE'::public.admin_grant_action)));
$$;
revoke all on function public.is_admin_history_target(uuid) from public, anon;
grant execute on function public.is_admin_history_target(uuid) to authenticated;

create or replace function public.can_manage_admins()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin_live() and exists (
    select 1 from public.admin_accounts
     where profile_id = auth.uid() and duty = '전체'
  );
$$;
revoke all on function public.can_manage_admins() from public, anon;
grant execute on function public.can_manage_admins() to authenticated;

-- 파트너 계정 발급
create or replace function public.can_issue_accounts()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin_live() and exists (
    select 1 from public.admin_accounts
     where profile_id = auth.uid() and duty in ('전체', '운영')
  );
$$;

create or replace function public.can_issue_admin_duty(p_duty text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.can_manage_admins() and coalesce(p_duty = '운영', false);
$$;

create or replace function public.can_review_qualifications()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin_live() and exists (
    select 1 from public.admin_accounts
     where profile_id = auth.uid() and duty in ('전체', '운영')
  );
$$;

create or replace function public.can_manage_settlements()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin_live() and exists (
    select 1 from public.admin_accounts
     where profile_id = auth.uid() and duty in ('전체', '운영')
  );
$$;

create or replace function public.can_manage_reservations()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin_live() and exists (
    select 1 from public.admin_accounts
     where profile_id = auth.uid() and duty in ('전체', '운영')
  );
$$;

create or replace function public.can_manage_opening_event()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin_live() and exists (
    select 1 from public.admin_accounts
     where profile_id = auth.uid() and duty in ('전체', '운영')
  );
$$;

-- ---------- 3. 관리자 목록·이력은 루트만 직접 조회 ----------
-- 직원은 자기 유형·프로필만 읽는다. RPC 를 우회한 테이블 조회도 같은 경계를 따른다.
-- 판정 함수는 (select ...) 로 감싸 행마다 다시 계산하지 않는다.
alter policy "admin_accounts_select_admin" on public.admin_accounts
  using ((select public.is_admin())
         and (profile_id = (select auth.uid()) or (select public.can_manage_admins())));

alter policy "admin_role_grants_select_admin" on public.admin_role_grants
  using ((select public.is_admin()) and (select public.can_manage_admins()));

alter policy "profiles_select_admin" on public.profiles
  using ((select public.is_admin())
         and (role <> 'ADMIN'::public.user_role
              or id = (select auth.uid())
              or (select public.can_manage_admins())));

-- 타인의 관리자 관리 기록(발급·말소·재발급·정지·목록 조회)은 루트만 본다.
alter policy "access_logs_select_admin" on public.access_logs
  using ((select public.is_admin()) and (
    actor_id = (select auth.uid())
    or (select public.can_manage_admins())
    or not (
      action in ('ADMIN_GRANT', 'ADMIN_REVOKE', 'ADMIN_PASSWORD_REISSUE',
                 'ADMIN_ACCOUNT_LIST', 'ADMIN_ROLE_HISTORY_LIST')
      or (action = 'ACCOUNT_STATUS' and public.is_admin_history_target(subject_id)))));

-- 나머지 is_admin() 정책은 판정 내용은 그대로 두고 행별 재평가만 없앤다.
alter policy "points_select_admin" on public.points using ((select public.is_admin()));
alter policy "partner_accounts_select_admin" on public.partner_accounts using ((select public.is_admin()));
alter policy "settlements_select_admin" on public.settlements using ((select public.is_admin()));
alter policy "payments_select_admin" on public.payments using ((select public.is_admin()));
alter policy "refund_requests_select_own" on public.refund_requests
  using ((select public.is_admin()) or exists (
    select 1 from public.reservations r
     where r.id = refund_requests.reservation_id and r.customer_id = auth.uid()));

-- ---------- 4. 부여 ----------
-- 루트 수를 바꾸는 함수(부여·말소·상태 변경)는 같은 잠금을 잡은 뒤 권한을 확인한다.
-- 두 루트가 동시에 서로를 말소해도 뒤 트랜잭션은 권한을 잃은 상태로 판정된다.
create or replace function public.admin_grant_role(
  p_target uuid, p_duty text default null, p_reason text default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_role public.user_role;
begin
  perform pg_advisory_xact_lock(hashtextextended('admin_root_guard', 0));
  if not public.can_issue_admin_duty(p_duty) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 or length(p_reason) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_target = auth.uid() then
    raise exception 'self_grant_forbidden' using errcode = '42501';
  end if;

  select role into v_role from public.profiles where id = p_target for update;
  if v_role is null then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;
  if v_role <> 'ADMIN'::public.user_role then
    if v_role <> 'USER'::public.user_role
       or exists (select 1 from public.reservations where customer_id = p_target)
       or exists (select 1 from public.partner_accounts where profile_id = p_target)
       or exists (select 1 from public.points where user_id = p_target) then
      raise exception 'target_not_dedicated' using errcode = '23514';
    end if;
  end if;

  update public.profiles set role = 'ADMIN'::public.user_role where id = p_target;
  insert into public.admin_accounts (profile_id, duty, granted_by)
  values (p_target, p_duty, auth.uid())
  on conflict (profile_id) do update
    set duty = excluded.duty, granted_by = excluded.granted_by, granted_at = now();
  insert into public.admin_role_grants (actor_id, target_id, action, reason)
  values (auth.uid(), p_target, 'GRANT', trim(p_reason));
  perform public.log_access('ADMIN_GRANT', 'profiles', p_target, p_target, trim(p_reason));
end;
$$;

-- ---------- 5. 말소 ----------
create or replace function public.admin_revoke_role(
  p_target uuid, p_reason text default null
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('admin_root_guard', 0));
  if not public.can_manage_admins() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_target = auth.uid() then
    raise exception 'self_revoke_forbidden' using errcode = '42501';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 or length(p_reason) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if exists (
       select 1 from public.profiles p
         join public.admin_accounts a on a.profile_id = p.id
        where p.id = p_target and a.duty = '전체'
          and p.role = 'ADMIN'::public.user_role
          and p.status = 'ACTIVE'::public.account_status)
     and (select count(*) from public.profiles p
            join public.admin_accounts a on a.profile_id = p.id
           where a.duty = '전체'
             and p.role = 'ADMIN'::public.user_role
             and p.status = 'ACTIVE'::public.account_status) <= 1 then
    raise exception 'last_root_admin' using errcode = '23514';
  end if;

  -- 말소한 업무 전용 계정은 이용자 계정으로도 쓰지 않도록 정지 상태로 둔다.
  update public.profiles
     set role = 'USER'::public.user_role,
         status = 'SUSPENDED'::public.account_status
   where id = p_target and role = 'ADMIN'::public.user_role;
  if not found then
    raise exception 'not_an_admin' using errcode = 'P0002';
  end if;
  delete from public.admin_accounts where profile_id = p_target;
  -- status 만으로는 비밀번호 로그인이 막히지 않는다. GoTrue 차단을 걸어 어느 화면에서도
  -- 로그인할 수 없게 한다(100년 — 영구 옵션이 없어 쓰는 상한. 탈퇴 잠금과 같다).
  update auth.users set banned_until = now() + interval '100 years' where id = p_target;
  -- 기존 로그인 세션(리프레시 토큰 포함)을 말소와 같은 트랜잭션에서 끊는다.
  delete from auth.sessions where user_id = p_target;

  insert into public.admin_role_grants (actor_id, target_id, action, reason)
  values (auth.uid(), p_target, 'REVOKE', trim(p_reason));
  perform public.log_access('ADMIN_REVOKE', 'profiles', p_target, p_target, trim(p_reason));
end;
$$;

-- ---------- 6. 계정 상태 변경 ----------
-- 관리자이거나 관리자였던 계정은 루트만. 이용자·파트너 대상은 기존처럼 활성 관리자면 된다.
create or replace function public.admin_set_account_status(
  p_target uuid, p_status public.account_status, p_reason text default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_is_admin boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('admin_root_guard', 0));
  if not public.is_admin_live() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_is_admin := exists (
      select 1 from public.profiles
       where id = p_target and role = 'ADMIN'::public.user_role)
    or exists (select 1 from public.admin_accounts where profile_id = p_target)
    -- 말소된 계정은 role 이 USER 라 이력으로 판정한다. 직원이 되살리지 못하게 한다.
    or exists (
      select 1 from public.admin_role_grants
       where target_id = p_target
         and action in ('GRANT'::public.admin_grant_action,
                        'REVOKE'::public.admin_grant_action));
  if v_is_admin and not public.can_manage_admins() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_target = auth.uid() then
    raise exception 'self_status_forbidden' using errcode = '42501';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 or length(p_reason) > 500
     or p_status is null
     or (v_is_admin and p_status not in (
           'ACTIVE'::public.account_status, 'SUSPENDED'::public.account_status)) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if p_status <> 'ACTIVE'::public.account_status
     and exists (
       select 1 from public.profiles p
         join public.admin_accounts a on a.profile_id = p.id
        where p.id = p_target and a.duty = '전체'
          and p.role = 'ADMIN'::public.user_role
          and p.status = 'ACTIVE'::public.account_status)
     and (select count(*) from public.profiles p
            join public.admin_accounts a on a.profile_id = p.id
           where a.duty = '전체'
             and p.role = 'ADMIN'::public.user_role
             and p.status = 'ACTIVE'::public.account_status) <= 1 then
    raise exception 'last_root_admin' using errcode = '23514';
  end if;

  update public.profiles set status = p_status where id = p_target;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;
  if v_is_admin and p_status <> 'ACTIVE'::public.account_status then
    delete from auth.sessions where user_id = p_target;
  end if;

  insert into public.admin_role_grants (actor_id, target_id, action, reason)
  values (
    auth.uid(), p_target,
    case when p_status = 'SUSPENDED'::public.account_status
         then 'SUSPEND'::public.admin_grant_action
         else 'RESTORE'::public.admin_grant_action end,
    trim(p_reason)
  );
  perform public.log_access('ACCOUNT_STATUS', 'profiles', p_target, p_target, trim(p_reason));
end;
$$;

-- ---------- 7. 임시 비밀번호 재발급 승인 ----------
-- 루트는 자기 자신을 뺀 모든 관리자에게 재발급할 수 있다(최초 변경 완료 여부 무관).
-- 재발급은 기존 비밀번호를 버리는 일이므로 기존 세션도 함께 끊는다.
create or replace function public.admin_authorize_password_reissue(
  p_target uuid, p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_admins() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_target = auth.uid() then
    raise exception 'self_reissue_forbidden' using errcode = '42501';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 or length(p_reason) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.profiles
     where id = p_target and role = 'ADMIN'::public.user_role
  ) then
    raise exception 'not_an_admin' using errcode = 'P0002';
  end if;

  delete from auth.sessions where user_id = p_target;
  insert into public.admin_role_grants (actor_id, target_id, action, reason)
  values (auth.uid(), p_target, 'REISSUE', trim(p_reason));
  perform public.log_access(
    'ADMIN_PASSWORD_REISSUE', 'profiles', p_target, p_target, trim(p_reason)
  );
end;
$$;

-- ---------- 8. 루트 전용 목록·이력 ----------
create or replace function public.admin_list_admin_accounts()
returns table (
  profile_id uuid,
  name text,
  email text,
  duty text,
  status text,
  must_change_password boolean,
  has_mfa boolean,
  granted_at timestamptz,
  granted_by_name text
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.can_manage_admins() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.log_access('ADMIN_ACCOUNT_LIST', 'admin_accounts', null, null, null);
  return query
    select p.id, p.name::text, p.email::text, a.duty, p.status::text,
           coalesce((u.raw_app_meta_data ->> 'must_change_password')::boolean, false),
           exists (select 1 from auth.mfa_factors f
                    where f.user_id = p.id and f.status = 'verified'),
           a.granted_at, g.name::text
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.admin_accounts a on a.profile_id = p.id
      left join public.profiles g on g.id = a.granted_by
     where p.role = 'ADMIN'::public.user_role
     order by (a.duty = '전체') desc nulls last, a.granted_at, p.id;
end;
$$;
revoke all on function public.admin_list_admin_accounts() from public, anon;
grant execute on function public.admin_list_admin_accounts() to authenticated;

create or replace function public.admin_list_role_grants(p_limit integer default 50)
returns table (
  id uuid,
  action text,
  reason text,
  created_at timestamptz,
  actor_name text,
  target_name text,
  target_email text
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.can_manage_admins() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.log_access('ADMIN_ROLE_HISTORY_LIST', 'admin_role_grants', null, null, null);
  return query
    select g.id, g.action::text, g.reason, g.created_at,
           actor.name::text, target.name::text, target.email::text
      from public.admin_role_grants g
      left join public.profiles actor on actor.id = g.actor_id
      left join public.profiles target on target.id = g.target_id
     -- 이용자·파트너 정지 내역은 관리자 권한 이력이 아니다.
     where public.is_admin_history_target(g.target_id)
     order by g.created_at desc, g.id
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;
revoke all on function public.admin_list_role_grants(integer) from public, anon;
grant execute on function public.admin_list_role_grants(integer) to authenticated;

-- ---------- 9. 본문에 duty 를 직접 적은 함수 ----------
-- 아래는 071 · 080 · 110 의 본문에서 duty 조건만 2계층으로 바꾼 것이다.

create or replace function public.admin_publish_review(
  p_source text,p_review_id uuid,p_subject_reference text,p_consenting_party text,
  p_evidence_reference text,p_authority_evidence_reference text,p_consented_at timestamptz,
  p_wording_version text,p_wording_snapshot text,p_allowed_items jsonb,
  p_title text,p_content text,p_contains_health_information boolean
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_consent uuid;
begin
  if not public.is_admin_live() or not exists(select 1 from public.admin_accounts where profile_id=auth.uid() and duty in ('전체','운영')) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_source is null or p_source not in ('site','provided') or p_contains_health_information is null
    or p_consented_at is null or p_consented_at>now() or p_consented_at+interval '3 years'<=now()
    or p_allowed_items is null or jsonb_typeof(p_allowed_items)<>'array' then
    raise exception 'invalid_consent' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements(p_allowed_items) t(item) where jsonb_typeof(item)<>'string' or length(trim(item #>> '{}'))<1) then
    raise exception 'invalid_allowed_items' using errcode='22023';
  end if;
  if p_contains_health_information and not coalesce((select health_enabled from public.review_publication_release where id),false) then
    raise exception 'health_publication_not_ready' using errcode='42501';
  end if;
  if not exists(select 1 from jsonb_array_elements_text(p_allowed_items) t(item) where item='후기 공개본') then
    raise exception 'public_text_not_consented' using errcode='22023';
  end if;
  if p_contains_health_information and jsonb_array_length(p_allowed_items)<2 then
    raise exception 'specific_health_items_required' using errcode='22023';
  end if;
  if (p_source='site' and not exists(select 1 from public.reviews where id=p_review_id))
    or (p_source='provided' and not exists(select 1 from public.imported_reviews where id=p_review_id)) then
    raise exception 'review_not_found' using errcode='P0002';
  end if;
  -- 증빙 참조는 비공개 보관소 식별자다. URL·증빙 본문을 공개 API에 포함하지 않는다.
  insert into public.review_publication_consents(source,review_id,subject_reference,consenting_party,
    evidence_reference,authority_evidence_reference,wording_version,wording_snapshot,
    consented_at,expires_at,allowed_items,verified_by)
  values(p_source,p_review_id,p_subject_reference,p_consenting_party,p_evidence_reference,
    p_authority_evidence_reference,p_wording_version,p_wording_snapshot,p_consented_at,
    p_consented_at+interval '3 years',p_allowed_items,auth.uid()) returning id into v_consent;
  insert into public.review_publications(source,review_id,consent_id,title,content,contains_health_information)
  values(p_source,p_review_id,v_consent,p_title,p_content,p_contains_health_information)
  on conflict(source,review_id) do update set consent_id=excluded.consent_id,title=excluded.title,
    content=excluded.content,contains_health_information=excluded.contains_health_information;
  if p_source='provided' then update public.imported_reviews set published=true where id=p_review_id; end if;
  perform public.log_access('REVIEW_PUBLICATION_APPROVED','review_publication_consents',v_consent,null,'Verified separate publication consent');
  return v_consent;
end $$;

create or replace function public.admin_withdraw_review_publication(p_consent_id uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.is_admin_live() or not exists(select 1 from public.admin_accounts where profile_id=auth.uid() and duty in ('전체','운영')) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_reason is null or length(trim(p_reason))<5 or length(p_reason)>500 then
    raise exception 'withdrawal_reason_required' using errcode='22023';
  end if;
  update public.review_publication_consents set withdrawn_at=now(),withdrawal_reason=trim(p_reason)
    where id=p_consent_id and withdrawn_at is null;
  if not found then raise exception 'consent_not_active' using errcode='P0002'; end if;
  perform public.log_access('REVIEW_PUBLICATION_WITHDRAWN','review_publication_consents',p_consent_id,null,'Publication consent withdrawn');
end $$;

create or replace function public.admin_review_publication_queue(p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rows jsonb;
begin
 if not public.is_admin_live() or not exists(select 1 from public.admin_accounts where profile_id=auth.uid() and duty in ('전체','운영')) then
  raise exception 'forbidden' using errcode='42501';
 end if;
 if p_reason is null or char_length(trim(p_reason)) not between 5 and 500 then raise exception 'reason_required'; end if;
 perform public.log_access('REVIEW_PUBLICATION_QUEUE','imported_reviews',null,null,trim(p_reason));
 select coalesce(jsonb_agg(to_jsonb(r) order by r.published_on desc,r.id),'[]') into rows from (
  select i.id,i.title,i.content,i.author_masked,i.plan,i.rating,i.published_on,
   p.consent_id,p.title as public_title,p.content as public_content,p.contains_health_information,
   c.consented_at,c.expires_at,c.withdrawn_at
  from public.imported_reviews i
  left join public.review_publications p on p.source='provided' and p.review_id=i.id
  left join public.review_publication_consents c on c.id=p.consent_id
  where i.source_key like 'provided-pdf-20261004-%'
 ) r;
 return jsonb_build_object('reviews',rows,'healthEnabled',coalesce((select health_enabled from public.review_publication_release where id),false));
end; $$;

create or replace function public.record_service_exception_resolution(p_service uuid,p_actor uuid,p_verified jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare s public.services; d public.service_exception_resolutions; tx record; v jsonb;
 base_id uuid; refunded integer; net_cash integer; customer uuid; restore_skipped boolean:=false;
begin
 if not exists(select 1 from public.profiles p join public.admin_accounts a on a.profile_id=p.id
   join auth.users u on u.id=p.id
   where p.id=p_actor and p.role='ADMIN' and p.status='ACTIVE' and a.duty in ('전체','운영')
    and coalesce((u.raw_app_meta_data->>'must_change_password')::boolean,false)=false)
  then raise exception 'forbidden' using errcode='42501'; end if;
 select * into s from public.services where id=p_service for update;
 select * into d from public.service_exception_resolutions where service_id=p_service for update;
 if d.service_id is null then raise exception 'decision_required'; end if;
 if d.resolved_at is not null then return; end if;
 if s.status<>'ENDED' or s.no_show then raise exception 'invalid_service_state'; end if;
 perform 1 from public.reservations where id=s.reservation_id for update;
 perform 1 from public.payments where reservation_id=s.reservation_id order by id for update;
 if jsonb_typeof(p_verified) is distinct from 'array'
  or jsonb_array_length(p_verified)<>(select count(*) from public.service_exception_transactions where service_id=s.id)
  or exists(select 1 from public.payments p where p.reservation_id=s.reservation_id and p.status='PAID'
    and not exists(select 1 from public.service_exception_transactions t where t.payment_id=p.id and t.service_id=s.id))
  or exists(select 1 from public.payments where reservation_id=s.reservation_id and status='PENDING')
  or exists(select 1 from public.refund_requests where reservation_id=s.reservation_id)
  or exists(select 1 from public.settlements where service_id=s.id)
  then raise exception 'financial_state_changed'; end if;
 for tx in select x.*,p.order_id,p.transaction_id,p.gross_amount,p.discount_amount,p.status,p.type
  from public.service_exception_transactions x join public.payments p on p.id=x.payment_id where x.service_id=s.id loop
  select value into v from jsonb_array_elements(p_verified) where value->>'paymentId'=tx.payment_id::text;
  if v is null or tx.status<>'PAID' or tx.gross_amount-tx.discount_amount<>tx.cash
   or v->>'orderId' is distinct from tx.order_id
   or v->>'transactionId' is distinct from tx.transaction_id
   or (v->>'cash')::integer is distinct from tx.cash
   or (v->>'balance')::integer is distinct from tx.target_balance
   then raise exception 'pg_verification_mismatch'; end if;
 end loop;
 -- 보류 해제·환불 원장·최종 정산·완료·알림을 하나의 트랜잭션에서 처리한다.
 update public.service_exception_resolutions set resolved_at=now(),resolved_by=p_actor where service_id=s.id;
 for tx in select x.*,p.reservation_id from public.service_exception_transactions x join public.payments p on p.id=x.payment_id where x.service_id=s.id loop
  refunded:=tx.cash-tx.target_balance;
  if refunded>0 then
   insert into public.payments(reservation_id,type,status,order_id,gross_amount,discount_amount,commission_amount,payout_amount,paid_at)
    values(s.reservation_id,'REFUND','PAID','EX-'||tx.payment_id::text,-refunded,0,-refunded,0,now());
  end if;
 end loop;
 select payment_id into base_id from public.service_exception_transactions t join public.payments p on p.id=t.payment_id
  where t.service_id=s.id and p.type='BASE';
 -- 승인 총액·할인은 보존한다. 분배만 확정하고 환불로 지급액을 이중 차감하지 않는다.
 update public.payments set payout_amount=case when id=base_id then d.partner_payout else 0 end,
   commission_amount=gross_amount-discount_amount-case when id=base_id then d.partner_payout else 0 end
  where reservation_id=s.reservation_id and status='PAID' and type<>'REFUND';
 select sum(gross_amount-discount_amount)::integer into net_cash from public.payments where reservation_id=s.reservation_id and status='PAID';
 if net_cash<>d.final_cash or (select sum(payout_amount) from public.payments where reservation_id=s.reservation_id and status='PAID')<>d.partner_payout then raise exception 'ledger_mismatch'; end if;
 insert into public.settlements(service_id,partner_id,amount,fee,net,payment_id,reason)
  values(s.id,s.partner_id,net_cash,net_cash-d.partner_payout,d.partner_payout,base_id,'SERVICE_EXCEPTION');
 update public.reservations set final_amount=d.final_cash,status=case when d.decision='UNAVAILABLE' then 'CANCELLED'::public.reservation_status else 'COMPLETED'::public.reservation_status end
  where id=s.reservation_id returning customer_id into customer;
 if d.decision='UNAVAILABLE' then perform public.release_points(base_id); end if;
 if d.restore_benefit then
  perform 1 from public.opening_campaign where id for update;
  if public.opening_event_ended() then
   update public.service_exception_resolutions set restore_benefit=false where service_id=s.id;
   restore_skipped:=true;
  else
   update public.opening_event_claims set state='RELEASED',restored_at=now(),restored_by=p_actor,
    restored_reason=d.reason||' / 증빙: '||d.evidence_reference,restored_sequence=sequence,restored_confirmed_at=confirmed_at,sequence=null,confirmed_at=null
    where reservation_id=s.reservation_id and state='USED';
   if found then update public.opening_campaign set used_count=used_count-1,updated_at=now() where id; end if;
  end if;
 end if;
 update public.services set status='COMPLETED' where id=s.id;
 insert into public.notifications(recipient_id,type,title,body,link,dedupe_key)
  values(customer,'SERVICE_EXCEPTION_RESOLVED','서비스 종료 확인이 완료되었어요',
   '최종 현금 청구액 '||d.final_cash||'원, 현금 환불액 '||greatest(d.cash_before-d.final_cash,0)||'원으로 확인되었습니다.',
   '/mypage/reservations/'||s.reservation_id::text,'exception-resolved:'||s.id::text);
 -- 서버 JWT에는 auth.uid()가 없으므로 실제 검증 담당자를 명시해 기록한다.
 insert into public.access_logs(actor_id,actor_role,subject_id,action,target_table,target_id,reason)
 values(p_actor,'ADMIN',s.partner_id,'SERVICE_EXCEPTION_RESOLVE','services',s.id,
  d.reason||' / 증빙: '||d.evidence_reference||' / 현금: '||d.final_cash||' / 지급: '||d.partner_payout
   ||case when restore_skipped then ' / 혜택 복원: 행사 종료로 생략(계획 시 복원 선택)' else '' end);
end $$;
