-- Tangent: Sales — leads, call notes, activity timeline and WhatsApp template sends.
-- Requires 20261216000100_sales_role.sql (adds the 'sales' member role).
-- Idempotent — safe to re-run after a partial apply.

-- ---------------------------------------------------------------------------
-- Permissions (mirrored from src/lib/auth/permissions.ts)
-- ---------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('sales.work', 'Work sales leads: call, write notes, update status, send WhatsApp templates'),
  ('sales.manage', 'Import and sync leads, assign leads to sales executives, delete leads')
on conflict (key) do nothing;

insert into public.role_permissions (role, permission) values
  ('owner', 'sales.work'),
  ('owner', 'sales.manage'),
  ('admin', 'sales.work'),
  ('admin', 'sales.manage'),
  ('marketer', 'sales.work'),
  ('marketer', 'sales.manage'),
  ('sales', 'sales.work'),
  ('sales', 'analytics.view')
on conflict (role, permission) do nothing;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

do $$ begin
  create type public.lead_source as enum (
    'meta_lead_ad', 'manual', 'inbound_call', 'csv_import', 'campaign', 'other'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.lead_status as enum (
    'new', 'contacted', 'follow_up', 'interested', 'demo_scheduled', 'won', 'lost'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.lead_activity_kind as enum (
    'created', 'call', 'status_change', 'note', 'whatsapp_template', 'assignment', 'follow_up'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.lead_call_outcome as enum (
    'connected', 'no_answer', 'busy', 'call_back_later', 'not_interested', 'wrong_number', 'voicemail'
  );
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- Leads
-- ---------------------------------------------------------------------------

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 160),
  phone_e164 text,
  email text,
  company text,
  source public.lead_source not null default 'manual',
  status public.lead_status not null default 'new',
  campaign_name text,
  meta_lead_id text,
  meta_page_id text,
  meta_form_id text,
  meta_form_name text,
  meta_ad_id text,
  meta_ad_name text,
  meta_campaign_id text,
  -- Raw Meta lead-form answers / CSV extras, shown on the lead page.
  form_answers jsonb not null default '{}'::jsonb,
  product_interest text,
  assigned_to uuid references public.users (id) on delete set null,
  next_follow_up_at timestamptz,
  last_contacted_at timestamptz,
  converted_at timestamptz,
  lost_reason text,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  check (email is null or email ~* '^[^@]+@[^@]+\.[^@]+$'),
  -- Plain (non-partial) unique so PostgREST upserts can target it; NULLs never collide.
  constraint leads_org_meta_lead_unique unique (organization_id, meta_lead_id)
);

create index if not exists leads_org_status_idx
  on public.leads (organization_id, status, created_at desc)
  where deleted_at is null;

create index if not exists leads_org_assignee_idx
  on public.leads (organization_id, assigned_to)
  where deleted_at is null;

create index if not exists leads_org_follow_up_idx
  on public.leads (organization_id, next_follow_up_at)
  where deleted_at is null and next_follow_up_at is not null;

create index if not exists leads_org_phone_idx
  on public.leads (organization_id, phone_e164)
  where deleted_at is null and phone_e164 is not null;

drop trigger if exists leads_updated_at on public.leads;
create trigger leads_updated_at before update on public.leads
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Notes (written live while on a call; autosaved, so they are editable)
-- ---------------------------------------------------------------------------

create table if not exists public.lead_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 20000),
  author_id uuid references public.users (id) on delete set null,
  author_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists lead_notes_lead_idx on public.lead_notes (lead_id, created_at desc);

drop trigger if exists lead_notes_updated_at on public.lead_notes;
create trigger lead_notes_updated_at before update on public.lead_notes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Activity timeline + call log
-- ---------------------------------------------------------------------------

create table if not exists public.lead_activities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  kind public.lead_activity_kind not null,
  call_outcome public.lead_call_outcome,
  call_direction text check (call_direction is null or call_direction in ('outbound', 'inbound')),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  summary text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  actor_id uuid references public.users (id) on delete set null,
  actor_name text not null default '',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists lead_activities_lead_idx on public.lead_activities (lead_id, occurred_at desc);
create index if not exists lead_activities_org_idx on public.lead_activities (organization_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- WhatsApp template sends per lead
-- ---------------------------------------------------------------------------

create table if not exists public.lead_template_sends (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  template_id uuid references public.message_templates (id) on delete set null,
  template_name text not null,
  template_language text not null default 'en',
  connected_account_id uuid references public.connected_accounts (id) on delete set null,
  status text not null check (status in ('sent', 'failed')),
  provider_message_id text,
  error_message text,
  body_parameters jsonb not null default '[]'::jsonb,
  sent_by uuid references public.users (id) on delete set null,
  sent_at timestamptz not null default now()
);

create index if not exists lead_template_sends_lead_idx on public.lead_template_sends (lead_id, sent_at desc);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.leads enable row level security;
alter table public.lead_notes enable row level security;
alter table public.lead_activities enable row level security;
alter table public.lead_template_sends enable row level security;

drop policy if exists "leads: sales read" on public.leads;
create policy "leads: sales read" on public.leads
  for select to authenticated
  using (deleted_at is null and public.has_org_permission(organization_id, 'sales.work'));

drop policy if exists "leads: sales insert" on public.leads;
create policy "leads: sales insert" on public.leads
  for insert to authenticated
  with check (public.has_org_permission(organization_id, 'sales.work'));

drop policy if exists "leads: sales update" on public.leads;
create policy "leads: sales update" on public.leads
  for update to authenticated
  using (public.has_org_permission(organization_id, 'sales.work'))
  with check (public.has_org_permission(organization_id, 'sales.work'));

drop policy if exists "leads: managers delete" on public.leads;
create policy "leads: managers delete" on public.leads
  for delete to authenticated
  using (public.has_org_permission(organization_id, 'sales.manage'));

drop policy if exists "lead_notes: sales read" on public.lead_notes;
create policy "lead_notes: sales read" on public.lead_notes
  for select to authenticated
  using (public.has_org_permission(organization_id, 'sales.work'));

drop policy if exists "lead_notes: sales write" on public.lead_notes;
create policy "lead_notes: sales write" on public.lead_notes
  for all to authenticated
  using (public.has_org_permission(organization_id, 'sales.work'))
  with check (public.has_org_permission(organization_id, 'sales.work'));

drop policy if exists "lead_activities: sales read" on public.lead_activities;
create policy "lead_activities: sales read" on public.lead_activities
  for select to authenticated
  using (public.has_org_permission(organization_id, 'sales.work'));

-- Timeline entries are append-only for members.
drop policy if exists "lead_activities: sales insert" on public.lead_activities;
create policy "lead_activities: sales insert" on public.lead_activities
  for insert to authenticated
  with check (public.has_org_permission(organization_id, 'sales.work'));

drop policy if exists "lead_template_sends: sales read" on public.lead_template_sends;
create policy "lead_template_sends: sales read" on public.lead_template_sends
  for select to authenticated
  using (public.has_org_permission(organization_id, 'sales.work'));

drop policy if exists "lead_template_sends: sales insert" on public.lead_template_sends;
create policy "lead_template_sends: sales insert" on public.lead_template_sends
  for insert to authenticated
  with check (public.has_org_permission(organization_id, 'sales.work'));
