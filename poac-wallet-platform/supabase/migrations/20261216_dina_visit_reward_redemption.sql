-- POAC WALLET: visit-card reward vouchers for Dina's Corner
-- Run AFTER 20261216_dina_visit_card_10.sql.
-- Adds a configurable completion reward, unique vouchers, card-cycle reset,
-- and a separate confirmation action when the gift is handed to the customer.
begin;

alter table public.poac_wallet_rewards
  add column if not exists reward_mode text not null default 'points',
  add column if not exists program_id uuid,
  add column if not exists voucher_validity_days integer not null default 30;

alter table public.poac_wallet_rewards
  alter column points_cost drop not null;

alter table public.poac_wallet_rewards
  drop constraint if exists poac_wallet_rewards_points_cost_check;
alter table public.poac_wallet_rewards
  drop constraint if exists poac_wallet_rewards_reward_mode_check;
alter table public.poac_wallet_rewards
  drop constraint if exists poac_wallet_rewards_visit_program_check;
alter table public.poac_wallet_rewards
  drop constraint if exists poac_wallet_rewards_cost_by_mode_check;
alter table public.poac_wallet_rewards
  drop constraint if exists poac_wallet_rewards_voucher_validity_days_check;

alter table public.poac_wallet_rewards
  add constraint poac_wallet_rewards_reward_mode_check
    check (reward_mode in ('points','visit_card')),
  add constraint poac_wallet_rewards_visit_program_check
    check (reward_mode <> 'visit_card' or program_id is not null),
  add constraint poac_wallet_rewards_cost_by_mode_check
    check (
      (reward_mode = 'points' and points_cost is not null and points_cost > 0)
      or (reward_mode = 'visit_card' and points_cost is null)
    ),
  add constraint poac_wallet_rewards_voucher_validity_days_check
    check (voucher_validity_days between 1 and 365);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'poac_wallet_rewards_program_fk'
      and conrelid = 'public.poac_wallet_rewards'::regclass
  ) then
    alter table public.poac_wallet_rewards
      add constraint poac_wallet_rewards_program_fk
      foreign key (tenant_id, program_id)
      references public.poac_wallet_loyalty_programs(tenant_id, id);
  end if;
end $$;

create unique index if not exists ux_poac_wallet_one_active_visit_reward_per_program
  on public.poac_wallet_rewards(tenant_id, program_id)
  where reward_mode = 'visit_card' and is_active;

alter table public.poac_wallet_memberships
  add column if not exists visit_card_cycle integer not null default 1;

alter table public.poac_wallet_visit_stamps
  add column if not exists card_cycle integer not null default 1;

alter table public.poac_wallet_memberships
  drop constraint if exists poac_wallet_memberships_visit_card_cycle_check;
alter table public.poac_wallet_memberships
  add constraint poac_wallet_memberships_visit_card_cycle_check
  check (visit_card_cycle > 0);

alter table public.poac_wallet_redemptions
  add column if not exists voucher_code text,
  add column if not exists card_cycle integer,
  add column if not exists branch_id uuid,
  add column if not exists reward_title_snapshot text,
  add column if not exists reward_description_snapshot text,
  add column if not exists voucher_expires_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'poac_wallet_redemptions_branch_fk'
      and conrelid = 'public.poac_wallet_redemptions'::regclass
  ) then
    alter table public.poac_wallet_redemptions
      add constraint poac_wallet_redemptions_branch_fk
      foreign key (tenant_id, branch_id)
      references public.poac_wallet_branches(tenant_id, id);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'poac_wallet_redemptions_card_cycle_check'
      and conrelid = 'public.poac_wallet_redemptions'::regclass
  ) then
    alter table public.poac_wallet_redemptions
      add constraint poac_wallet_redemptions_card_cycle_check
      check (card_cycle is null or card_cycle > 0);
  end if;
end $$;

create unique index if not exists ux_poac_wallet_redemptions_voucher_code
  on public.poac_wallet_redemptions(tenant_id, voucher_code)
  where voucher_code is not null;

create index if not exists idx_poac_wallet_redemptions_membership_vouchers
  on public.poac_wallet_redemptions(tenant_id, membership_id, created_at desc)
  where voucher_code is not null;

-- Business owner/manager configures the one reward issued when a visit card is complete.
create or replace function public.poac_wallet_set_visit_card_reward(
  p_program_id uuid,
  p_title text,
  p_description text,
  p_voucher_validity_days integer default 30
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_mode text;
  v_reward public.poac_wallet_rewards%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if coalesce(length(trim(p_title)), 0) < 2 or length(trim(p_title)) > 100 then
    raise exception 'reward title must be between 2 and 100 characters';
  end if;
  if length(trim(coalesce(p_description,''))) > 500 then
    raise exception 'reward description must be 500 characters or fewer';
  end if;
  if p_voucher_validity_days is null or p_voucher_validity_days < 1 or p_voucher_validity_days > 365 then
    raise exception 'voucher validity must be between 1 and 365 days';
  end if;

  select tenant_id, earn_mode into v_tenant, v_mode
  from public.poac_wallet_loyalty_programs
  where id = p_program_id and is_active;
  if v_tenant is null then raise exception 'active loyalty program not found'; end if;
  if v_mode <> 'visit' then raise exception 'selected program is not a visit-card program'; end if;
  if not public.poac_wallet_has_tenant_role(v_tenant, array['owner','manager']) then
    raise exception 'only business owners or managers can configure visit rewards';
  end if;

  select * into v_reward
  from public.poac_wallet_rewards
  where tenant_id = v_tenant and program_id = p_program_id and reward_mode = 'visit_card'
  order by is_active desc, created_at desc
  limit 1
  for update;

  if found then
    update public.poac_wallet_rewards
    set title = trim(p_title),
        description = nullif(trim(coalesce(p_description,'')),''),
        points_cost = null,
        voucher_validity_days = p_voucher_validity_days,
        is_active = true
    where id = v_reward.id
    returning * into v_reward;
  else
    insert into public.poac_wallet_rewards(
      tenant_id, program_id, title, description, points_cost,
      quantity_limit, is_active, reward_mode, voucher_validity_days
    ) values (
      v_tenant, p_program_id, trim(p_title), nullif(trim(coalesce(p_description,'')),''), null,
      null, true, 'visit_card', p_voucher_validity_days
    ) returning * into v_reward;
  end if;

  return jsonb_build_object(
    'id', v_reward.id,
    'tenant_id', v_reward.tenant_id,
    'program_id', v_reward.program_id,
    'title', v_reward.title,
    'description', v_reward.description,
    'voucher_validity_days', v_reward.voucher_validity_days,
    'reward_mode', v_reward.reward_mode,
    'is_active', v_reward.is_active
  );
end;
$$;

revoke all on function public.poac_wallet_set_visit_card_reward(uuid,text,text,integer) from public, anon;
grant execute on function public.poac_wallet_set_visit_card_reward(uuid,text,text,integer) to authenticated;

-- Issue one unique voucher for a completed visit card, then reset the next cycle.
create or replace function public.poac_wallet_redeem_visit_card(
  p_membership_id uuid,
  p_branch_id uuid,
  p_idempotency_key text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_membership public.poac_wallet_memberships%rowtype;
  v_mode text;
  v_max integer;
  v_reward public.poac_wallet_rewards%rowtype;
  v_existing public.poac_wallet_redemptions%rowtype;
  v_redemption_id uuid;
  v_code text;
  v_expiry timestamptz;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if p_membership_id is null or p_branch_id is null then
    raise exception 'membership and branch are required';
  end if;
  if coalesce(length(trim(p_idempotency_key)),0) < 8 then
    raise exception 'idempotency key must be at least 8 characters';
  end if;

  select * into v_membership
  from public.poac_wallet_memberships
  where id = p_membership_id
  for update;
  if not found then raise exception 'membership not found'; end if;
  if v_membership.status <> 'active' then raise exception 'membership is not active'; end if;
  if not public.poac_wallet_has_tenant_role(v_membership.tenant_id, array['owner','manager','staff','cashier']) then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from public.poac_wallet_tenants t
    where t.id = v_membership.tenant_id and t.status = 'active'
  ) then raise exception 'business is not active'; end if;
  if not public.poac_wallet_is_tenant_subscription_active(v_membership.tenant_id) then
    raise exception 'business subscription is not active';
  end if;
  if not exists (
    select 1 from public.poac_wallet_branches b
    where b.id = p_branch_id and b.tenant_id = v_membership.tenant_id and b.is_active
  ) then raise exception 'active branch not found for this business'; end if;

  select earn_mode, max_stamps_per_card into v_mode, v_max
  from public.poac_wallet_loyalty_programs
  where id = v_membership.program_id and tenant_id = v_membership.tenant_id and is_active;
  if not found or v_mode <> 'visit' then raise exception 'active visit-card program not found'; end if;

  select * into v_existing
  from public.poac_wallet_redemptions
  where tenant_id = v_membership.tenant_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.membership_id <> p_membership_id or v_existing.voucher_code is null then
      raise exception 'idempotency key was already used for a different operation';
    end if;
    return jsonb_build_object(
      'redemption_id', v_existing.id,
      'voucher_code', v_existing.voucher_code,
      'reward_title', v_existing.reward_title_snapshot,
      'reward_description', v_existing.reward_description_snapshot,
      'voucher_status', v_existing.status,
      'voucher_expires_at', v_existing.voucher_expires_at,
      'card_cycle', v_existing.card_cycle,
      'stamp_balance', v_membership.stamps_balance,
      'next_card_cycle', v_membership.visit_card_cycle,
      'duplicate', true
    );
  end if;

  if v_membership.stamps_balance < v_max then
    raise exception 'the visit card is not complete yet; % of % visits recorded', v_membership.stamps_balance, v_max;
  end if;

  select * into v_reward
  from public.poac_wallet_rewards
  where tenant_id = v_membership.tenant_id
    and program_id = v_membership.program_id
    and reward_mode = 'visit_card'
    and is_active
  for update;
  if not found then raise exception 'the business has not configured the 10-visit reward yet'; end if;

  if v_reward.quantity_limit is not null then
    if (select count(*) from public.poac_wallet_redemptions r
        where r.tenant_id = v_membership.tenant_id
          and r.reward_id = v_reward.id
          and r.status in ('issued','used')) >= v_reward.quantity_limit then
      raise exception 'reward quantity limit reached';
    end if;
  end if;

  v_code := 'POAC-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  v_expiry := now() + make_interval(days => v_reward.voucher_validity_days);

  insert into public.poac_wallet_redemptions(
    tenant_id, reward_id, membership_id, staff_user_id, status, idempotency_key,
    voucher_code, card_cycle, branch_id, reward_title_snapshot,
    reward_description_snapshot, voucher_expires_at
  ) values (
    v_membership.tenant_id, v_reward.id, p_membership_id, auth.uid(), 'issued', p_idempotency_key,
    v_code, v_membership.visit_card_cycle, p_branch_id, v_reward.title,
    v_reward.description, v_expiry
  ) returning id into v_redemption_id;

  update public.poac_wallet_memberships
  set stamps_balance = 0,
      visit_card_cycle = visit_card_cycle + 1,
      updated_at = now()
  where id = p_membership_id;

  insert into public.poac_wallet_audit_logs(
    tenant_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    v_membership.tenant_id, auth.uid(), 'visit_card.reward_issued', 'redemption', v_redemption_id::text,
    jsonb_build_object(
      'membership_id', p_membership_id,
      'branch_id', p_branch_id,
      'voucher_code', v_code,
      'reward_id', v_reward.id,
      'card_cycle', v_membership.visit_card_cycle,
      'next_card_cycle', v_membership.visit_card_cycle + 1
    )
  );

  return jsonb_build_object(
    'redemption_id', v_redemption_id,
    'voucher_code', v_code,
    'reward_title', v_reward.title,
    'reward_description', v_reward.description,
    'voucher_status', 'issued',
    'voucher_expires_at', v_expiry,
    'card_cycle', v_membership.visit_card_cycle,
    'stamp_balance', 0,
    'next_card_cycle', v_membership.visit_card_cycle + 1,
    'duplicate', false
  );
end;
$$;

revoke all on function public.poac_wallet_redeem_visit_card(uuid,uuid,text) from public, anon;
grant execute on function public.poac_wallet_redeem_visit_card(uuid,uuid,text) to authenticated;

-- Mark a previously issued voucher as used only after the gift has been handed over.
create or replace function public.poac_wallet_mark_visit_voucher_used(
  p_redemption_id uuid,
  p_branch_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_redemption public.poac_wallet_redemptions%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if p_redemption_id is null or p_branch_id is null then
    raise exception 'voucher and branch are required';
  end if;

  select * into v_redemption
  from public.poac_wallet_redemptions
  where id = p_redemption_id
  for update;
  if not found or v_redemption.voucher_code is null then raise exception 'visit voucher not found'; end if;
  if not public.poac_wallet_has_tenant_role(v_redemption.tenant_id, array['owner','manager','staff','cashier']) then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from public.poac_wallet_branches b
    where b.id = p_branch_id and b.tenant_id = v_redemption.tenant_id and b.is_active
  ) then raise exception 'active branch not found for this business'; end if;
  if v_redemption.status = 'used' then
    return jsonb_build_object('redemption_id', v_redemption.id, 'voucher_code', v_redemption.voucher_code, 'voucher_status', 'used', 'duplicate', true);
  end if;
  if v_redemption.status <> 'issued' then
    raise exception 'voucher is not available for delivery (status: %)', v_redemption.status;
  end if;
  if v_redemption.voucher_expires_at is not null and v_redemption.voucher_expires_at < now() then
    update public.poac_wallet_redemptions set status = 'expired' where id = p_redemption_id;
    insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id,metadata)
    values(v_redemption.tenant_id,auth.uid(),'visit_voucher.expired','redemption',v_redemption.id::text,jsonb_build_object('voucher_code',v_redemption.voucher_code));
    return jsonb_build_object('redemption_id',v_redemption.id,'voucher_code',v_redemption.voucher_code,'voucher_status','expired','duplicate',false);
  end if;

  update public.poac_wallet_redemptions
  set status = 'used', used_at = now(), branch_id = p_branch_id
  where id = p_redemption_id;

  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(v_redemption.tenant_id,auth.uid(),'visit_voucher.gift_delivered','redemption',v_redemption.id::text,
    jsonb_build_object('voucher_code',v_redemption.voucher_code,'branch_id',p_branch_id));

  return jsonb_build_object('redemption_id',v_redemption.id,'voucher_code',v_redemption.voucher_code,'voucher_status','used','used_at',now(),'duplicate',false);
end;
$$;

revoke all on function public.poac_wallet_mark_visit_voucher_used(uuid,uuid) from public, anon;
grant execute on function public.poac_wallet_mark_visit_voucher_used(uuid,uuid) to authenticated;


-- Keep every stamp associated with its particular 10-visit card cycle.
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
  v_cycle integer;
  v_existing public.poac_wallet_visit_stamps%rowtype;
  v_stamp_id uuid;
  v_new_balance integer;
  v_customer uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if p_branch_id is null then raise exception 'branch is required to record a visit'; end if;
  if coalesce(length(trim(p_idempotency_key)), 0) < 8 then raise exception 'idempotency key must be at least 8 characters'; end if;

  select m.tenant_id, m.program_id, m.stamps_balance, m.status, m.customer_id, m.visit_card_cycle
  into v_tenant, v_program, v_current, v_status, v_customer, v_cycle
  from public.poac_wallet_memberships m
  where m.id = p_membership_id
  for update;

  if v_tenant is null then raise exception 'membership not found'; end if;
  if v_status <> 'active' then raise exception 'membership is not active'; end if;
  if not public.poac_wallet_has_tenant_role(v_tenant, array['owner','manager','staff','cashier']) then raise exception 'not authorized'; end if;
  if not exists (select 1 from public.poac_wallet_tenants t where t.id = v_tenant and t.status = 'active') then raise exception 'business is not active'; end if;
  if not public.poac_wallet_is_tenant_subscription_active(v_tenant) then raise exception 'business subscription is not active'; end if;
  if not exists (select 1 from public.poac_wallet_branches b where b.id = p_branch_id and b.tenant_id = v_tenant and b.is_active) then raise exception 'active branch not found for this business'; end if;

  select lp.earn_mode, lp.stamps_per_visit, lp.max_stamps_per_card
  into v_mode, v_per_visit, v_max
  from public.poac_wallet_loyalty_programs lp
  where lp.id = v_program and lp.tenant_id = v_tenant and lp.is_active;
  if not found then raise exception 'active loyalty program not found'; end if;
  if v_mode <> 'visit' then raise exception 'this loyalty program is not configured for visit stamps'; end if;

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
      'card_cycle', v_existing.card_cycle,
      'card_complete', v_current >= v_max,
      'duplicate', true
    );
  end if;

  if v_current >= v_max then raise exception 'loyalty card is complete; issue its reward voucher before recording another visit'; end if;
  v_new_balance := v_current + v_per_visit;
  if v_new_balance > v_max then raise exception 'visit would exceed the card limit'; end if;

  update public.poac_wallet_memberships set stamps_balance = v_new_balance where id = p_membership_id;
  insert into public.poac_wallet_visit_stamps(
    tenant_id, membership_id, branch_id, actor_user_id, stamp_number, stamps_added, idempotency_key, card_cycle
  ) values (
    v_tenant, p_membership_id, p_branch_id, auth.uid(), v_new_balance, v_per_visit, p_idempotency_key, v_cycle
  ) returning id into v_stamp_id;

  insert into public.poac_wallet_audit_logs(tenant_id, actor_user_id, action, entity_type, entity_id, metadata)
  values(v_tenant, auth.uid(), 'visit.stamp_awarded', 'membership', p_membership_id::text,
    jsonb_build_object('branch_id', p_branch_id, 'stamp_number', v_new_balance, 'stamps_added', v_per_visit,
      'max_stamps', v_max, 'card_cycle', v_cycle, 'visit_stamp_id', v_stamp_id));

  return jsonb_build_object(
    'visit_stamp_id', v_stamp_id,
    'stamp_balance', v_new_balance,
    'stamps_added', v_per_visit,
    'max_stamps', v_max,
    'remaining', greatest(v_max - v_new_balance, 0),
    'card_cycle', v_cycle,
    'card_complete', v_new_balance >= v_max,
    'duplicate', false
  );
end;
$$;
revoke all on function public.poac_wallet_record_visit(uuid, uuid, text) from public, anon;
grant execute on function public.poac_wallet_record_visit(uuid, uuid, text) to authenticated;

commit;

-- Verification:
-- select id,title,reward_mode,program_id,voucher_validity_days,is_active
-- from public.poac_wallet_rewards where tenant_id='2022386a-6457-43f9-bb64-e8dc583bb680' and reward_mode='visit_card';
