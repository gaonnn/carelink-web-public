create table carelink_private.pc_sound_tests (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  ticket uuid not null default gen_random_uuid(),
  sent_at timestamptz not null default now(),
  played boolean not null default false
);
alter table carelink_private.pc_sound_tests enable row level security;
revoke all on carelink_private.pc_sound_tests from public,anon,authenticated;
create function public.carelink_pc_test(p_action text,p_ticket uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); t uuid; done boolean;
begin
 if uid is null then raise exception 'login required'; end if;
 if p_action='send' then
   insert into carelink_private.pc_sound_tests as s(owner_id) values(uid)
   on conflict(owner_id) do update set ticket=gen_random_uuid(),sent_at=now(),played=false
   where s.sent_at < now()-interval '15 seconds' returning ticket into t;
 elsif p_action='ack' then
   update carelink_private.pc_sound_tests set played=true where owner_id=uid and ticket=p_ticket;
 elsif p_action='poll' then
   select ticket,played into t,done from carelink_private.pc_sound_tests
   where owner_id=uid and sent_at>now()-interval '14 seconds';
 else raise exception 'invalid action';
 end if;
 return jsonb_build_object('ticket',t,'played',done);
end $$;
revoke all on function public.carelink_pc_test(text,uuid) from public,anon;
grant execute on function public.carelink_pc_test(text,uuid) to authenticated;
