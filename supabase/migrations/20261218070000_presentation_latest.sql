create table carelink_private.presentation (
 device_id text primary key, participant_id text not null, bound_at timestamptz not null,
 slot integer unique not null
);
alter table carelink_private.presentation enable row level security;
revoke all on carelink_private.presentation from public,anon,authenticated;
-- Enroll consented bindings privately per deployment. Default to no public data.
create function public.carelink_presentation() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('slot',p.slot,'signals',
  (select jsonb_agg(jsonb_build_object('metric',s.metric,'value',s.value,'at',s.measured_at)) from
    (select distinct on (m.metric) m.metric,m.value,m.measured_at from public.band_measurements m
     where m.device_id=p.device_id and m.user_id=p.participant_id and m.metric in ('heart_rate','spo2')
     and m.measured_at>=p.bound_at and m.measured_at<=now()
     order by m.metric,m.measured_at desc,m.id desc) s)
 ) order by p.slot),'[]'::jsonb)
 from carelink_private.presentation p join public.carelink_device_bindings b using(device_id,participant_id,bound_at)
 
$$;
revoke all on function public.carelink_presentation() from public;
-- The time-limited live view in the next migration supersedes this RPC.
revoke all on function public.carelink_presentation() from anon,authenticated;
