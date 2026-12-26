alter table public.carelink_gateway_status
  add column hr_missed_cycles smallint not null default 0 check (hr_missed_cycles between 0 and 3),
  add column hr_cycle_bound_at timestamptz;

create function carelink_internal.count_hr_misses()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  binding record;
  last_seen timestamptz;
begin
  select participant_id,bound_at into binding from public.carelink_device_bindings
    where device_id=new.device_id;
  new.hr_cycle_bound_at := binding.bound_at;
  new.hr_missed_cycles := 0;
  if binding.bound_at is null or new.csv_modified_at is null
     or new.csv_modified_at <= new.heartbeat_at - interval '3 minutes'
     or new.csv_modified_at > new.heartbeat_at + interval '2 minutes'
     or new.csv_modified_at < binding.bound_at then
    return new;
  end if;
  select greatest(measured_at,received_at) into last_seen from public.band_measurements
    where device_id=new.device_id and user_id=binding.participant_id and metric='heart_rate'
      and measured_at>=binding.bound_at and measured_at<=new.heartbeat_at+interval '2 minutes'
    order by measured_at desc,id desc limit 1;
  if tg_op='UPDATE' and old.device_id=new.device_id and old.hr_cycle_bound_at=binding.bound_at
    and old.heartbeat_at>new.heartbeat_at-interval '3 minutes' and old.csv_modified_at is not null then
    if last_seen > old.heartbeat_at then return new; end if;
    new.hr_missed_cycles := old.hr_missed_cycles;
    if new.csv_modified_at <= old.csv_modified_at then return new; end if;
  end if;
  if coalesce(last_seen,binding.bound_at) <= new.heartbeat_at-interval '1 minute' then
    new.hr_missed_cycles := least(3, new.hr_missed_cycles+1);
  end if;
  return new;
end $$;
revoke all on function carelink_internal.count_hr_misses() from public,anon,authenticated;
create trigger track_hr_after_stamp before insert or update on public.carelink_gateway_status
  for each row execute function carelink_internal.count_hr_misses();

do $migration$
declare
  original text := pg_get_functiondef('carelink_share_private.snapshot(text)'::regprocedure);
  revised text;
begin
  revised := replace(original,'''inserted_count'',g.inserted_count','''inserted_count'',g.inserted_count,''hr_missed_cycles'',g.hr_missed_cycles,''hr_cycle_bound_at'',g.hr_cycle_bound_at');
  if revised=original then raise exception 'Unexpected snapshot definition'; end if;
  execute revised;
end;
$migration$;
CREATE OR REPLACE FUNCTION carelink_private.evaluate_alerts_test()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r record; k record; s record; total integer:=0; current_time_utc timestamptz:=now(); msg text; fresh boolean;
begin
 if not pg_try_advisory_xact_lock(624803829) then return 0; end if;
 for r in
  select a.*,b.device_id,b.bound_at,p.display_label,
   g.heartbeat_at,
   (g.hr_missed_cycles>=3 and g.heartbeat_at>current_time_utc-interval '3 minutes'
    and g.csv_modified_at>current_time_utc-interval '3 minutes'
    and g.csv_modified_at<=current_time_utc+interval '2 minutes'
    and g.hr_cycle_bound_at=b.bound_at
    and coalesce(h.hr_seen_at,b.bound_at)<=g.heartbeat_at-interval '3 minutes'
    and not (coalesce(w.wear_candidate='wearing' and w.observed_at>=greatest(b.bound_at,current_time_utc-interval '5 minutes'),false))) as hr_missing,
   t.battery_percent,t.battery_read_at,w.wear_candidate,w.observed_at as wear_at,(wv.device_id is not null) as wear_verified,
   h.value as hr,h.measured_at as hr_at,h.validation as hr_validation,
   o.value as spo2,o.measured_at as spo2_at,o.validation as spo2_validation
  from public.carelink_alert_settings a
  join public.carelink_participants p on p.id=a.participant_id
  join public.carelink_device_bindings b on b.participant_id=a.participant_id
  left join public.carelink_gateway_status g on g.device_id=b.device_id
  left join public.carelink_device_telemetry t on t.device_id=b.device_id
 left join public.carelink_wear_observations w on w.device_id=b.device_id and w.observed_at>=b.bound_at
 left join carelink_private.wear_verified_devices wv on wv.device_id=b.device_id
  left join lateral (select value,measured_at,validation,greatest(measured_at,received_at) as hr_seen_at from public.band_measurements m where m.device_id=b.device_id and m.user_id=b.participant_id and m.metric='heart_rate' and m.measured_at>=b.bound_at and m.measured_at<=current_time_utc order by measured_at desc,id desc limit 1) h on true
  left join lateral (select value,measured_at,validation from public.band_measurements m where m.device_id=b.device_id and m.user_id=b.participant_id and m.metric='spo2' and m.measured_at>=b.bound_at and m.measured_at<=current_time_utc order by measured_at desc,id desc limit 1) o on true
 loop
 fresh:=coalesce(r.heartbeat_at between current_time_utc-interval '5 minutes' and current_time_utc,true=false);
 msg:=format('이용자: %s | 기기: %s | 심박수: %s bpm (%s KST, %s) | SpO2: %s %% (%s KST, %s) | 배터리: %s %% (%s KST) | 수집기 통신: %s KST | 반복: %s분 | 연구용 후보 데이터, 실제 응급 경보 아님',
 r.display_label,r.device_id,coalesce(r.hr::text,'미수신'),coalesce(to_char(r.hr_at at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI:SS'),'미확인'),coalesce(r.hr_validation,'미확인'),
 coalesce(r.spo2::text,'미수신'),coalesce(to_char(r.spo2_at at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI:SS'),'미확인'),coalesce(r.spo2_validation,'미확인'),
 coalesce(r.battery_percent::text,'미수신'),coalesce(to_char(r.battery_read_at at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI:SS'),'미확인'),
 coalesce(to_char(r.heartbeat_at at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI:SS'),'미확인'),r.repeat_minutes);
 for k in select * from (values
 ('heart_rate',case when r.hr>r.hr_high then '[검증] 높은 심박수 후보' else '[검증] 낮은 심박수 후보' end,
  fresh and r.hr_at>=current_time_utc-interval '5 minutes' and (r.hr<r.hr_low or r.hr>r.hr_high)),
 ('spo2','[검증] 낮은 산소포화도 후보',fresh and r.spo2_at>=current_time_utc-interval '30 minutes' and r.spo2<r.spo2_low),
 ('battery','[검증] 배터리 부족',fresh and r.battery_read_at between greatest(r.bound_at,current_time_utc-interval '10 minutes') and current_time_utc and r.battery_percent<=r.battery_low),
 ('wear_suspected',case when r.hr_missing then '[연구용] 미착용 추정 · 심박수 3회 연속 미수신' else '[연구용] 기기 미착용 신호' end,fresh and r.wear_alert_requested and (r.hr_missing or (r.wear_verified and r.wear_candidate='not_wearing' and r.wear_at between current_time_utc-interval '5 minutes' and current_time_utc))),
 ('collection','[검증] 수집 통신 지연',r.heartbeat_at is not null and r.heartbeat_at>=r.bound_at and not fresh)
 ) as conditions(metric,title,detected)
 loop
  insert into carelink_private.alert_test_state(participant_id,device_id,metric,bound_at) values(r.participant_id,r.device_id,k.metric,r.bound_at) on conflict do nothing;
  select * into s from carelink_private.alert_test_state st where st.participant_id=r.participant_id and st.device_id=r.device_id and st.metric=k.metric for update;
  if s.bound_at<>r.bound_at then
    update carelink_private.alert_test_state set bound_at=r.bound_at,active=false,last_logged_at=null where participant_id=r.participant_id and device_id=r.device_id and metric=k.metric;
    s.active:=false;s.last_logged_at:=null;
  end if;
  if coalesce(k.detected,false) then
    if not s.active or s.last_logged_at is null
       or (k.metric='heart_rate' and s.hr_above is distinct from (r.hr>r.hr_high)) or s.last_logged_at<=current_time_utc-make_interval(mins=>r.repeat_minutes) then
      insert into public.carelink_alerts(participant_id,metric,title,message,status)
      values(r.participant_id,k.metric,k.title,msg||case when k.metric='heart_rate' then format(' | 설정 범위: %s–%s bpm',r.hr_low,r.hr_high) else '' end||case when k.metric='wear_suspected' and r.hr_missing then ' | 심박수 3회 연속 미수신 · 밴드 착용 및 연결 확인' when k.metric='wear_suspected' then ' | 검증된 기기 착용 신호 (연구용)' else '' end,'검증 기록 · 이메일 미연동');
      update carelink_private.alert_test_state set active=true,hr_above=case when k.metric='heart_rate' then r.hr>r.hr_high end,last_logged_at=current_time_utc where participant_id=r.participant_id and device_id=r.device_id and metric=k.metric;
      total:=total+1;
    end if;
  else
    update carelink_private.alert_test_state set active=false where participant_id=r.participant_id and device_id=r.device_id and metric=k.metric;
  end if;
 end loop;
 end loop;
 return total;
end; $function$
;
notify pgrst,'reload schema';
