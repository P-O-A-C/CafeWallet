select
  t.name as company,
  lp.name as loyalty_program,
  lp.earn_mode,
  lp.stamps_per_visit,
  lp.max_stamps_per_card,
  lp.is_active,
  (select count(*) from public.poac_wallet_branches b where b.tenant_id = t.id and b.is_active) as active_branches,
  (select count(*) from public.poac_wallet_memberships m where m.tenant_id = t.id) as memberships,
  (select count(*) from public.poac_wallet_visit_stamps vs where vs.tenant_id = t.id) as recorded_visits
from public.poac_wallet_tenants t
join public.poac_wallet_loyalty_programs lp on lp.tenant_id = t.id
where t.id = '2022386a-6457-43f9-bb64-e8dc583bb680'
  and lp.id = 'd6399422-d540-4181-8e67-5059c0964f79';

select id, name, is_active
from public.poac_wallet_branches
where tenant_id = '2022386a-6457-43f9-bb64-e8dc583bb680'
order by name;
