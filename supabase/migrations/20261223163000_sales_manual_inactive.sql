-- Manual only. One reversible interval per action, separate from outreach and suppression.
create table sales_private.contact_inactivity (
 event uuid primary key default gen_random_uuid(),
 org uuid not null, contact uuid not null references public.sales_records(id) on delete cascade,
 owner_at_move uuid, moved_by uuid not null, moved_at timestamptz not null default clock_timestamp(),
 reason text not null check(reason in ('No response','Unable to establish contact','Not interested','Not a suitable prospect','Invalid contact information','Other')),
 note text check(length(note)<=300), restored_at timestamptz, restored_by uuid, restored_owner uuid
);
create unique index sales_one_inactive on sales_private.contact_inactivity(contact) where restored_at is null;
create index sales_inactive_by_org on sales_private.contact_inactivity(org,moved_at desc) where restored_at is null;
alter table sales_private.contact_inactivity enable row level security;
revoke all on sales_private.contact_inactivity from public,anon,authenticated,anka_sales_only;

create or replace function public.sales_inactive_contacts(org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lvl text=sales_private.customer_role(org); mgr boolean=lvl in ('manager','admin');
begin
 return jsonb_build_object('agents',case when mgr then (select jsonb_agg(a order by label) from sales_private.contact_agents($1) a) end,
 'rows',coalesce((select jsonb_agg(jsonb_build_object(
 'id',r.id,'name',r.name,'owner_id',r.owner_id,'updated_at',r.updated_at,'company',r.details->>'company_name',
 'inactive',jsonb_build_object('event',i.event,'reason',i.reason,'note',i.note,'at',i.moved_at,
 'by',case when i.moved_by=auth.uid() then 'You' when mgr then coalesce(nullif(p.full_name,''),u.email,'Former team member') else 'Team' end,
 'owner',case when r.owner_id is null then 'Unassigned' when r.owner_id=auth.uid() then 'You' else coalesce(nullif(o.full_name,''),ou.email,'Former team member') end)
 ) order by i.moved_at desc,i.event)
 from sales_private.contact_inactivity i join public.sales_records r on r.id=i.contact and r.organization_id=i.org
 left join public.profiles p on p.id=i.moved_by left join auth.users u on u.id=i.moved_by
 left join public.profiles o on o.id=r.owner_id left join auth.users ou on ou.id=r.owner_id
 where i.org=$1 and i.restored_at is null and not r.archived and r.kind='contact' and (mgr or r.owner_id=auth.uid())),'[]'::jsonb));
end $$;

create or replace function public.sales_change_inactivity(org uuid, items jsonb, operation text,
 reason text default null, note text default null, agent uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 lvl text=sales_private.customer_role(org); mgr boolean=lvl in ('manager','admin'); actor uuid=auth.uid();
 rec public.sales_records; entry jsonb; previous uuid; blocked uuid[]='{}'; changed int=0;
begin
 if coalesce(operation,'') not in ('move','restore') or jsonb_typeof(items) is distinct from 'array'
    or coalesce(jsonb_array_length(items),0) not between 1 and 100
    or (select count(distinct (v->>'id')::uuid) from jsonb_array_elements(items) v)<>jsonb_array_length(items)
 then raise exception 'Select 1 to 100 different contacts'; end if;
 note=nullif(btrim(note),'');
 if length(note)>300 or (operation='move' and (coalesce(reason,'') not in ('No response','Unable to establish contact','Not interested','Not a suitable prospect','Invalid contact information','Other')
    or (reason='Other' and note is null))) then raise exception 'Check the reason and note'; end if;
 if agent is not null and (not mgr or operation<>'restore' or not exists(select from sales_private.contact_agents(org) a where a.id=agent))
 then raise insufficient_privilege; end if;

 -- Lock in ID order. Validate the whole selection before changing a single row.
 for entry in select v from jsonb_array_elements(items) v order by (v->>'id')::uuid loop
  select * into rec from public.sales_records r where r.id=(entry->>'id')::uuid and r.organization_id=$1
   and r.kind='contact' and not r.archived and (mgr or r.owner_id=actor) for update;
  if not found or rec.owner_id is distinct from (entry->>'owner')::uuid or rec.updated_at is distinct from (entry->>'updated')::timestamptz
  then raise exception 'Contacts or access changed. Refresh and select again.'; end if;
  select i.event into previous from sales_private.contact_inactivity i where i.contact=rec.id and i.restored_at is null;
  if previous is distinct from (entry->>'event')::uuid or (operation='move')<>(previous is null)
  then raise exception 'Status changed. Refresh and select again.'; end if;
  if operation='move' and (
    exists(select from public.sales_tasks t left join public.sales_activities a on a.id=t.activity_id
     where (t.record_id=rec.id or exists(select from public.sales_task_links l where l.task_id=t.id and l.record_id=rec.id))
      and t.completed_at is null and (t.work_type in ('promise','appointment') or
       (t.work_type='task' and sales_private.sales_category(sales_private.business_outcome(a.details)) in ('promise','appointment'))))
    or exists(select from sales_private.customer_relationships x where x.contact=rec.id and x.due is not null)
    or exists(select from sales_private.sales_meetings m where m.contact=rec.id and m.state in ('pending','accepted','confirmed'))
  ) then blocked=array_append(blocked,rec.id); end if;
 end loop;
 if cardinality(blocked)>0 then return jsonb_build_object('changed',0,'blocked',blocked); end if;
 for entry in select v from jsonb_array_elements(items) v order by (v->>'id')::uuid loop
  select * into strict rec from public.sales_records where id=(entry->>'id')::uuid;
  if operation='move' then
   insert into sales_private.contact_inactivity(org,contact,owner_at_move,moved_by,reason,note)
   values(org,rec.id,rec.owner_id,actor,reason,note);
  else
   update sales_private.contact_inactivity i set restored_at=clock_timestamp(),restored_by=actor,restored_owner=coalesce(agent,rec.owner_id)
    where i.contact=rec.id and i.event=(entry->>'event')::uuid and i.restored_at is null;
   if not found then raise exception 'Status changed. Refresh and select again.'; end if;
   if agent is not null and agent is distinct from rec.owner_id then
    if rec.owner_id is null then
     if public.sales_assign_unassigned(org,array[rec.id],agent)<>1 then raise exception 'Assignment changed'; end if;
    else
     perform public.sales_work_action(rec.id,gen_random_uuid(),jsonb_build_object('op','transfer','previous',rec.owner_id,'owner',agent,'note','Manager restored and reassigned contact'));
    end if;
   end if;
  end if;
  changed=changed+1;
 end loop;
 return jsonb_build_object('changed',changed,'blocked','[]'::jsonb);
end $$;

revoke all on function public.sales_inactive_contacts(uuid), public.sales_change_inactivity(uuid,jsonb,text,text,text,uuid) from public,anon;
grant execute on function public.sales_inactive_contacts(uuid), public.sales_change_inactivity(uuid,jsonb,text,text,text,uuid) to authenticated,anka_sales_only;

-- Keep historical reports intact. Flag board rows and exclude inactive records before directory counts and pagination.
do $patch$
declare board text=pg_get_functiondef('public.sales_work_board(uuid,uuid)'::regprocedure);
 directory text=pg_get_functiondef('public.sales_contact_directory(uuid,text,text,text,integer)'::regprocedure);
begin
 if position('select r.id,r.name,r.owner_id,r.details,r.updated_at,' in board)=0
  or position('select r.id,r.name,r.details,r.owner_id,r.created_by,' in directory)=0
  or position('and not r.archived and (access' in directory)=0 then raise exception 'Sales read functions changed'; end if;
 execute replace(board,'select r.id,r.name,r.owner_id,r.details,r.updated_at,',
 'select r.id,r.name,r.owner_id,r.details,r.updated_at,exists(select from sales_private.contact_inactivity i where i.contact=r.id and i.restored_at is null) inactive,');
 execute replace(replace(directory,'select r.id,r.name,r.details,r.owner_id,r.created_by,',
 'select r.id,r.name,r.details,r.owner_id,r.created_by,r.updated_at,'),'and not r.archived and (access',
 'and not r.archived and not exists(select from sales_private.contact_inactivity i where i.contact=r.id and i.restored_at is null) and (access');
end $patch$;
-- Pause reminders and queued research while preserving tasks for manual restore.
do $patch$
declare tick text=pg_get_functiondef('sales_private.sales_tick()'::regprocedure);
 prep text=pg_get_functiondef('sales_private.prepare_contacts()'::regprocedure);
begin
 if position('not r.archived and t.completed_at is null' in tick)=0 or
    position('and not r.archived and r.owner_id is not null' in prep)=0 or
    position('where p.state=''queued'' order by p.tries' in prep)=0 then raise exception 'Sales scheduler changed'; end if;
 execute replace(tick,'not r.archived and t.completed_at is null',
  'not r.archived and not exists(select from sales_private.contact_inactivity i where i.contact=r.id and i.restored_at is null) and t.completed_at is null');
 execute replace(replace(prep,'and not r.archived and r.owner_id is not null',
  'and not r.archived and not exists(select from sales_private.contact_inactivity i where i.contact=r.id and i.restored_at is null) and r.owner_id is not null'),
  'where p.state=''queued'' order by p.tries',
  'where p.state=''queued'' and not exists(select from sales_private.contact_inactivity i where i.contact=p.contact and i.restored_at is null) order by p.tries');
end $patch$;
notify pgrst,'reload schema';
