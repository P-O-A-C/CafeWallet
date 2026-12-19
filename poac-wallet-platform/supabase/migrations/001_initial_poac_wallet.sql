begin;

-- POAC WALLET V1.1 namespaced multi-tenant schema
-- Run in Supabase SQL Editor. Existing public.customers/public.redemptions are intentionally untouched.
-- All POAC Wallet tables and helper functions use the poac_wallet_ prefix to prevent legacy collisions.
create extension if not exists pgcrypto;

create table if not exists public.poac_wallet_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text,
  preferred_language text not null default 'ar' check (preferred_language in ('ar','en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.poac_wallet_handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into public.poac_wallet_profiles(user_id, full_name, phone)
  values(new.id, coalesce(new.raw_user_meta_data->>'full_name',''), new.phone)
  on conflict (user_id) do update set phone = excluded.phone;
  return new;
end $$;

create table if not exists public.poac_wallet_platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'super_admin' check (role in ('super_admin','support','billing')),
  created_at timestamptz not null default now()
);

create table if not exists public.poac_wallet_tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  status text not null default 'active' check (status in ('active','suspended','archived')),
  logo_url text,
  primary_color text not null default '#173F35',
  accent_color text not null default '#C9A65B',
  default_language text not null default 'ar' check (default_language in ('ar','en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.poac_wallet_tenant_members (
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','manager','staff','cashier','marketer','analyst')),
  status text not null default 'active' check (status in ('active','invited','suspended')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

create table if not exists public.poac_wallet_branches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  name text not null,
  address text,
  phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create table if not exists public.poac_wallet_customers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  auth_user_id uuid references auth.users(id) on delete set null,
  full_name text not null,
  phone text not null,
  email text,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, phone)
);

create table if not exists public.poac_wallet_loyalty_programs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  name text not null,
  currency text not null default 'EGP',
  points_per_unit numeric(12,4) not null default 1 check (points_per_unit > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create table if not exists public.poac_wallet_memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  program_id uuid not null,
  customer_id uuid not null,
  card_number text not null,
  qr_token text not null unique,
  points_balance bigint not null default 0 check (points_balance >= 0),
  stamps_balance integer not null default 0 check (stamps_balance >= 0),
  status text not null default 'active' check (status in ('active','suspended','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, customer_id),
  unique (tenant_id, card_number),
  foreign key (tenant_id, program_id) references public.poac_wallet_loyalty_programs(tenant_id, id),
  foreign key (tenant_id, customer_id) references public.poac_wallet_customers(tenant_id, id)
);

create table if not exists public.poac_wallet_loyalty_transactions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  membership_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  branch_id uuid,
  entry_type text not null check (entry_type in ('earn','redeem','adjustment','reversal')),
  points_delta bigint not null check (points_delta <> 0),
  reason text not null default '',
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, membership_id) references public.poac_wallet_memberships(tenant_id, id),
  foreign key (tenant_id, branch_id) references public.poac_wallet_branches(tenant_id, id)
);

create table if not exists public.poac_wallet_rewards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  title text not null,
  description text,
  points_cost bigint not null check (points_cost > 0),
  quantity_limit integer check (quantity_limit is null or quantity_limit >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create table if not exists public.poac_wallet_redemptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  reward_id uuid not null,
  membership_id uuid not null,
  staff_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'issued' check (status in ('issued','used','cancelled','expired')),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, reward_id) references public.poac_wallet_rewards(tenant_id, id),
  foreign key (tenant_id, membership_id) references public.poac_wallet_memberships(tenant_id, id)
);

create table if not exists public.poac_wallet_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.poac_wallet_tenants(id) on delete cascade,
  plan_name text not null default 'trial',
  status text not null default 'trial' check (status in ('trial','active','past_due','suspended','cancelled')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  amount numeric(12,2),
  currency text not null default 'EGP',
  billing_method text not null default 'manual' check (billing_method = 'manual'),
  notes text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.poac_wallet_cards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  membership_id uuid not null,
  google_class_id text,
  google_object_id text,
  apple_serial text not null unique,
  apple_auth_token_hash text not null,
  apple_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (tenant_id, membership_id),
  foreign key (tenant_id, membership_id) references public.poac_wallet_memberships(tenant_id, id)
);

create table if not exists public.poac_wallet_apple_devices (
  device_library_identifier text primary key,
  push_token text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.poac_wallet_apple_registrations (
  device_library_identifier text not null references public.poac_wallet_apple_devices(device_library_identifier) on delete cascade,
  pass_type_identifier text not null,
  serial_number text not null references public.poac_wallet_cards(apple_serial) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (device_library_identifier, pass_type_identifier, serial_number)
);

create table if not exists public.poac_wallet_audit_logs (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.poac_wallet_tenants(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_poac_wallet_memberships_customer on public.poac_wallet_memberships(tenant_id, customer_id);
create index if not exists idx_poac_wallet_transactions_membership_time on public.poac_wallet_loyalty_transactions(membership_id, created_at desc);
create index if not exists idx_poac_wallet_cards_updated on public.poac_wallet_cards(apple_updated_at desc);
create index if not exists idx_poac_wallet_apple_registrations_pass on public.poac_wallet_apple_registrations(pass_type_identifier, serial_number);

create or replace function public.poac_wallet_is_platform_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from public.poac_wallet_platform_admins p where p.user_id = auth.uid()) $$;

create or replace function public.poac_wallet_is_customer_of_tenant(p_tenant_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from public.poac_wallet_customers c where c.tenant_id = p_tenant_id and c.auth_user_id = auth.uid()) $$;

create or replace function public.poac_wallet_has_tenant_role(p_tenant_id uuid, p_roles text[] default null)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.poac_wallet_tenant_members tm
    where tm.tenant_id = p_tenant_id and tm.user_id = auth.uid() and tm.status = 'active'
      and (p_roles is null or tm.role = any(p_roles))
  )
$$;

create or replace function public.poac_wallet_is_tenant_customer(p_tenant_id uuid, p_customer_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.poac_wallet_customers c
    where c.tenant_id = p_tenant_id and c.id = p_customer_id and c.auth_user_id = auth.uid()
  )
$$;

create or replace function public.poac_wallet_is_tenant_subscription_active(p_tenant_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.poac_wallet_subscriptions s
    where s.tenant_id = p_tenant_id
      and s.status in ('trial','active')
      and (s.ends_at is null or s.ends_at > now())
  )
$$;

create or replace function public.poac_wallet_touch_updated_at()
returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
drop trigger if exists trg_poac_wallet_profiles_updated on public.poac_wallet_profiles;
create trigger trg_poac_wallet_profiles_updated before update on public.poac_wallet_profiles for each row execute function public.poac_wallet_touch_updated_at();
drop trigger if exists trg_poac_wallet_on_auth_user_created on auth.users;
create trigger trg_poac_wallet_on_auth_user_created after insert on auth.users for each row execute function public.poac_wallet_handle_new_auth_user();
drop trigger if exists trg_poac_wallet_on_auth_user_updated on auth.users;
create trigger trg_poac_wallet_on_auth_user_updated after update of phone, raw_user_meta_data on auth.users for each row execute function public.poac_wallet_handle_new_auth_user();
drop trigger if exists trg_poac_wallet_tenants_updated on public.poac_wallet_tenants;
create trigger trg_poac_wallet_tenants_updated before update on public.poac_wallet_tenants for each row execute function public.poac_wallet_touch_updated_at();
drop trigger if exists trg_poac_wallet_memberships_updated on public.poac_wallet_memberships;
create trigger trg_poac_wallet_memberships_updated before update on public.poac_wallet_memberships for each row execute function public.poac_wallet_touch_updated_at();
drop trigger if exists trg_poac_wallet_subscriptions_updated on public.poac_wallet_subscriptions;
create trigger trg_poac_wallet_subscriptions_updated before update on public.poac_wallet_subscriptions for each row execute function public.poac_wallet_touch_updated_at();

create or replace function public.poac_wallet_reject_loyalty_transaction_mutation()
returns trigger language plpgsql as $$ begin raise exception 'loyalty_transactions is append-only'; end $$;
drop trigger if exists trg_poac_wallet_loyalty_transactions_immutable on public.poac_wallet_loyalty_transactions;
create trigger trg_poac_wallet_loyalty_transactions_immutable before update or delete on public.poac_wallet_loyalty_transactions
for each row execute function public.poac_wallet_reject_loyalty_transaction_mutation();

create or replace function public.poac_wallet_award_points(
  p_membership_id uuid,
  p_points bigint,
  p_reason text,
  p_idempotency_key text,
  p_branch_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_tenant uuid; v_balance bigint; v_existing public.poac_wallet_loyalty_transactions%rowtype; v_tx_id uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if p_points <= 0 then raise exception 'points must be positive'; end if;
  if coalesce(length(trim(p_idempotency_key)),0) < 8 then raise exception 'idempotency key must be at least 8 characters'; end if;
  select m.tenant_id into v_tenant from public.poac_wallet_memberships m where m.id = p_membership_id for update;
  if v_tenant is null then raise exception 'membership not found'; end if;
  if not public.poac_wallet_has_tenant_role(v_tenant, array['owner','manager','staff','cashier']) then raise exception 'not authorized'; end if;
  select * into v_existing from public.poac_wallet_loyalty_transactions where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.membership_id <> p_membership_id then raise exception 'idempotency key was already used for a different membership'; end if;
    select points_balance into v_balance from public.poac_wallet_memberships where id = p_membership_id;
    return jsonb_build_object('transaction_id', v_existing.id, 'points_balance', v_balance, 'duplicate', true);
  end if;
  update public.poac_wallet_memberships set points_balance = points_balance + p_points where id = p_membership_id returning points_balance into v_balance;
  insert into public.poac_wallet_loyalty_transactions(tenant_id,membership_id,actor_user_id,branch_id,entry_type,points_delta,reason,idempotency_key)
  values(v_tenant,p_membership_id,auth.uid(),p_branch_id,'earn',p_points,coalesce(p_reason,''),p_idempotency_key)
  returning id into v_tx_id;
  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(v_tenant,auth.uid(),'points.awarded','membership',p_membership_id::text,jsonb_build_object('points',p_points,'transaction_id',v_tx_id));
  return jsonb_build_object('transaction_id', v_tx_id, 'points_balance', v_balance, 'duplicate', false);
end $$;

create or replace function public.poac_wallet_redeem_reward(
  p_membership_id uuid,
  p_reward_id uuid,
  p_idempotency_key text,
  p_branch_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_tenant uuid; v_balance bigint; v_cost bigint; v_active boolean; v_quantity_limit integer; v_redeemed_count integer; v_redemption uuid; v_tx_id uuid; v_existing public.poac_wallet_redemptions%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if coalesce(length(trim(p_idempotency_key)),0) < 8 then raise exception 'idempotency key must be at least 8 characters'; end if;
  select m.tenant_id, m.points_balance into v_tenant, v_balance from public.poac_wallet_memberships m where m.id = p_membership_id for update;
  if v_tenant is null then raise exception 'membership not found'; end if;
  if not public.poac_wallet_has_tenant_role(v_tenant, array['owner','manager','staff','cashier']) then raise exception 'not authorized'; end if;
  select * into v_existing from public.poac_wallet_redemptions where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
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
  update public.poac_wallet_memberships set points_balance = points_balance - v_cost where id = p_membership_id returning points_balance into v_balance;
  insert into public.poac_wallet_redemptions(tenant_id,reward_id,membership_id,staff_user_id,idempotency_key)
  values(v_tenant,p_reward_id,p_membership_id,auth.uid(),p_idempotency_key) returning id into v_redemption;
  insert into public.poac_wallet_loyalty_transactions(tenant_id,membership_id,actor_user_id,branch_id,entry_type,points_delta,reason,idempotency_key)
  values(v_tenant,p_membership_id,auth.uid(),p_branch_id,'redeem',-v_cost,'Reward redemption',p_idempotency_key || ':points') returning id into v_tx_id;
  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(v_tenant,auth.uid(),'reward.redeemed','redemption',v_redemption::text,jsonb_build_object('reward_id',p_reward_id,'points',v_cost));
  return jsonb_build_object('redemption_id',v_redemption,'transaction_id',v_tx_id,'points_balance',v_balance,'duplicate',false);
end $$;

alter table public.poac_wallet_profiles enable row level security;
alter table public.poac_wallet_platform_admins enable row level security;
alter table public.poac_wallet_tenants enable row level security;
alter table public.poac_wallet_tenant_members enable row level security;
alter table public.poac_wallet_branches enable row level security;
alter table public.poac_wallet_customers enable row level security;
alter table public.poac_wallet_loyalty_programs enable row level security;
alter table public.poac_wallet_memberships enable row level security;
alter table public.poac_wallet_loyalty_transactions enable row level security;
alter table public.poac_wallet_rewards enable row level security;
alter table public.poac_wallet_redemptions enable row level security;
alter table public.poac_wallet_subscriptions enable row level security;
alter table public.poac_wallet_cards enable row level security;
alter table public.poac_wallet_apple_devices enable row level security;
alter table public.poac_wallet_apple_registrations enable row level security;
alter table public.poac_wallet_audit_logs enable row level security;

drop policy if exists poac_wallet_profiles_self on public.poac_wallet_profiles;
create policy poac_wallet_profiles_self on public.poac_wallet_profiles for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists poac_wallet_platform_admin_self_read on public.poac_wallet_platform_admins;
create policy poac_wallet_platform_admin_self_read on public.poac_wallet_platform_admins for select using (user_id = auth.uid());
drop policy if exists poac_wallet_tenants_member_read on public.poac_wallet_tenants;
create policy poac_wallet_tenants_member_read on public.poac_wallet_tenants for select using (public.poac_wallet_has_tenant_role(id) or public.poac_wallet_is_customer_of_tenant(id));
drop policy if exists poac_wallet_tenants_platform_all on public.poac_wallet_tenants;
create policy poac_wallet_tenants_platform_all on public.poac_wallet_tenants for all using (public.poac_wallet_is_platform_admin()) with check (public.poac_wallet_is_platform_admin());
drop policy if exists poac_wallet_tenant_members_read on public.poac_wallet_tenant_members;
create policy poac_wallet_tenant_members_read on public.poac_wallet_tenant_members for select using (user_id = auth.uid() or public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager']));
drop policy if exists poac_wallet_tenant_members_manage on public.poac_wallet_tenant_members;
create policy poac_wallet_tenant_members_manage on public.poac_wallet_tenant_members for all using (public.poac_wallet_has_tenant_role(tenant_id,array['owner'])) with check (public.poac_wallet_has_tenant_role(tenant_id,array['owner']));
drop policy if exists poac_wallet_branches_member_read on public.poac_wallet_branches;
create policy poac_wallet_branches_member_read on public.poac_wallet_branches for select using (public.poac_wallet_has_tenant_role(tenant_id));
drop policy if exists poac_wallet_branches_manage on public.poac_wallet_branches;
create policy poac_wallet_branches_manage on public.poac_wallet_branches for all using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager'])) with check (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager']));
drop policy if exists poac_wallet_customers_staff_read on public.poac_wallet_customers;
create policy poac_wallet_customers_staff_read on public.poac_wallet_customers for select using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier','analyst']) or auth_user_id = auth.uid());
drop policy if exists poac_wallet_customers_staff_insert on public.poac_wallet_customers;
create policy poac_wallet_customers_staff_insert on public.poac_wallet_customers for insert with check (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier']));
drop policy if exists poac_wallet_customers_staff_update on public.poac_wallet_customers;
create policy poac_wallet_customers_staff_update on public.poac_wallet_customers for update using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier'])) with check (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier']));
drop policy if exists poac_wallet_programs_member_read on public.poac_wallet_loyalty_programs;
create policy poac_wallet_programs_member_read on public.poac_wallet_loyalty_programs for select using (public.poac_wallet_has_tenant_role(tenant_id));
drop policy if exists poac_wallet_programs_manage on public.poac_wallet_loyalty_programs;
create policy poac_wallet_programs_manage on public.poac_wallet_loyalty_programs for all using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager'])) with check (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager']));
drop policy if exists poac_wallet_memberships_read on public.poac_wallet_memberships;
create policy poac_wallet_memberships_read on public.poac_wallet_memberships for select using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier','analyst']) or public.poac_wallet_is_tenant_customer(tenant_id,customer_id));
drop policy if exists poac_wallet_memberships_create on public.poac_wallet_memberships;
create policy poac_wallet_memberships_create on public.poac_wallet_memberships for insert with check (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier']));
drop policy if exists poac_wallet_transactions_read on public.poac_wallet_loyalty_transactions;
create policy poac_wallet_transactions_read on public.poac_wallet_loyalty_transactions for select using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier','analyst']) or exists (select 1 from public.poac_wallet_memberships m where m.id = poac_wallet_loyalty_transactions.membership_id and public.poac_wallet_is_tenant_customer(poac_wallet_loyalty_transactions.tenant_id,m.customer_id)));
drop policy if exists poac_wallet_rewards_read on public.poac_wallet_rewards;
create policy poac_wallet_rewards_read on public.poac_wallet_rewards for select using (public.poac_wallet_has_tenant_role(tenant_id) or (is_active and exists (select 1 from public.poac_wallet_memberships m where m.tenant_id = poac_wallet_rewards.tenant_id and public.poac_wallet_is_tenant_customer(poac_wallet_rewards.tenant_id,m.customer_id))));
drop policy if exists poac_wallet_rewards_manage on public.poac_wallet_rewards;
create policy poac_wallet_rewards_manage on public.poac_wallet_rewards for all using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager'])) with check (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager']));
drop policy if exists poac_wallet_redemptions_read on public.poac_wallet_redemptions;
create policy poac_wallet_redemptions_read on public.poac_wallet_redemptions for select using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier','analyst']) or exists (select 1 from public.poac_wallet_memberships m where m.id = poac_wallet_redemptions.membership_id and public.poac_wallet_is_tenant_customer(poac_wallet_redemptions.tenant_id,m.customer_id)));
drop policy if exists poac_wallet_subscriptions_owner_read on public.poac_wallet_subscriptions;
create policy poac_wallet_subscriptions_owner_read on public.poac_wallet_subscriptions for select using (public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager']) or public.poac_wallet_is_platform_admin());
drop policy if exists poac_wallet_subscriptions_platform_manage on public.poac_wallet_subscriptions;
create policy poac_wallet_subscriptions_platform_manage on public.poac_wallet_subscriptions for all using (public.poac_wallet_is_platform_admin()) with check (public.poac_wallet_is_platform_admin());
-- wallet_cards are service-role-only: browser roles must never read Apple auth tokens or wallet-provider identifiers.
drop policy if exists poac_wallet_audit_logs_admin_read on public.poac_wallet_audit_logs;
create policy poac_wallet_audit_logs_admin_read on public.poac_wallet_audit_logs for select using (public.poac_wallet_is_platform_admin() or public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager']));

revoke all on public.poac_wallet_apple_devices, public.poac_wallet_apple_registrations from anon, authenticated;
revoke all on public.poac_wallet_cards from anon, authenticated;
grant select, insert, update on public.poac_wallet_profiles to authenticated;
grant select on public.poac_wallet_platform_admins to authenticated;
grant select on public.poac_wallet_tenants to authenticated;
-- Team membership writes are server-only; owners/managers invite and suspend users through the API.
grant select on public.poac_wallet_tenant_members to authenticated;
grant select, insert, update, delete on public.poac_wallet_branches to authenticated;
revoke all on public.poac_wallet_customers, public.poac_wallet_memberships, public.poac_wallet_cards from anon, authenticated;
grant select on public.poac_wallet_customers to authenticated;
grant update(full_name,email) on public.poac_wallet_customers to authenticated;
grant select, insert, update on public.poac_wallet_loyalty_programs to authenticated;
grant select on public.poac_wallet_memberships to authenticated;
grant select on public.poac_wallet_loyalty_transactions to authenticated;
grant select, insert, update, delete on public.poac_wallet_rewards to authenticated;
grant select on public.poac_wallet_redemptions to authenticated;
grant select on public.poac_wallet_subscriptions to authenticated;
grant select on public.poac_wallet_audit_logs to authenticated;
grant execute on function public.poac_wallet_award_points(uuid,bigint,text,text,uuid) to authenticated;
grant execute on function public.poac_wallet_redeem_reward(uuid,uuid,text,uuid) to authenticated;

-- IMPORTANT: Supabase service_role is reserved for trusted server-side Apple/Google web-service operations only.

create or replace function public.poac_wallet_platform_create_tenant(
  p_name text,
  p_slug text,
  p_owner_user_id uuid,
  p_program_name text default null
) returns public.poac_wallet_tenants
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_tenant public.poac_wallet_tenants%rowtype;
begin
  if auth.uid() is null or not exists (select 1 from public.poac_wallet_platform_admins p where p.user_id = auth.uid() and p.role = 'super_admin') then raise exception 'not authorized'; end if;
  if coalesce(length(trim(p_name)),0) < 2 or coalesce(length(trim(p_slug)),0) < 3 or p_owner_user_id is null then
    raise exception 'business name, slug and owner user are required';
  end if;
  insert into public.poac_wallet_tenants(name,slug,status) values(trim(p_name),lower(trim(p_slug)),'active') returning * into v_tenant;
  insert into public.poac_wallet_tenant_members(tenant_id,user_id,role,status) values(v_tenant.id,p_owner_user_id,'owner','active');
  insert into public.poac_wallet_loyalty_programs(tenant_id,name) values(v_tenant.id,coalesce(nullif(trim(p_program_name),''),trim(p_name) || ' Rewards'));
  insert into public.poac_wallet_subscriptions(tenant_id,plan_name,status,billing_method,updated_by)
    values(v_tenant.id,'trial','trial','manual',auth.uid());
  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id)
    values(v_tenant.id,auth.uid(),'business.created','tenant',v_tenant.id::text);
  return v_tenant;
end $$;

create or replace function public.poac_wallet_create_customer_membership(
  p_tenant_id uuid,
  p_program_id uuid,
  p_full_name text,
  p_phone text,
  p_email text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_customer public.poac_wallet_customers%rowtype; v_membership public.poac_wallet_memberships%rowtype; v_card text;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if not public.poac_wallet_has_tenant_role(p_tenant_id, array['owner','manager','staff','cashier']) then raise exception 'not authorized'; end if;
  if coalesce(length(trim(p_full_name)),0) < 2 or coalesce(length(trim(p_phone)),0) < 7 then raise exception 'valid customer name and phone are required'; end if;
  if not exists(select 1 from public.poac_wallet_loyalty_programs lp where lp.id = p_program_id and lp.tenant_id = p_tenant_id and lp.is_active) then raise exception 'active loyalty program not found'; end if;
  insert into public.poac_wallet_customers(tenant_id,full_name,phone,email)
  values(p_tenant_id,trim(p_full_name),trim(p_phone),nullif(trim(p_email),''))
  returning * into v_customer;
  v_card := 'POAC-' || upper(substr(encode(gen_random_bytes(8),'hex'),1,10));
  insert into public.poac_wallet_memberships(tenant_id,program_id,customer_id,card_number,qr_token)
  values(p_tenant_id,p_program_id,v_customer.id,v_card,encode(gen_random_bytes(32),'hex'))
  returning * into v_membership;
  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id)
  values(p_tenant_id,auth.uid(),'customer.created','customer',v_customer.id::text);
  return jsonb_build_object('customer',to_jsonb(v_customer),'membership',to_jsonb(v_membership));
exception when unique_violation then
  raise exception 'A customer with this phone number already exists in this business';
end $$;

grant execute on function public.poac_wallet_platform_create_tenant(text,text,uuid,text) to authenticated;
grant execute on function public.poac_wallet_is_tenant_subscription_active(uuid) to authenticated;
grant execute on function public.poac_wallet_create_customer_membership(uuid,uuid,text,text,text) to authenticated;

-- Customers can claim their pre-created loyalty memberships only after verifying
-- the same phone number through Supabase Auth Phone OTP (E.164 recommended).
create or replace function public.poac_wallet_claim_customer_memberships()
returns integer
language plpgsql security definer set search_path = public, auth, pg_temp
as $$
declare v_phone text; v_count integer;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select phone into v_phone from auth.users where id = auth.uid() and phone_confirmed_at is not null;
  if v_phone is null then raise exception 'a verified phone number is required'; end if;
  update public.poac_wallet_customers c set auth_user_id = auth.uid()
  where c.auth_user_id is null
    and regexp_replace(c.phone, '\D', '', 'g') = regexp_replace(v_phone, '\D', '', 'g');
  get diagnostics v_count = row_count;
  return v_count;
end $$;
grant execute on function public.poac_wallet_claim_customer_memberships() to authenticated;

-- Sales are a separate source record. Point changes remain in the immutable ledger.
create table if not exists public.poac_wallet_sales (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.poac_wallet_tenants(id) on delete cascade,
  membership_id uuid not null,
  branch_id uuid,
  cashier_user_id uuid references auth.users(id) on delete set null,
  sale_reference text,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'EGP',
  points_awarded bigint not null check (points_awarded >= 0),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, membership_id) references public.poac_wallet_memberships(tenant_id, id),
  foreign key (tenant_id, branch_id) references public.poac_wallet_branches(tenant_id, id)
);
create index if not exists idx_poac_wallet_sales_tenant_time on public.poac_wallet_sales(tenant_id, created_at desc);
alter table public.poac_wallet_sales enable row level security;
drop policy if exists poac_wallet_sales_staff_read on public.poac_wallet_sales;
create policy poac_wallet_sales_staff_read on public.poac_wallet_sales for select using (
  public.poac_wallet_has_tenant_role(tenant_id,array['owner','manager','staff','cashier','analyst'])
  or exists (select 1 from public.poac_wallet_memberships m where m.id = poac_wallet_sales.membership_id and public.poac_wallet_is_tenant_customer(poac_wallet_sales.tenant_id,m.customer_id))
);
revoke all on public.poac_wallet_sales from anon, authenticated;
grant select on public.poac_wallet_sales to authenticated;

create or replace function public.poac_wallet_record_sale_and_award_points(
  p_membership_id uuid,
  p_amount numeric,
  p_sale_reference text,
  p_idempotency_key text,
  p_branch_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_tenant uuid; v_program uuid; v_balance bigint; v_rate numeric; v_points bigint; v_sale uuid; v_tx uuid; v_existing public.poac_wallet_sales%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if p_amount <= 0 then raise exception 'sale amount must be positive'; end if;
  if coalesce(length(trim(p_idempotency_key)),0) < 8 then raise exception 'idempotency key must be at least 8 characters'; end if;
  select m.tenant_id,m.program_id,m.points_balance into v_tenant,v_program,v_balance
  from public.poac_wallet_memberships m where m.id = p_membership_id for update;
  if v_tenant is null then raise exception 'membership not found'; end if;
  if not public.poac_wallet_has_tenant_role(v_tenant,array['owner','manager','staff','cashier']) then raise exception 'not authorized'; end if;
  select * into v_existing from public.poac_wallet_sales where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.membership_id <> p_membership_id then raise exception 'idempotency key was already used for a different membership'; end if;
    return jsonb_build_object('sale_id',v_existing.id,'points_awarded',v_existing.points_awarded,'points_balance',v_balance,'duplicate',true);
  end if;
  select points_per_unit into v_rate from public.poac_wallet_loyalty_programs where id = v_program and tenant_id = v_tenant and is_active;
  if v_rate is null then raise exception 'loyalty program is inactive'; end if;
  v_points := floor(p_amount * v_rate)::bigint;
  if v_points < 0 then raise exception 'calculated points are invalid'; end if;
  insert into public.poac_wallet_sales(tenant_id,membership_id,branch_id,cashier_user_id,sale_reference,amount,currency,points_awarded,idempotency_key)
  select v_tenant,p_membership_id,p_branch_id,auth.uid(),p_sale_reference,p_amount,lp.currency,v_points,p_idempotency_key
  from public.poac_wallet_loyalty_programs lp where lp.id = v_program
  returning id into v_sale;
  if v_points > 0 then
    update public.poac_wallet_memberships set points_balance = points_balance + v_points where id = p_membership_id returning points_balance into v_balance;
    insert into public.poac_wallet_loyalty_transactions(tenant_id,membership_id,actor_user_id,branch_id,entry_type,points_delta,reason,idempotency_key)
    values(v_tenant,p_membership_id,auth.uid(),p_branch_id,'earn',v_points,coalesce('Sale ' || nullif(trim(p_sale_reference),''),'Purchase'),p_idempotency_key || ':sale-points')
    returning id into v_tx;
  end if;
  insert into public.poac_wallet_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(v_tenant,auth.uid(),'sale.recorded','sale',v_sale::text,jsonb_build_object('amount',p_amount,'points_awarded',v_points));
  return jsonb_build_object('sale_id',v_sale,'transaction_id',v_tx,'points_awarded',v_points,'points_balance',v_balance,'duplicate',false);
end $$;
grant execute on function public.poac_wallet_record_sale_and_award_points(uuid,numeric,text,text,uuid) to authenticated;

commit;
