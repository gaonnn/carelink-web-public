alter table carelink_private.push_devices add column test_due timestamptz;
create table carelink_private.push_tracking(
 request_id bigint primary key,endpoint text not null references carelink_private.push_devices(endpoint) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,alert_id bigint references public.carelink_alerts(id) on delete cascade,
 sent timestamptz not null default now(),ack_at timestamptz,delivery text not null default 'pending',stage int not null default 0
);
create index on carelink_private.push_tracking(owner_id,sent desc);
create index on carelink_private.push_tracking(alert_id,endpoint);
alter table carelink_private.push_tracking enable row level security;
revoke all on carelink_private.push_tracking from anon,authenticated,public;
CREATE OR REPLACE FUNCTION carelink_private.queue_push(url text, actor uuid, event_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare token uuid; req bigint;
begin
 insert into carelink_private.push_jobs(endpoint,owner_id,alert_id) values(url,actor,event_id) returning ticket into token;
 req:=net.http_post(url:=carelink_private.edge_url('carelink-mobile-push'),
    body:=jsonb_build_object('ticket',token),timeout_milliseconds:=15000);
begin
 insert into carelink_private.push_tracking(endpoint,owner_id,alert_id,request_id)
 values(url,actor,event_id,req);
 exception when others then raise warning 'Push tracking failed %',sqlstate; end;
 return req;
end $function$;

CREATE OR REPLACE FUNCTION public.carelink_push_device(action text, subscription jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); url text:=subscription->>'endpoint'; allowed boolean; active boolean;
begin
 if actor is null then raise exception 'Login required'; end if;
 allowed:=carelink_private.push_allowed(actor,null);
 if action='remove' then
   delete from carelink_private.push_devices where endpoint=url and owner_id=actor;
 elsif action='save' and allowed then
   if url is null or length(url)>2048 or url !~ '^https://(web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/[^[:space:]]+$'
     or coalesce(subscription#>>'{keys,p256dh}','') !~ '^[a-zA-Z0-9_-]{87}$'
     or coalesce(subscription#>>'{keys,auth}','') !~ '^[a-zA-Z0-9_-]{22}$' then raise exception 'Invalid subscription'; end if;
   if (select count(*) from carelink_private.push_devices where owner_id=actor and endpoint<>url)>=10 then raise exception 'Device limit'; end if;
   insert into carelink_private.push_devices(endpoint,owner_id,keys) values(url,actor,jsonb_build_object('auth',subscription#>>'{keys,auth}','p256dh',subscription#>>'{keys,p256dh}'))
    on conflict(endpoint) do update set keys=excluded.keys where push_devices.owner_id=actor;
   if not found then raise exception 'Device in use'; end if;
 elsif action='delayed' and allowed then
   update carelink_private.push_devices set last_test=now(),test_due=now()+interval '15 seconds'
   where endpoint=url and owner_id=actor and (last_test is null or last_test<now()-interval '30 seconds');
   if not found then raise exception 'Wait before testing'; end if;
 elsif action='test' and allowed then
   update carelink_private.push_devices set last_test=now() where endpoint=url and owner_id=actor and (last_test is null or last_test<now()-interval '15 seconds');
   if not found then raise exception 'Wait before testing'; end if;
   perform carelink_private.queue_push(url,actor,null);
 elsif action<>'status' then raise exception 'Access denied'; end if;
 select exists(select from carelink_private.push_devices where endpoint=url and owner_id=actor) into active;
 return jsonb_build_object('active',active,'due',(select test_due from carelink_private.push_devices where endpoint=url and owner_id=actor),
 'recent',(select coalesce(jsonb_agg(x order by x.sent desc),'[]'::jsonb) from (
 select sent,alert_id is null as test,ack_at,delivery from carelink_private.push_tracking
 where endpoint=url and owner_id=actor order by sent desc limit 5) x),'allowed',allowed,'key',(select pair->>'publicKey' from carelink_private.push_keys));
end $function$
;
create function carelink_private.push_current(a public.carelink_alerts) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from carelink_private.alert_test_state s
 join public.carelink_device_bindings b on b.device_id=s.device_id and b.participant_id=s.participant_id and b.bound_at=s.bound_at
 join public.carelink_alert_settings cfg on cfg.participant_id=b.participant_id
 where s.participant_id=a.participant_id and s.metric=a.metric and s.active and s.last_logged_at=a.created_at
 and a.metric in ('heart_rate','spo2','wear_suspected') and a.created_at>now()-interval '5 minutes')
$$;
create function public.carelink_push_inbox(ack_id bigint default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null then raise exception 'Login required'; end if;
 if ack_id is not null then
 update carelink_private.push_tracking t set ack_at=now() from public.carelink_alerts a where t.owner_id=actor and t.alert_id=ack_id and a.id=t.alert_id and t.ack_at is null and carelink_private.push_allowed(actor,a.participant_id);
 end if;
 return (select jsonb_build_object('pending',coalesce(jsonb_agg(distinct a.id::text) filter(where t.ack_at is null and carelink_private.push_current(a)), '[]'),
 'acked',coalesce(jsonb_agg(distinct a.id::text) filter(where t.ack_at is not null),'[]'))
 from carelink_private.push_tracking t join public.carelink_alerts a on t.alert_id=a.id
 where t.owner_id=actor and t.sent>now()-interval '30 minutes' and carelink_private.push_allowed(actor,a.participant_id));
end $$;
revoke all on function public.carelink_push_inbox(bigint) from public,anon;
grant execute on function public.carelink_push_inbox(bigint) to authenticated;
create function carelink_private.dispatch_reminders() returns void language plpgsql security definer set search_path='' as $$
declare r record; step int; req bigint;
begin
 if not pg_try_advisory_xact_lock(624803832) then return; end if;
 for r in update carelink_private.push_devices set test_due=null where test_due<=now() returning * loop
  if carelink_private.push_allowed(r.owner_id,null) and r.last_test>now()-interval '2 minutes' then
    perform carelink_private.queue_push(r.endpoint,r.owner_id,null);
  end if;
 end loop;
 for r in select t.request_id,t.endpoint,t.owner_id,t.alert_id,t.sent from carelink_private.push_tracking t
 join public.carelink_alerts a on a.id=t.alert_id
 where t.stage in (0,1) and t.ack_at is null and t.sent>now()-interval '4 minutes'
 and t.sent<=now()-case t.stage when 0 then interval '1 minute' else interval '3 minutes' end
 and carelink_private.push_current(a) and carelink_private.push_allowed(t.owner_id,a.participant_id)
 for update of t skip locked loop
  step:=case when r.sent<=now()-interval '3 minutes' then 2 else 1 end;
  update carelink_private.push_tracking set stage=step where request_id=r.request_id;
  req:=carelink_private.queue_push(r.endpoint,r.owner_id,r.alert_id);
  update carelink_private.push_tracking set stage=9 where request_id=req;
 end loop;
 update carelink_private.push_tracking t set delivery=case when n.status_code=200 then 'accepted' else 'failed' end
 from net._http_response n where t.request_id=n.id and t.delivery='pending';
 update carelink_private.push_tracking set delivery='unknown' where delivery='pending' and sent<now()-interval '2 minutes';
 delete from carelink_private.push_tracking where sent<now()-interval '7 days';
end $$;
revoke all on function carelink_private.dispatch_reminders(),carelink_private.push_current(public.carelink_alerts),carelink_private.queue_push(text,uuid,bigint) from public,anon,authenticated;
select cron.schedule('carelink-background-push','10 seconds','select carelink_private.dispatch_reminders()');
