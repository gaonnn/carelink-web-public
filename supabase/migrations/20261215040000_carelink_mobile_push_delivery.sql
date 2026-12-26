-- Read the project origin only from the server's private Vault.
create function carelink_private.edge_url(fn text) returns text
language plpgsql stable set search_path='' as $$
declare origin text;
begin
  select rtrim(decrypted_secret, '/') into origin from vault.decrypted_secrets
  where name='carelink_project_url';
  if origin is null or origin !~ '^https://[a-z0-9-]+[.]supabase[.]co$' then
    raise exception 'Configure carelink_project_url in Vault';
  end if;
  if fn not in ('carelink-mobile-push','carelink-timer') then
    raise exception 'Unknown worker';
  end if;
  return origin || '/functions/v1/' || fn;
end $$;
revoke all on function carelink_private.edge_url(text) from public,anon,authenticated;

create table carelink_private.push_devices (
 endpoint text primary key, owner_id uuid not null references auth.users(id) on delete cascade,
 keys jsonb not null, last_test timestamptz
);
create index push_device_owner on carelink_private.push_devices(owner_id);
create table carelink_private.push_keys (singleton boolean primary key check(singleton), pair jsonb not null);
create table carelink_private.push_jobs (
 ticket uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
 endpoint text references carelink_private.push_devices on delete cascade, owner_id uuid,
 alert_id bigint references public.carelink_alerts on delete cascade
);
alter table carelink_private.push_devices enable row level security;
alter table carelink_private.push_jobs enable row level security;
alter table carelink_private.push_keys enable row level security;
revoke all on carelink_private.push_jobs,carelink_private.push_devices,carelink_private.push_keys from public,anon,authenticated;
create function carelink_private.push_allowed(actor uuid, person text) returns boolean
language sql stable set search_path='' as $$
 select exists(select from carelink_monitor_access.admins where user_id=actor)
 or exists(select from public.carelink_assignments where user_id=actor and (person is null or participant_id=person))
$$;
create function carelink_private.queue_push(url text, actor uuid, event_id bigint) returns bigint
language plpgsql security definer set search_path='' as $$
declare token uuid;
begin
 insert into carelink_private.push_jobs(endpoint,owner_id,alert_id) values(url,actor,event_id) returning ticket into token;
 return net.http_post(url:=carelink_private.edge_url('carelink-mobile-push'),
    body:=jsonb_build_object('ticket',token),timeout_milliseconds:=15000);
end $$;
create function carelink_private.alert_push() returns trigger language plpgsql security definer set search_path='' as $$
declare d record;
begin
 if new.created_at < now()-interval '5 minutes' or new.metric not in ('heart_rate','spo2','wear_suspected','battery','collection') then return new; end if;
 for d in select * from carelink_private.push_devices where carelink_private.push_allowed(owner_id,new.participant_id) loop
   perform carelink_private.queue_push(d.endpoint,d.owner_id,new.id);
 end loop;
 return new;
exception when others then
 raise warning 'CareLink push queue failed: %',sqlstate;
 return new;
end $$;
revoke all on function carelink_private.push_allowed(uuid,text),carelink_private.queue_push(text,uuid,bigint),carelink_private.alert_push() from public,anon,authenticated;
create trigger carelink_push_new_alert after insert on public.carelink_alerts for each row execute function carelink_private.alert_push();

create function public.carelink_push_device(action text, subscription jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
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
 elsif action='test' and allowed then
   update carelink_private.push_devices set last_test=now() where endpoint=url and owner_id=actor and (last_test is null or last_test<now()-interval '15 seconds');
   if not found then raise exception 'Wait before testing'; end if;
   perform carelink_private.queue_push(url,actor,null);
 elsif action<>'status' then raise exception 'Access denied'; end if;
 select exists(select from carelink_private.push_devices where endpoint=url and owner_id=actor) into active;
 return jsonb_build_object('active',active,'allowed',allowed,'key',(select pair->>'publicKey' from carelink_private.push_keys));
end $$;
revoke all on function public.carelink_push_device(text,jsonb) from public,anon;
grant execute on function public.carelink_push_device(text,jsonb) to authenticated;

create function public.carelink_push_worker(job uuid, proposed jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j carelink_private.push_jobs; d carelink_private.push_devices; person text;
begin
 delete from carelink_private.push_jobs where ticket=job returning * into j;
 if not found or j.created_at<now()-interval '5 minutes' then return null; end if;
 if j.endpoint is null then
   insert into carelink_private.push_keys values(true,proposed) on conflict do nothing;
   return jsonb_build_object('initialized',true);
 end if;
 select * into d from carelink_private.push_devices where endpoint=j.endpoint and owner_id=j.owner_id;
 if not found then return null; end if;
 if j.alert_id is not null then
   select participant_id into person from public.carelink_alerts where id=j.alert_id;
   if person is null then return null; end if;
 end if;
 if not carelink_private.push_allowed(d.owner_id,person) then return null; end if;
 return jsonb_build_object('pair',(select pair from carelink_private.push_keys),'test',j.alert_id is null,
   'subscription',jsonb_build_object('endpoint',d.endpoint,'keys',d.keys));
end $$;
create function public.carelink_push_expire(url text) returns void language sql security definer set search_path='' as $$
 delete from carelink_private.push_devices where endpoint=url
$$;
revoke all on function public.carelink_push_worker(uuid,jsonb),public.carelink_push_expire(text) from public,anon,authenticated;
grant execute on function public.carelink_push_worker(uuid,jsonb),public.carelink_push_expire(text) to service_role;
select cron.schedule('carelink-clean-expired-push-jobs','23 * * * *',$job$delete from carelink_private.push_jobs where created_at<now()-interval '10 minutes'$job$);
notify pgrst,'reload schema';
-- The project administrator can initialize Web Push after configuring the worker.
