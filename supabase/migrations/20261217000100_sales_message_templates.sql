-- Sales → WhatsApp templates: ready-to-send messages for the sales team.
-- Each row points at an approved WhatsApp template from Messaging and stores the
-- sending number, how {{variables}} fill from a lead, and an optional status change.

create table if not exists public.sales_message_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 80),
  description text check (description is null or char_length(description) <= 280),
  template_id uuid not null references public.message_templates (id) on delete cascade,
  connected_account_id uuid references public.connected_accounts (id) on delete set null,
  variable_mapping jsonb not null default '{}'::jsonb,
  header_media_url text,
  move_to_status public.lead_status,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_by uuid references public.users (id) on delete set null default auth.uid(),
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists sales_message_templates_org_idx
  on public.sales_message_templates (organization_id, sort_order);

alter table public.sales_message_templates enable row level security;

-- Everyone who works leads can see the configured messages; managers change them.
drop policy if exists "sales_message_templates: sales read" on public.sales_message_templates;
create policy "sales_message_templates: sales read" on public.sales_message_templates
  for select to authenticated
  using (public.has_org_permission(organization_id, 'sales.work'));

drop policy if exists "sales_message_templates: manage insert" on public.sales_message_templates;
create policy "sales_message_templates: manage insert" on public.sales_message_templates
  for insert to authenticated
  with check (public.has_org_permission(organization_id, 'sales.manage'));

drop policy if exists "sales_message_templates: manage update" on public.sales_message_templates;
create policy "sales_message_templates: manage update" on public.sales_message_templates
  for update to authenticated
  using (public.has_org_permission(organization_id, 'sales.manage'))
  with check (public.has_org_permission(organization_id, 'sales.manage'));

drop policy if exists "sales_message_templates: manage delete" on public.sales_message_templates;
create policy "sales_message_templates: manage delete" on public.sales_message_templates
  for delete to authenticated
  using (public.has_org_permission(organization_id, 'sales.manage'));

