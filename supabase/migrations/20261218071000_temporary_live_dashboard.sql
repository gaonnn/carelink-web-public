create table carelink_private.presentation_window (singleton boolean primary key default true check(singleton), until_at timestamptz not null);
revoke all on carelink_private.presentation_window from public,anon,authenticated;
alter table carelink_private.presentation_window enable row level security;
create function public.carelink_live_view() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare deadline timestamptz; payload jsonb;
begin
 select until_at into deadline from carelink_private.presentation_window where singleton;
 if deadline is null or deadline<=clock_timestamp() then return jsonb_build_object('authorized',false);end if;
 with people as materialized (
 select p.participant_id original_id,p.device_id original_device,p.bound_at,'viewer-'||p.slot as id,'착용자 0'||p.slot as display_label
 from carelink_private.presentation p join public.carelink_device_bindings b using(device_id,participant_id,bound_at)
 ), bindings as (
 select id participant_id,'band-'||id as device_id,original_device,bound_at from people
 ), samples as (
   select p.id as user_id,b.device_id,m.id,m.metric,m.value,m.measured_at,m.received_at,'band'::text as source,m.validation
   from people p join bindings b on b.participant_id=p.id
   cross join (values ('heart_rate'),('spo2')) as metrics(metric)
   cross join lateral (select m.id,m.metric,m.value,m.measured_at,m.received_at,m.source,m.validation from public.band_measurements m where m.user_id=p.original_id and m.device_id=b.original_device and m.metric=metrics.metric and m.measured_at>=b.bound_at order by m.measured_at desc,m.id desc limit 500) m
 ), alerts as (
   select a.id,p.id as participant_id,a.metric,case when a.metric='heart_rate' then case when a.title like '%높은%' then '심박수 상한 초과' else '심박수 하한 미만' end when a.metric='spo2' then '산소포화도 하한 미만' when a.metric='battery' then '배터리 부족' when a.metric='collection' then '수집 통신 지연' else '미착용' end as title,'개인정보가 포함된 상세 내용은 비공개입니다.'::text as message,'기록'::text as status,a.created_at from public.carelink_alerts a join people p on p.original_id=a.participant_id where a.created_at>=p.bound_at and a.metric in ('heart_rate','spo2','battery','collection','wear_suspected') order by a.created_at desc limit 100
 )
 select jsonb_build_object(
 'authorized',true,'expires_at',deadline,'remaining_ms',floor(extract(epoch from (deadline-clock_timestamp()))*1000),
 'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'display_label',p.display_label) order by p.id) from people p),'[]'::jsonb),
 'bindings',coalesce((select jsonb_agg(jsonb_build_object('device_id',b.device_id,'participant_id',b.participant_id,'bound_at',b.bound_at)) from bindings b),'[]'::jsonb),
 'devices',coalesce((select jsonb_agg(jsonb_build_object('device_id',b.device_id,'display_label','등록 스마트밴드')) from bindings b),'[]'::jsonb),
 'samples',coalesce((select jsonb_agg(to_jsonb(s) order by s.measured_at desc,s.id desc) from samples s),'[]'::jsonb),
 'alerts',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from alerts a),'[]'::jsonb),
 'gatewayStatus',coalesce((select jsonb_agg(jsonb_build_object('device_id',b.device_id,'heartbeat_at',g.heartbeat_at,'csv_modified_at',g.csv_modified_at,'eligible_count',g.eligible_count,'inserted_count',g.inserted_count,'hr_missed_cycles',g.hr_missed_cycles,'hr_cycle_bound_at',g.hr_cycle_bound_at)) from bindings b join public.carelink_gateway_status g on g.device_id=b.original_device),'[]'::jsonb),
 'telemetry',coalesce((select jsonb_agg(jsonb_build_object('device_id',b.device_id,'battery_percent',t.battery_percent,'battery_read_at',t.battery_read_at)) from bindings b join public.carelink_device_telemetry t on t.device_id=b.original_device),'[]'::jsonb),
 'wear',coalesce((select jsonb_agg(jsonb_build_object('device_id',b.device_id,'wear_candidate',w.wear_candidate,'observed_at',w.observed_at)) from bindings b join public.carelink_wear_observations w on w.device_id=b.original_device and w.observed_at>=b.bound_at),'[]'::jsonb),
 'settings',coalesce((select jsonb_agg(jsonb_build_object('participant_id',p.id,'repeat_minutes',a.repeat_minutes,'hr_low',a.hr_low,'hr_high',a.hr_high,'spo2_low',a.spo2_low,'battery_low',a.battery_low,'wear_alert_requested',a.wear_alert_requested,'updated_at',a.updated_at)) from people p join public.carelink_alert_settings a on a.participant_id=p.original_id),'[]'::jsonb),
 'management',jsonb_build_object('can_manage',false,'is_monitor',true),'unavailable','[]'::jsonb
 ) into payload;
 return payload;
end $$;
revoke all on function public.carelink_live_view() from public,anon,authenticated;
grant execute on function public.carelink_live_view() to anon,authenticated;
