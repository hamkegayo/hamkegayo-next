-- #355 루트(duty=전체) 단독 정산과 타인 발급 이체 파일의 대체 재다운로드.
--
--  루트 : 본인 승인·생성 배치의 발급·지급 완료 기록, 타인 발급 배치의 재다운로드 허용
--  운영 : 2인 교차 검증(승인자·생성자 분리)과 최초 발급자 재다운로드 제한 유지
--
-- 승인자 불명(approved_by is null), 배치 상태, 결제·금액 검증, 계좌 원문 파기는 전원에게 그대로다.
-- 행 잠금 순서(배치 → 정산 id 순)는 68·74 를 그대로 둔다. 기존 마이그레이션은 수정하지 않는다.
-- 근거: 개인정보처리방침 제13조(접근권한 관리·접근통제). 예외 처리는 access_logs 사유 앞에 표시한다.

comment on column public.transfer_batches.issued_by is
  '이체 파일 최초 발급자. 루트의 대체 재다운로드에도 바뀌지 않으며, 실제 다운로드한 사람은 access_logs 에 남는다. 루트가 아니면 배치 생성자와 달라야 한다.';

-- ---------- 이체 파일 발급 ----------
create or replace function public.admin_issue_transfer_file_before_approver_guard(
  p_batch_id uuid, p_reason text
)
returns table (
  batch_code text,
  item_id uuid,
  bank_code text,
  bank_name text,
  account_number text,
  holder_name text,
  amount integer,
  memo text
)
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.transfer_batch_status;
  v_creator uuid;
  v_issuer uuid;
  v_root boolean;
  v_tag text := '';
begin
  if not public.can_manage_settlements() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  -- '[루트' 는 아래에서 붙이는 감사 표시다. 입력 사유가 흉내 내면 접속기록에서 구분할 수 없다.
  if p_reason ~ '^[[:space:]]*\[루트' then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  v_root := public.can_manage_admins();

  select b.status, b.created_by, b.issued_by
    into v_status, v_creator, v_issuer
    from public.transfer_batches b
   where b.id = p_batch_id
   for update;
  if not found then
    raise exception 'batch_not_found' using errcode = 'P0002';
  end if;
  if v_status not in (
       'DRAFT'::public.transfer_batch_status,
       'FILE_ISSUED'::public.transfer_batch_status
     ) then
    raise exception 'batch_not_issuable' using errcode = '23514';
  end if;
  -- 배치 생성과 계좌 원문 반출을 한 사람이 모두 수행하지 못하게 한다(루트 제외).
  if not v_root and v_creator = auth.uid() then
    raise exception 'second_admin_required' using errcode = '42501';
  end if;
  -- 재다운로드는 최초 발급자에게만 허용해 계좌번호 접근자를 늘리지 않는다(루트 제외).
  if not v_root and v_issuer is not null and v_issuer <> auth.uid() then
    raise exception 'issuer_mismatch' using errcode = '42501';
  end if;
  -- 결과 기록 RPC와 동일하게 배치 → 정산 UUID 순서로 잠근다.
  -- 보류/환불 등 상태 변경이 발급과 동시에 일어나지 않게 확인 전에 잠근다.
  perform st.id from public.settlements st
    join public.transfer_batch_settlements bs on bs.settlement_id = st.id
   where bs.batch_id = p_batch_id order by st.id for update of st;
  if not exists (
    select 1 from public.transfer_batch_settlements bs where bs.batch_id = p_batch_id
  ) or exists (
    select 1 from public.transfer_batch_settlements bs
    join public.settlements st on st.id = bs.settlement_id
    where bs.batch_id = p_batch_id
      and st.status <> 'APPROVED'::public.settlement_status
  ) then
    raise exception 'settlement_not_approved_in_batch' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.transfer_batch_items bi
     where bi.batch_id = p_batch_id
       and (
         bi.bank_name ~ '^[[:space:]]*[=+@-]'
         or bi.holder_name ~ '^[[:space:]]*[=+@-]'
       )
  ) then
    raise exception 'unsafe_csv_value' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.transfer_batch_settlements bs
    where bs.batch_id = p_batch_id
      and not public.settlement_payment_ready(bs.settlement_id)
  ) then
    raise exception 'unpaid_settlement_in_batch' using errcode = '23514';
  end if;

  -- 두 예외는 따로 판정한다. 함께 해당하면 표시를 둘 다 남긴다.
  if v_root and v_issuer is not null and v_issuer <> auth.uid() then
    v_tag := '[루트 대체 재다운로드] ';
  end if;
  if v_root and (
    v_creator = auth.uid()
    or exists (
      select 1 from public.transfer_batch_settlements bs
      join public.settlements st on st.id = bs.settlement_id
      where bs.batch_id = p_batch_id and st.approved_by = auth.uid()
    )
  ) then
    v_tag := v_tag || '[루트 단독] ';
  end if;

  update public.transfer_batches
     set status = 'FILE_ISSUED'::public.transfer_batch_status,
         issued_by = coalesce(issued_by, auth.uid()),
         issued_at = coalesce(issued_at, now()),
         last_downloaded_at = now()
   where id = p_batch_id;

  perform public.log_access(
    'TRANSFER_FILE_DOWNLOAD', 'transfer_batches', p_batch_id, null,
    v_tag || btrim(p_reason)
  );

  return query
  select b.code, bi.id, bi.bank_code, bi.bank_name, bi.account_number,
         bi.holder_name, bi.amount,
         left('함께가요 ' || b.code, 20)
    from public.transfer_batches b
    join public.transfer_batch_items bi on bi.batch_id = b.id
   where b.id = p_batch_id
   order by bi.partner_id;
end;
$$;

create or replace function public.admin_issue_transfer_file(p_batch_id uuid,p_reason text)
returns table(batch_code text,item_id uuid,bank_code text,bank_name text,account_number text,holder_name text,amount integer,memo text)
language plpgsql security definer set search_path='' as $$
declare v_root boolean;
begin
  if not public.can_manage_settlements() then raise exception 'forbidden' using errcode='42501'; end if;
  v_root := public.can_manage_admins();
  perform 1 from public.transfer_batches where id=p_batch_id for update;
  perform st.id from public.settlements st join public.transfer_batch_settlements bs on bs.settlement_id=st.id
    where bs.batch_id=p_batch_id order by st.id for update of st;
  if exists(select 1 from public.settlements st join public.transfer_batch_settlements bs on bs.settlement_id=st.id
    where bs.batch_id=p_batch_id and st.status='APPROVED' and (st.approved_by is null or (not v_root and st.approved_by=auth.uid()))) then
    raise exception 'independent_approver_required' using errcode='42501';
  end if;
  return query select * from public.admin_issue_transfer_file_before_approver_guard(p_batch_id,p_reason);
end $$;

comment on function public.admin_issue_transfer_file(uuid, text) is
  'MFA 정산 담당자가 이체 CSV를 발급한다. 루트가 아니면 승인자·생성자와 발급자를 분리한다. 모든 다운로드를 기록한다.';

-- ---------- 지급 결과 기록 ----------
create or replace function public.admin_record_transfer_result_before_approver_guard(
  p_batch_id uuid, p_status text, p_reference text, p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare v_batch public.transfer_batches; v_ids uuid[]; v_count integer; v_total integer; v_tag text := '';
begin
  if not public.can_manage_settlements() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('COMPLETED', 'CANCELLED')
     or length(btrim(coalesce(p_reference, ''))) not between 5 and 200
     or length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_batch from public.transfer_batches where id = p_batch_id for update;
  if not found then raise exception 'batch_not_found' using errcode = 'P0002'; end if;
  if v_batch.status not in ('DRAFT', 'FILE_ISSUED')
     or (p_status = 'COMPLETED' and v_batch.status <> 'FILE_ISSUED') then
    raise exception 'batch_not_recordable' using errcode = '23514';
  end if;
  perform 1 from public.settlements st
    join public.transfer_batch_settlements bs on bs.settlement_id = st.id
    where bs.batch_id = p_batch_id order by st.id for update of st;
  select array_agg(st.id order by st.id), count(*), sum(st.net)::integer
    into v_ids, v_count, v_total from public.settlements st
    join public.transfer_batch_settlements bs on bs.settlement_id = st.id
    where bs.batch_id = p_batch_id;
  if v_count <> v_batch.settlement_count or v_total is distinct from v_batch.total_net
     or exists (select 1 from public.settlements st where st.id = any(v_ids)
       and (st.status <> 'APPROVED' or (p_status = 'COMPLETED' and not public.settlement_payment_ready(st.id)))) then
    raise exception 'settlement_not_recordable' using errcode = '23514';
  end if;
  if p_status = 'COMPLETED' and public.can_manage_admins()
     and exists (select 1 from public.settlements st
       where st.id = any(v_ids) and st.approved_by = auth.uid()) then
    v_tag := '[루트 단독] ';
  end if;
  insert into public.transfer_batch_results(batch_id, status, recorded_by, reference, reason, settlement_ids)
    values (p_batch_id, p_status::public.transfer_batch_status, auth.uid(), btrim(p_reference), btrim(p_reason), v_ids);
  if p_status = 'COMPLETED' then
    update public.settlements set status = 'PAID', paid_at = now(), settled_at = now() where id = any(v_ids);
  else
    -- 미지급 취소 건은 재편입 가능. 원래 연결은 결과 이력의 UUID 배열에 보존한다.
    delete from public.transfer_batch_settlements where batch_id = p_batch_id;
  end if;
  update public.transfer_batches set status = p_status::public.transfer_batch_status where id = p_batch_id;
  -- 마이그레이션 62의 트리거가 같은 트랜잭션에서 account_number를 NULL로 만든다.
  perform public.log_access('TRANSFER_RESULT_RECORD', 'transfer_batches', p_batch_id, null,
    v_tag || p_status || ' / ' || btrim(p_reference) || ' / ' || btrim(p_reason));
end;
$$;

create or replace function public.admin_record_transfer_result(p_batch_id uuid,p_status text,p_reference text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_root boolean;
begin
  if not public.can_manage_settlements() then raise exception 'forbidden' using errcode='42501'; end if;
  v_root := public.can_manage_admins();
  perform 1 from public.transfer_batches where id=p_batch_id for update;
  perform st.id from public.settlements st join public.transfer_batch_settlements bs on bs.settlement_id=st.id
    where bs.batch_id=p_batch_id order by st.id for update of st;
  if p_status='COMPLETED' and exists(select 1 from public.settlements st join public.transfer_batch_settlements bs on bs.settlement_id=st.id
    where bs.batch_id=p_batch_id and st.status='APPROVED' and (st.approved_by is null or (not v_root and st.approved_by=auth.uid()))) then
    raise exception 'independent_approver_required' using errcode='42501';
  end if;
  perform public.admin_record_transfer_result_before_approver_guard(p_batch_id,p_status,p_reference,p_reason);
end $$;

-- ---------- 배치 목록: 최초 파일 발급자·발급 시각 ----------
-- 대체 재다운로드 전에 누가 언제 파일을 받았는지 확인할 수 있게 한다.
-- 반환 컬럼이 바뀌면 create or replace 를 쓸 수 없어 지우고 다시 만든다(실행 권한도 다시 건다).
drop function if exists public.admin_list_transfer_batches(integer);
create function public.admin_list_transfer_batches(
  p_limit integer default 100
)
returns table (
  id uuid,
  code text,
  status public.transfer_batch_status,
  reason text,
  settlement_count integer,
  partner_count integer,
  total_net integer,
  created_by_name text,
  created_at timestamptz,
  issued_by_name text,
  issued_at timestamptz
)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_settlements() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.log_access('TRANSFER_BATCH_LIST', 'transfer_batches', null, null, null);
  return query
  select b.id, b.code, b.status, b.reason, b.settlement_count,
         b.partner_count, b.total_net, p.name, b.created_at, i.name, b.issued_at
    from public.transfer_batches b
    join public.profiles p on p.id = b.created_by
    left join public.profiles i on i.id = b.issued_by
   order by b.created_at desc
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;
revoke all on function public.admin_list_transfer_batches(integer) from public, anon;
grant execute on function public.admin_list_transfer_batches(integer) to authenticated;
