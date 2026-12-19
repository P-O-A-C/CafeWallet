-- POAC WALLET: Dina's Corner visit-card rule
-- One stamp per visit; a card holds ten stamps.
-- Existing customers, memberships, points, branches and provider records are not deleted.
-- Run once (safe to re-run) in Supabase SQL Editor as a database owner.
begin;

alter table public.poac_wallet_loyalty_programs
  add column if not exists earn_mode text not null default 'purchase',
  add column if not exists stamps_per_visit integer not null default 1,
  add column if not exists max_stamps_per_card integer not null default 10;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'poac_wallet_programs_earn_mode_check'
      and conrelid = 'public.poac_wallet_loyalty_programs'::regclass
  ) then
    alter table public.poac_wallet_loyalty_programs
      add constraint poac_wallet_programs_earn_mode_check
      check (earn_mode in ('purchase','visit'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'poac_wallet_programs_stamps_per_visit_check'
      and conrelid = 'public.poac_wallet_loyalty_programs'::regclass
  ) then
    alter table public.poac_wallet_loyalty_programs
      add constraint poac_wallet_programs_stamps_per_visit_check
      check (stamps_per_visit > 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'poac_wallet_programs_max_stamps_check'
      and conrelid = 'public.poac_wallet_loyalty_programs'::regclass
  ) then
    alter table public.poac_wallet_loyalty_programs
      add constraint poac_wallet_programs_max_stamps_check
      check (max_stamps_per_card > 0);
  end if;
end $$;

create table if not exists public.poac_wallet_visit_stamps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  membership_id uuid not null,
  branch_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  stamp_number integer not null check (stamp_number > 0),
  stamps_added integer not null default 1 check (stamps_added > 0),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, membership_id)
    references public.poac_wallet_memberships(tenant_id, id) on delete cascade,
  foreign key (tenant_id, branch_id)
    references public.poac_wallet_branches(tenant_id, id)
);

create index if not exists idx_poac_wallet_visit_stamps_membership_time
  on public.poac_wallet_visit_stamps(tenant_id, membership_id, created_at desc);

create or replace function public.poac_wallet_reject_visit_stamp_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'visit stamp history is append-only';
end;
$$;

drop trigger if exists trg_poac_wallet_visit_stamps_immutable
  on public.poac_wallet_visit_stamps;
create trigger trg_poac_wallet_visit_stamps_immutable
before update or delete on public.poac_wallet_visit_stamps
for each row execute function public.poac_wallet_reject_visit_stamp_mutation();

-- Customers need to read the program settings for their own wallet card.
drop policy if exists poac_wallet_programs_member_read on public.poac_wallet_loyalty_programs;
create policy poac_wallet_programs_member_read
on public.poac_wallet_loyalty_programs
for select
using (
  public.poac_wallet_has_tenant_role(tenant_id)
  or exists (
    select 1 from public.poac_wallet_memberships m
    where m.tenant_id = poac_wallet_loyalty_programs.tenant_id
      and m.program_id = poac_wallet_loyalty_programs.id
      and public.poac_wallet_is_tenant_customer(m.tenant_id, m.customer_id)
  )
);

alter table public.poac_wallet_visit_stamps enable row level security;
drop policy if exists poac_wallet_visit_stamps_read on public.poac_wallet_visit_stamps;
create policy poac_wallet_visit_stamps_read
on public.poac_wallet_visit_stamps
for select
using (
  public.poac_wallet_has_tenant_role(tenant_id, array['owner','manager','staff','cashier','analyst'])
  or exists (
    select 1
    from public.poac_wallet_memberships m
    where m.tenant_id = poac_wallet_visit_stamps.tenant_id
      and m.id = poac_wallet_visit_stamps.membership_id
      and public.poac_wallet_is_tenant_customer(m.tenant_id, m.customer_id)
  )
);
revoke all on public.poac_wallet_visit_stamps from anon, authenticated;
grant select on public.poac_wallet_visit_stamps to authenticated;

-- Configure only Dina's existing loyalty program. Other tenants keep purchase-based defaults.
do $$
declare
  v_rows integer;
begin
  update public.poac_wallet_loyalty_programs
  set earn_mode = 'visit',
      stamps_per_visit = 1,
      max_stamps_per_card = 10
  where id = 'd6399422-d540-4181-8e67-5059c0964f79'::uuid
    and tenant_id = '2022386a-6457-43f9-bb64-e8dc583bb680'::uuid;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Dina loyalty program was not found; expected exactly one program, updated % rows', v_rows;
  end if;
end $$;

create or replace function public.poac_wallet_record_visit(
  p_membership_id uuid,
  p_branch_id uuid,
  p_idempotency_key text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_program uuid;
  v_current integer;
  v_status text;
  v_mode text;
  v_per_visit integer;
  v_max integer;
  v_existing public.poac_wallet_visit_stamps%rowtype;
  v_stamp_id uuid;
  v_new_balance integer;
  v_customer uuid;
begin
  if auth.uid() is null then
    raise exception 'authentication required';
  end if;
  if p_branch_id is null then
    raise exception 'branch is required to record a visit';
  end if;
  if coalesce(length(trim(p_idempotency_key)), 0) < 8 then
    raise exception 'idempotency key must be at least 8 characters';
  end if;

  select m.tenant_id, m.program_id, m.stamps_balance, m.status, m.customer_id
  into v_tenant, v_program, v_current, v_status, v_customer
  from public.poac_wallet_memberships m
  where m.id = p_membership_id
  for update;

  if v_tenant is null then
    raise exception 'membership not found';
  end if;
  if v_status <> 'active' then
    raise exception 'membership is not active';
  end if;
  if not public.poac_wallet_has_tenant_role(v_tenant, array['owner','manager','staff','cashier']) then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from public.poac_wallet_tenants t
    where t.id = v_tenant and t.status = 'active'
  ) then
    raise exception 'business is not active';
  end if;
  if not public.poac_wallet_is_tenant_subscription_active(v_tenant) then
    raise exception 'business subscription is not active';
  end if;
  if not exists (
    select 1 from public.poac_wallet_branches b
    where b.id = p_branch_id and b.tenant_id = v_tenant and b.is_active
  ) then
    raise exception 'active branch not found for this business';
  end if;

  select lp.earn_mode, lp.stamps_per_visit, lp.max_stamps_per_card
  into v_mode, v_per_visit, v_max
  from public.poac_wallet_loyalty_programs lp
  where lp.id = v_program and lp.tenant_id = v_tenant and lp.is_active;
  if not found then
    raise exception 'active loyalty program not found';
  end if;
  if v_mode <> 'visit' then
    raise exception 'this loyalty program is not configured for visit stamps';
  end if;

  select * into v_existing
  from public.poac_wallet_visit_stamps
  where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.membership_id <> p_membership_id or v_existing.branch_id <> p_branch_id then
      raise exception 'idempotency key was already used for a different visit';
    end if;
    return jsonb_build_object(
      'visit_stamp_id', v_existing.id,
      'stamp_balance', v_current,
      'max_stamps', v_max,
      'remaining', greatest(v_max - v_current, 0),
      'card_complete', v_current >= v_max,
      'duplicate', true
    );
  end if;

  if v_current >= v_max then
    raise exception 'loyalty card is complete; reward and next-card cycle must be configured';
  end if;
  v_new_balance := v_current + v_per_visit;
  if v_new_balance > v_max then
    raise exception 'visit would exceed the card limit';
  end if;

  update public.poac_wallet_memberships
  set stamps_balance = v_new_balance
  where id = p_membership_id;

  insert into public.poac_wallet_visit_stamps(
    tenant_id, membership_id, branch_id, actor_user_id,
    stamp_number, stamps_added, idempotency_key
  ) values (
    v_tenant, p_membership_id, p_branch_id, auth.uid(),
    v_new_balance, v_per_visit, p_idempotency_key
  ) returning id into v_stamp_id;

  insert into public.poac_wallet_audit_logs(
    tenant_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    v_tenant, auth.uid(), 'visit.stamp_awarded', 'membership', p_membership_id::text,
    jsonb_build_object(
      'branch_id', p_branch_id,
      'stamp_number', v_new_balance,
      'stamps_added', v_per_visit,
      'max_stamps', v_max,
      'visit_stamp_id', v_stamp_id
    )
  );

  return jsonb_build_object(
    'visit_stamp_id', v_stamp_id,
    'stamp_balance', v_new_balance,
    'stamps_added', v_per_visit,
    'max_stamps', v_max,
    'remaining', greatest(v_max - v_new_balance, 0),
    'card_complete', v_new_balance >= v_max,
    'duplicate', false
  );
end;
$$;

revoke all on function public.poac_wallet_record_visit(uuid, uuid, text) from public, anon;
grant execute on function public.poac_wallet_record_visit(uuid, uuid, text) to authenticated;

-- Do not allow the old free-form points endpoint to bypass Dina's visit-only rule.
create or replace function public.poac_wallet_award_points(
  p_membership_id uuid,
  p_points bigint,
  p_reason text,
  p_idempotency_key text,
  p_branch_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_program uuid;
  v_balance bigint;
  v_mode text;
  v_existing public.poac_wallet_loyalty_transactions%rowtype;
  v_tx_id uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if p_points <= 0 then raise exception 'points must be positive'; end if;
  if coalesce(length(trim(p_idempotency_key)),0) < 8 then raise exception 'idempotency key must be at least 8 characters'; end if;
  select m.tenant_id, m.program_id into v_tenant, v_program
  from public.poac_wallet_memberships m where m.id = p_membership_id for update;
  if v_tenant is null then raise exception 'membership not found'; end if;
  if not public.poac_wallet_has_tenant_role(v_tenant, array['owner','manager','staff','cashier']) then raise exception 'not authorized'; end if;
  select earn_mode into v_mode from public.poac_wallet_loyalty_programs
  where id = v_program and tenant_id = v_tenant and is_active;
  if v_mode = 'visit' then
    raise exception 'this program awards one stamp per visit; use poac_wallet_record_visit';
  end if;
  select * into v_existing from public.poac_wallet_loyalty_transactions
  where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.membership_id <> p_membership_id then raise exception 'idempotency key was already used for a different membership'; end if;
    select points_balance into v_balance from public.poac_wallet_memberships where id = p_membership_id;
    return jsonb_build_object('transaction_id', v_existing.id, 'points_balance', v_balance, 'duplicate', true);
  end if;
  update public.poac_wallet_memberships set points_balance = points_balance + p_points
  where id = p_membership_id returning points_balance into v_balance;
  insert into public.poac_wallet_loyalty_transactions(
    tenant_id, membership_id, actor_user_id, branch_id, entry_type,
    points_delta, reason, idempotency_key
  ) values (
    v_tenant, p_membership_id, auth.uid(), p_branch_id, 'earn',
    p_points, coalesce(p_reason,''), p_idempotency_key
  ) returning id into v_tx_id;
  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(v_tenant,auth.uid(),'points.awarded','membership',p_membership_id::text,jsonb_build_object('points',p_points,'transaction_id',v_tx_id));
  return jsonb_build_object('transaction_id', v_tx_id, 'points_balance', v_balance, 'duplicate', false);
end;
$$;

-- Purchases remain recordable for purchase-mode programs. Dina's visit-mode program
-- must use the explicit record-visit action instead of value-based point earning.
create or replace function public.poac_wallet_record_sale_and_award_points(
  p_membership_id uuid,
  p_amount numeric,
  p_sale_reference text,
  p_idempotency_key text,
  p_branch_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_program uuid;
  v_balance bigint;
  v_rate numeric;
  v_mode text;
  v_points bigint;
  v_sale uuid;
  v_tx uuid;
  v_existing public.poac_wallet_sales%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if p_amount <= 0 then raise exception 'sale amount must be positive'; end if;
  if coalesce(length(trim(p_idempotency_key)),0) < 8 then raise exception 'idempotency key must be at least 8 characters'; end if;
  select m.tenant_id,m.program_id,m.points_balance into v_tenant,v_program,v_balance
  from public.poac_wallet_memberships m where m.id = p_membership_id for update;
  if v_tenant is null then raise exception 'membership not found'; end if;
  if not public.poac_wallet_has_tenant_role(v_tenant,array['owner','manager','staff','cashier']) then raise exception 'not authorized'; end if;
  select * into v_existing from public.poac_wallet_sales
  where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.membership_id <> p_membership_id then raise exception 'idempotency key was already used for a different membership'; end if;
    return jsonb_build_object('sale_id',v_existing.id,'points_awarded',v_existing.points_awarded,'points_balance',v_balance,'duplicate',true);
  end if;
  select points_per_unit, earn_mode into v_rate, v_mode
  from public.poac_wallet_loyalty_programs
  where id = v_program and tenant_id = v_tenant and is_active;
  if v_rate is null then raise exception 'loyalty program is inactive'; end if;
  if v_mode = 'visit' then
    raise exception 'Dina is using a visit card; record the visit separately instead of awarding points by sale amount';
  end if;
  v_points := floor(p_amount * v_rate)::bigint;
  if v_points < 0 then raise exception 'calculated points are invalid'; end if;
  insert into public.poac_wallet_sales(
    tenant_id,membership_id,branch_id,cashier_user_id,sale_reference,amount,currency,points_awarded,idempotency_key
  )
  select v_tenant,p_membership_id,p_branch_id,auth.uid(),p_sale_reference,p_amount,lp.currency,v_points,p_idempotency_key
  from public.poac_wallet_loyalty_programs lp where lp.id = v_program
  returning id into v_sale;
  if v_points > 0 then
    update public.poac_wallet_memberships set points_balance = points_balance + v_points
    where id = p_membership_id returning points_balance into v_balance;
    insert into public.poac_wallet_loyalty_transactions(
      tenant_id,membership_id,actor_user_id,branch_id,entry_type,points_delta,reason,idempotency_key
    ) values (
      v_tenant,p_membership_id,auth.uid(),p_branch_id,'earn',v_points,
      coalesce('Sale ' || nullif(trim(p_sale_reference),''),'Purchase'),p_idempotency_key || ':sale-points'
    ) returning id into v_tx;
  end if;
  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(v_tenant,auth.uid(),'sale.recorded','sale',v_sale::text,jsonb_build_object('amount',p_amount,'points_awarded',v_points));
  return jsonb_build_object('sale_id',v_sale,'transaction_id',v_tx,'points_awarded',v_points,'points_balance',v_balance,'duplicate',false);
end;
$$;

-- Keep the existing points-redemption RPC available to purchase-mode businesses,
-- but block using it against Dina's visit-card program until its visit reward is configured.
create or replace function public.poac_wallet_redeem_reward(
  p_membership_id uuid,
  p_reward_id uuid,
  p_idempotency_key text,
  p_branch_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_program uuid;
  v_balance bigint;
  v_mode text;
  v_cost bigint;
  v_active boolean;
  v_quantity_limit integer;
  v_redeemed_count integer;
  v_redemption uuid;
  v_tx_id uuid;
  v_existing public.poac_wallet_redemptions%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if coalesce(length(trim(p_idempotency_key)),0) < 8 then raise exception 'idempotency key must be at least 8 characters'; end if;
  select m.tenant_id, m.program_id, m.points_balance
  into v_tenant, v_program, v_balance
  from public.poac_wallet_memberships m where m.id = p_membership_id for update;
  if v_tenant is null then raise exception 'membership not found'; end if;
  if not public.poac_wallet_has_tenant_role(v_tenant, array['owner','manager','staff','cashier']) then raise exception 'not authorized'; end if;
  select earn_mode into v_mode from public.poac_wallet_loyalty_programs
  where id = v_program and tenant_id = v_tenant and is_active;
  if v_mode = 'visit' then
    raise exception 'this is a visit card; configure its 10-visit reward before redeeming';
  end if;
  select * into v_existing from public.poac_wallet_redemptions
  where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.membership_id <> p_membership_id or v_existing.reward_id <> p_reward_id then
      raise exception 'idempotency key was already used for a different redemption';
    end if;
    return jsonb_build_object('redemption_id',v_existing.id,'duplicate',true,'points_balance',v_balance);
  end if;
  select points_cost, is_active, quantity_limit into v_cost, v_active, v_quantity_limit
  from public.poac_wallet_rewards where id = p_reward_id and tenant_id = v_tenant for update;
  if not found or not v_active then raise exception 'reward is unavailable'; end if;
  if v_quantity_limit is not null then
    select count(*) into v_redeemed_count from public.poac_wallet_redemptions
    where tenant_id = v_tenant and reward_id = p_reward_id and status in ('issued','used');
    if v_redeemed_count >= v_quantity_limit then raise exception 'reward quantity limit reached'; end if;
  end if;
  if v_balance < v_cost then raise exception 'insufficient points'; end if;
  update public.poac_wallet_memberships set points_balance = points_balance - v_cost
  where id = p_membership_id returning points_balance into v_balance;
  insert into public.poac_wallet_redemptions(tenant_id,reward_id,membership_id,staff_user_id,idempotency_key)
  values(v_tenant,p_reward_id,p_membership_id,auth.uid(),p_idempotency_key) returning id into v_redemption;
  insert into public.poac_wallet_loyalty_transactions(tenant_id,membership_id,actor_user_id,branch_id,entry_type,points_delta,reason,idempotency_key)
  values(v_tenant,p_membership_id,auth.uid(),p_branch_id,'redeem',-v_cost,'Reward redemption',p_idempotency_key || ':points') returning id into v_tx_id;
  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(v_tenant,auth.uid(),'reward.redeemed','redemption',v_redemption::text,jsonb_build_object('reward_id',p_reward_id,'points',v_cost));
  return jsonb_build_object('redemption_id',v_redemption,'transaction_id',v_tx_id,'points_balance',v_balance,'duplicate',false);
end;
$$;

grant execute on function public.poac_wallet_award_points(uuid,bigint,text,text,uuid) to authenticated;
grant execute on function public.poac_wallet_record_sale_and_award_points(uuid,numeric,text,text,uuid) to authenticated;
grant execute on function public.poac_wallet_redeem_reward(uuid,uuid,text,uuid) to authenticated;

commit;

-- Verify after the transaction completes:
-- select name, earn_mode, stamps_per_visit, max_stamps_per_card
-- from public.poac_wallet_loyalty_programs
-- where id = 'd6399422-d540-4181-8e67-5059c0964f79';
