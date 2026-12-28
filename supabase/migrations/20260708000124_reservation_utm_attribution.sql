-- #336 예약별 최초 유입 경로(first-touch UTM) 저장.
--
-- 근거 조항 (개인정보처리방침):
--   - 제1조 6호 : "이용자가 선택적으로 동의한 경우 광고·마케팅 성과 측정"
--   - 제2조(자동수집정보) : "선택적 쿠키 동의 시 분석·광고용 식별정보"
--   - 제8조 ② : 분석·광고 목적의 기술은 이용자가 쿠키 배너에서 동의한 경우에만 사용한다.
--   → 동의 판단은 브라우저가 한다(동의한 방문자만 값을 보낸다). DB 는 받은 값의 형식·길이만 제한한다.
--   - 제5조 ② [단계 2] : 파트너 제공 항목에 광고 식별정보는 없다. reservations 는 확정 파트너가 행 전체를 읽으므로
--     (reservations_select_partner + 테이블 단위 SELECT) 별도 테이블에 두고 고객·파트너 권한을 모두 회수한다.
--     쓰기는 서비스 권한(서버 액션 createReservation), 읽기는 관리자 상세 RPC 만.
--   - 제4조 : 예약 기본정보 보유기간(서비스 종료 후 3년)보다 짧게, 예약 생성 후 1년이 지나면 삭제한다
--     (기획 확정). 3년 파기(personal_data_purged_at)가 먼저 닿으면 그때도 삭제한다(안전망).
--   - 제12조 ①② : 동의 철회 요청에 필요한 조치 — 회원은 clear_my_reservation_attribution() 으로 본인 예약분을 지운다.

create table public.reservation_attributions (
  reservation_id uuid primary key references public.reservations(id) on delete cascade,
  first_touch_utm_source text
    check (first_touch_utm_source is null
           or (char_length(first_touch_utm_source) between 1 and 100 and first_touch_utm_source !~ '[[:cntrl:]]')),
  first_touch_utm_medium text
    check (first_touch_utm_medium is null
           or (char_length(first_touch_utm_medium) between 1 and 100 and first_touch_utm_medium !~ '[[:cntrl:]]')),
  first_touch_utm_campaign text
    check (first_touch_utm_campaign is null
           or (char_length(first_touch_utm_campaign) between 1 and 100 and first_touch_utm_campaign !~ '[[:cntrl:]]')),
  first_touch_utm_content text
    check (first_touch_utm_content is null
           or (char_length(first_touch_utm_content) between 1 and 100 and first_touch_utm_content !~ '[[:cntrl:]]')),
  first_touch_utm_term text
    check (first_touch_utm_term is null
           or (char_length(first_touch_utm_term) between 1 and 100 and first_touch_utm_term !~ '[[:cntrl:]]')),
  first_touch_fbclid text
    check (first_touch_fbclid is null
           or (char_length(first_touch_fbclid) between 1 and 300 and first_touch_fbclid ~ '^[A-Za-z0-9_.~-]+$')),
  first_touch_gclid text
    check (first_touch_gclid is null
           or (char_length(first_touch_gclid) between 1 and 300 and first_touch_gclid ~ '^[A-Za-z0-9_.~-]+$')),
  first_touch_landing_path text
    check (first_touch_landing_path is null or first_touch_landing_path ~ '^/[A-Za-z0-9/_.~%-]{0,199}$'),
  first_touch_seen_at timestamptz
);
comment on table public.reservation_attributions is
  '예약의 최초 유입 경로. 쿠키 동의 방문자만 기록(처리방침 제2조·제8조 ②). 예약 생성 1년 후 삭제.';
alter table public.reservation_attributions enable row level security;
revoke all on table public.reservation_attributions from public, anon, authenticated;
grant all on table public.reservation_attributions to service_role;

-- 안전망 — 예약 개인정보 3년 파기(처리방침 제4조)가 1년 파기보다 먼저 지나간 행도 남지 않게,
-- 파기 표시(personal_data_purged_at)가 찍히는 순간에 삭제한다.
create function public.delete_purged_reservation_attribution()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.personal_data_purged_at is not null and old.personal_data_purged_at is null then
    delete from public.reservation_attributions where reservation_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.delete_purged_reservation_attribution() from public, anon, authenticated;
create trigger trg_delete_purged_reservation_attribution
  after update of personal_data_purged_at on public.reservations
  for each row execute function public.delete_purged_reservation_attribution();

-- 1년 파기 — 예약 생성 후 1년이 지난 예약의 유입 경로를 삭제한다. 매일 실행한다(마이그레이션 90 과 같은 방식).
create function public.purge_expired_reservation_attribution()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  delete from public.reservation_attributions a
   using public.reservations r
   where r.id = a.reservation_id and r.created_at < now() - interval '1 year';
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
create function public.clear_my_reservation_attribution()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.reservation_attributions a
   using public.reservations r
   where r.id = a.reservation_id and r.customer_id = auth.uid();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.clear_my_reservation_attribution() from public, anon;
grant execute on function public.clear_my_reservation_attribution() to authenticated;

-- 관리자 상세 — 마이그레이션 122 본문(권한 검사·접속기록) 그대로에 유입 경로만 예약 JSON 에 합친다.
create or replace function public.admin_get_direct_reservation(p_reservation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not public.can_manage_reservations() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.reservations where id = p_reservation and matching_mode = 'admin_direct';
  if not found then raise exception 'reservation_not_found' using errcode = 'P0002'; end if;
  perform public.log_access('RESERVATION_DIRECT_VIEW', 'reservations', p_reservation,
    (select customer_id from public.reservations where id = p_reservation), '직접 배정 예약 상세 조회');

  select jsonb_build_object(
    'reservation', to_jsonb(r) || coalesce((select to_jsonb(a) - 'reservation_id'
                from public.reservation_attributions a where a.reservation_id = r.id), '{}'::jsonb),
    'intake', (select to_jsonb(i) from public.reservation_intakes i where i.reservation_id = r.id),
    'refund', (select to_jsonb(f) from public.reservation_refunds f where f.reservation_id = r.id),
    'payment', (select jsonb_build_object('id', p.id, 'status', p.status, 'gross', p.gross_amount,
                  'discount', p.discount_amount, 'campaign_discount', p.campaign_discount_amount,
                  'paid_at', p.paid_at)
                from public.payments p where p.reservation_id = r.id and p.type = 'BASE'
                order by (p.status = 'PAID') desc, p.created_at desc limit 1),
    'service', (select jsonb_build_object('id', s.id, 'status', s.status, 'started_at', s.started_at, 'partner_id', s.partner_id)
                from public.services s where s.reservation_id = r.id),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at, e.id)
                from public.reservation_events e where e.reservation_id = r.id), '[]'::jsonb)
  ) into v
  from public.reservations r where r.id = p_reservation;
  return v;
end $$;
revoke all on function public.admin_get_direct_reservation(uuid) from public, anon;
grant execute on function public.admin_get_direct_reservation(uuid) to authenticated;
