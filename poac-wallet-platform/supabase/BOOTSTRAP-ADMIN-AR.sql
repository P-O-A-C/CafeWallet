-- شغّل بعد إنشاء مستخدم POAC Admin في Supabase Auth.
-- استبدل البريد قبل التنفيذ.
insert into public.platform_admins(user_id, role)
select id, 'super_admin'
from auth.users
where lower(email) = lower('YOUR-POAC-ADMIN-EMAIL')
on conflict (user_id) do update set role = excluded.role;
