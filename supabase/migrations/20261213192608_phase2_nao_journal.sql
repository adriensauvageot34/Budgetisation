begin;

-- Personal notes are isolated from the financial tables and never enter a projection.
create table private.phase2_nao_journal (
  household_id uuid not null references public.households(household_id) on delete cascade,
  event_id uuid not null,
  position bigint generated always as identity,
  payload jsonb not null,
  primary key (household_id, event_id),
  unique (household_id, position)
);
alter table private.phase2_nao_journal enable row level security;
revoke all on private.phase2_nao_journal from public, anon, authenticated;

create function private.sync_nao_journal_v1(p_household_id uuid, p_cursor bigint, p_events jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  k text;
  id_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  is_period boolean;
  is_log boolean;
  is_seal boolean;
  result jsonb;
  latest bigint;
begin
  if auth.uid() is null or not coalesce(private.user_has_household_access(p_household_id),false) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_cursor is null or p_cursor < 0 or jsonb_typeof(p_events) is distinct from 'array'
    or jsonb_array_length(p_events)>32 or octet_length(p_events::text)>196608 then
    raise exception 'invalid_batch' using errcode='22023';
  end if;

  -- Assign positions only after taking the household lock, so a cursor cannot skip a late commit.
  perform pg_advisory_xact_lock(hashtextextended('nao:' || p_household_id::text,0));
  for item in select value from jsonb_array_elements(p_events) loop
    k := item->>'field';
    is_period := k ~ '^nao_(week_20[0-9]{2}-[0-9]{2}-[0-9]{2}|month_20[0-9]{2}-[0-9]{2})(_review)?$';
    is_log := k ~ '^nao_log_20[0-9]{2}-[0-9]{2}-[0-9]{2}_(keep|less|later|pass)$';
    is_seal := left(k,5)='seal_' and substr(k,6) ~ id_pattern;
    if not coalesce((
      jsonb_typeof(item)='object'
      and item ?& array['id','device','time','field','text','who','state','count','parents']
      and item - array['id','device','time','field','text','who','state','count','parents'] = '{}'::jsonb
      and (item->>'id') ~ id_pattern and (item->>'device') ~ id_pattern
      and (is_period or is_log or is_seal or k ~ '^card_20[0-9]{2}-[0-9]{2}-[0-9]{2}$')
      and jsonb_typeof(item->'text')='string'
      and ((item->>'text')='')=(is_log or is_seal)
      and char_length(regexp_replace(item->>'text',U&'[\+010000-\+10FFFF]','xx','g')) <=
        case when right(k,7)='_review' then 350 when is_period then 85 else 160 end
      and (item->'time')::text ~ '^[0-9]{1,16}$'
      and (item->'who')::text ~ '^[012]$' and (item->'state')::text ~ '^[012]$'
      and case when is_log then (item->'count')::text ~ '^([1-9][0-9]{0,4}|100000)$' else item->'count'='0'::jsonb end
      and jsonb_typeof(item->'parents')='array'
      and jsonb_array_length(item->'parents') <= case when is_period then 64 else 0 end
      and not exists(select 1 from jsonb_array_elements_text(item->'parents') r(id)
        where r.id is null or r.id !~ id_pattern or r.id=item->>'id')
    ),false) then raise exception 'invalid_event' using errcode='22023'; end if;
    insert into private.phase2_nao_journal(household_id,event_id,payload)
      values(p_household_id,(item->>'id')::uuid,item)
      on conflict (household_id,event_id) do nothing;
    if not found and not exists(select 1 from private.phase2_nao_journal
      where household_id=p_household_id and event_id=(item->>'id')::uuid and payload=item) then
      raise exception 'event_conflict' using errcode='22023';
    end if;
  end loop;

  select coalesce(jsonb_agg(payload order by position),'[]'::jsonb),coalesce(max(position),p_cursor)
    into result,latest from (
      select position,payload from private.phase2_nao_journal
      where household_id=p_household_id and position>p_cursor order by position limit 64
    ) page;
  return jsonb_build_object('events',result,'cursor',latest,'more',jsonb_array_length(result)=64);
end $$;
revoke all on function private.sync_nao_journal_v1(uuid,bigint,jsonb) from public,anon;
grant execute on function private.sync_nao_journal_v1(uuid,bigint,jsonb) to authenticated;

create function public.sync_nao_journal_v1(p_household_id uuid, p_cursor bigint, p_events jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.sync_nao_journal_v1(p_household_id,p_cursor,p_events);
$$;
revoke all on function public.sync_nao_journal_v1(uuid,bigint,jsonb) from public,anon;
grant execute on function public.sync_nao_journal_v1(uuid,bigint,jsonb) to authenticated;
commit;
