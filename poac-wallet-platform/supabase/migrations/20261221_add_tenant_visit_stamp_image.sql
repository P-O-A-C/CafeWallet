-- Tenant-specific icon displayed inside completed visit circles.
alter table public.poac_wallet_tenants
  add column if not exists stamp_image_url text;

-- Public read is intentional so customer cards can render the icon without an authenticated storage session.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'poac-wallet-assets',
  'poac-wallet-assets',
  true,
  184320,
  array['image/webp','image/png','image/jpeg']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
