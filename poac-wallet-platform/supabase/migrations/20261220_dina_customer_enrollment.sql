-- Dina's Corner customer self-enrollment (no OTP).
-- Phone numbers are unique per tenant; birth date is optional.
begin;
alter table public.poac_wallet_customers
  add column if not exists birth_date date;
create index if not exists idx_poac_wallet_customers_tenant_phone
  on public.poac_wallet_customers(tenant_id, phone);
commit;
