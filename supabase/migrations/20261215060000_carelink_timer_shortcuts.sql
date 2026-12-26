create table carelink_private.timer_preferences(
 actor uuid primary key references auth.users(id) on delete cascade,
 pattern text unique not null default ('CL-'||replace(gen_random_uuid()::text,'-','')),
 enabled boolean not null default false,
 verified_for text, last_test timestamptz
);
create table carelink_private.timer_jobs(
 ticket uuid primary key default gen_random_uuid(), actor uuid references carelink_private.timer_preferences(actor) on delete cascade not null,
 alert_id bigint references public.carelink_alerts(id) on delete cascade, queued timestamptz default now() not null,
 state text default 'queued' not null, unique(actor,alert_id)
);
alter table carelink_private.timer_preferences enable row level security;
alter table carelink_private.timer_jobs enable row level security;
revoke all on carelink_private.timer_preferences,carelink_private.timer_jobs from anon,authenticated,public;
create function carelink_private.timer_config() returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('sender',max(decrypted_secret) filter(where name='carelink_timer_from'),
 'test_only',max(decrypted_secret) filter(where name='carelink_timer_test_recipient'),
 'configured',bool_or(name='carelink_timer_key' and length(decrypted_secret)>10))
 from vault.decrypted_secrets where name in ('carelink_timer_key','carelink_timer_from','carelink_timer_test_recipient')
$$;
create function carelink_private.timer_queue(who uuid,aid bigint) returns void language plpgsql set search_path='' as $$
declare t uuid;
begin
 insert into carelink_private.timer_jobs(actor,alert_id) values(who,aid) on conflict do nothing returning ticket into t;
 if t is not null then
 perform net.http_post(url:=carelink_private.edge_url('carelink-timer'),body:=jsonb_build_object('ticket',t),timeout_milliseconds:=15000);
 end if;
end $$;
create function public.carelink_timer(action text default 'status') returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); addr text; cfg jsonb; ok boolean; permitted boolean; p carelink_private.timer_preferences; recent record;
begin
 select lower(email) into addr from auth.users where id=who and email_confirmed_at is not null;
 if addr is null then raise exception 'Confirmed account required'; end if;
 cfg:=carelink_private.timer_config();
 ok:=coalesce((cfg->>'configured')::boolean and (cfg->>'sender') is not null and
 (case when cfg->>'sender' ilike '%@resend.dev' then cfg->>'test_only'=addr else true end),false);
 permitted:=exists(select from public.carelink_alert_settings s where addr=any(s.recipient_emails) and (carelink_private.push_allowed(who,s.participant_id)));
 insert into carelink_private.timer_preferences(actor) values(who) on conflict do nothing;
 select * into p from carelink_private.timer_preferences where actor=who for update;
 if action='test' and ok and (p.last_test is null or p.last_test<now()-interval '60 seconds') then
  update carelink_private.timer_preferences set last_test=now() where actor=who;
  perform carelink_private.timer_queue(who,null);
 elsif action='on' and ok and permitted and cfg->>'sender' not ilike '%@resend.dev' and exists(select from carelink_private.timer_jobs where actor=who and alert_id is null and state='accepted' and queued>now()-interval '1 day') then
  update carelink_private.timer_preferences set enabled=true,verified_for=addr where actor=who returning * into p;
 elsif action='off' then
  update carelink_private.timer_preferences set enabled=false where actor=who returning * into p;
 elsif action<>'status' then raise exception 'Action unavailable'; end if;
 select queued,state,alert_id is null as test into recent from carelink_private.timer_jobs where actor=who order by queued desc limit 1;
 return jsonb_build_object('sender',cfg->>'sender','pattern',p.pattern,'ready',ok,'testOnly',cfg->>'sender' ilike '%@resend.dev','eligible',permitted,'passed',exists(select from carelink_private.timer_jobs where actor=who and alert_id is null and state='accepted' and queued>now()-interval '1 day'),
 'enabled',p.enabled and p.verified_for=addr,'last',recent.queued,'test',recent.test,'state',case when recent.state in ('queued','sending') and recent.queued<now()-interval '2 minutes' then 'unknown' else recent.state end);
end $$;
create function carelink_private.timer_alert() returns trigger language plpgsql security definer set search_path='' as $$
declare r record;
begin
 if new.metric in ('heart_rate','spo2','wear_suspected') and new.created_at>=now()-interval '5 minutes' then
 for r in select p.actor from carelink_private.timer_preferences p join public.carelink_alert_settings s on s.participant_id=new.participant_id
 where p.enabled and p.verified_for=any(s.recipient_emails) and (carelink_private.push_allowed(p.actor,new.participant_id)) loop
 perform carelink_private.timer_queue(r.actor,new.id);
 end loop;
 end if;
 return new;
exception when others then raise warning 'timer enqueue failed %',sqlstate; return new;
end $$;
create trigger carelink_timer_alert after insert on public.carelink_alerts for each row execute function carelink_private.timer_alert();
create function public.carelink_timer_worker(job uuid, outcome text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare j carelink_private.timer_jobs; p carelink_private.timer_preferences; cfg jsonb; addr text;
begin
 if outcome in ('accepted','failed') then
 update carelink_private.timer_jobs set state=outcome where ticket=job and state='sending'; return null;
 end if;
 update carelink_private.timer_jobs set state='sending' where ticket=job and state='queued' and queued>now()-interval '90 seconds' returning * into j;
 if not found then return null; end if;
 select * into p from carelink_private.timer_preferences where actor=j.actor;
 select lower(email) into addr from auth.users where id=j.actor and email_confirmed_at is not null;
 cfg:=carelink_private.timer_config();
 if addr is null or cfg->>'sender' is null or not coalesce((cfg->>'configured')::boolean,false) then return null; end if;
 if cfg->>'sender' ilike '%@resend.dev' and (j.alert_id is not null or addr is distinct from cfg->>'test_only') then return null; end if;
 if j.alert_id is not null and not (p.enabled and p.verified_for is not distinct from addr and exists(
 select from public.carelink_alerts a join public.carelink_alert_settings s using(participant_id)
 where a.id=j.alert_id and addr=any(s.recipient_emails) and (carelink_private.push_allowed(j.actor,a.participant_id)))) then return null; end if;
 return jsonb_build_object('sender',cfg->>'sender','recipient',addr,'pattern',p.pattern,'test',j.alert_id is null,'key',(select decrypted_secret from vault.decrypted_secrets where name='carelink_timer_key'));
end $$;
revoke all on function carelink_private.timer_config(),carelink_private.timer_queue(uuid,bigint),carelink_private.timer_alert(),public.carelink_timer_worker(uuid,text),public.carelink_timer(text) from public,anon,authenticated;
grant execute on function public.carelink_timer_worker(uuid,text) to service_role;
grant execute on function public.carelink_timer(text) to authenticated;
select cron.schedule('carelink-clean-timer-jobs','28 2 * * *',$cmd$delete from carelink_private.timer_jobs where queued<now()-interval '7 days'$cmd$);
