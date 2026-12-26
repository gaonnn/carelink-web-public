-- ONMAEK mobile data, profile, alerts, and push-token storage.
-- This migration expects the existing CareLink participant, assignment,
-- admin, device, and band_measurements tables.

create table public.carelink_profiles (
  participant_id text primary key references public.carelink_participants(id) on delete cascade,
  photo_url text,
  medical_notes text,
  hr_min integer not null default 50 check (hr_min between 30 and 200),
  hr_max integer not null default 120 check (hr_max between 40 and 220),
  spo2_min integer not null default 92 check (spo2_min between 70 and 100),
  temp_min numeric(4,1) not null default 35.5 check (temp_min between 30 and 42),
  temp_max numeric(4,1) not null default 37.5 check (temp_max between 30 and 42),
  updated_at timestamptz not null default now(),
  constraint carelink_profiles_hr_range check (hr_min < hr_max),
  constraint carelink_profiles_temp_range check (temp_min < temp_max)
);

create table public.carelink_temperature_readings (
  id bigint generated always as identity primary key,
  participant_id text not null references public.carelink_participants(id) on delete cascade,
  value numeric(4,1) not null check (value between 30 and 45),
  measured_at timestamptz not null,
  received_at timestamptz not null default now(),
  source text not null default 'manual' check (source = 'manual'),
  unique (participant_id, measured_at, value)
);
create index carelink_temperature_participant_time_idx
  on public.carelink_temperature_readings (participant_id, measured_at desc);

create table public.carelink_alerts (
  id bigint generated always as identity primary key,
  participant_id text not null references public.carelink_participants(id) on delete cascade,
  metric text not null check (metric in ('heart_rate', 'spo2', 'temperature', 'device', 'system')),
  severity text not null default 'warning' check (severity in ('critical', 'warning', 'info')),
  title text not null,
  message text not null,
  value numeric,
  threshold text,
  status text not null default 'active' check (status in ('active', 'acknowledged', 'resolved')),
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references auth.users(id) on delete set null
);
create index carelink_alerts_participant_time_idx
  on public.carelink_alerts (participant_id, created_at desc);
create index carelink_alerts_active_idx
  on public.carelink_alerts (participant_id, status, created_at desc);

create table public.carelink_push_tokens (
  user_id uuid not null references auth.users(id) on delete cascade,
  expo_push_token text not null,
  platform text not null check (platform in ('ios', 'android')),
  updated_at timestamptz not null default now(),
  primary key (user_id, expo_push_token)
);
create index carelink_push_tokens_user_idx on public.carelink_push_tokens (user_id);

alter table public.carelink_profiles enable row level security;
alter table public.carelink_temperature_readings enable row level security;
alter table public.carelink_alerts enable row level security;
alter table public.carelink_push_tokens enable row level security;

create policy carelink_profiles_assigned_read on public.carelink_profiles
  for select to authenticated
  using (
    exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid()))
    or exists (
      select 1 from public.carelink_assignments a
      where a.participant_id = carelink_profiles.participant_id
        and a.caregiver_id = (select auth.uid())
    )
  );
create policy carelink_profiles_admin_insert on public.carelink_profiles
  for insert to authenticated
  with check (
    exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid()))
  );
create policy carelink_profiles_admin_update on public.carelink_profiles
  for update to authenticated
  using (exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid())));
create policy carelink_profiles_admin_delete on public.carelink_profiles
  for delete to authenticated
  using (exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid())));

create policy carelink_temperature_assigned_read on public.carelink_temperature_readings
  for select to authenticated
  using (
    exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid()))
    or exists (
      select 1 from public.carelink_assignments a
      where a.participant_id = carelink_temperature_readings.participant_id
        and a.caregiver_id = (select auth.uid())
    )
  );

create policy carelink_alerts_assigned_read on public.carelink_alerts
  for select to authenticated
  using (
    exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid()))
    or exists (
      select 1 from public.carelink_assignments a
      where a.participant_id = carelink_alerts.participant_id
        and a.caregiver_id = (select auth.uid())
    )
  );
create policy carelink_alerts_assigned_ack on public.carelink_alerts
  for update to authenticated
  using (
    status = 'active'
    and (
      exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid()))
      or exists (
        select 1 from public.carelink_assignments a
        where a.participant_id = carelink_alerts.participant_id
          and a.caregiver_id = (select auth.uid())
      )
    )
  )
  with check (
    acknowledged_by = (select auth.uid())
    and (
      exists (select 1 from public.carelink_admins a where a.user_id = (select auth.uid()))
      or exists (
        select 1 from public.carelink_assignments a
        where a.participant_id = carelink_alerts.participant_id
          and a.caregiver_id = (select auth.uid())
      )
    )
  );

create policy carelink_push_tokens_self_select on public.carelink_push_tokens
  for select to authenticated using (user_id = (select auth.uid()));
create policy carelink_push_tokens_self_insert on public.carelink_push_tokens
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy carelink_push_tokens_self_update on public.carelink_push_tokens
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy carelink_push_tokens_self_delete on public.carelink_push_tokens
  for delete to authenticated using (user_id = (select auth.uid()));

-- Explicit grants are required for new tables to be exposed through the Data API.
grant select on public.carelink_profiles, public.carelink_temperature_readings, public.carelink_alerts
  to authenticated;
grant insert, update, delete on public.carelink_profiles to authenticated;
grant update (status, acknowledged_at, acknowledged_by) on public.carelink_alerts to authenticated;
grant select, insert, update, delete on public.carelink_push_tokens to authenticated;

-- Server-side Edge Functions use the service role; this key is never shipped to clients.
grant all on public.carelink_profiles, public.carelink_temperature_readings, public.carelink_alerts, public.carelink_push_tokens to service_role;
grant usage, select on sequence public.carelink_temperature_readings_id_seq to service_role;
grant usage, select on sequence public.carelink_alerts_id_seq to service_role;
