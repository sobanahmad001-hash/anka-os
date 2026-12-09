begin;
set local lock_timeout='5s';
create or replace function public.read_project_shared_chat(p_org uuid,p_project uuid,p_channel text,
 p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare messages jsonb; more boolean; cursor_value jsonb;
begin
 perform private.project_shared_chat_access(p_org,p_project,p_channel);
 if (p_before is null)<>(p_before_id is null) then raise exception 'Complete cursor required' using errcode='22023'; end if;
 with page as (
  select m.*,
   (m.author_id=auth.uid() and m.role='user' and m.channel in ('branding','website')
    and exists(select 1 from private.project_shared_ai_executions e
      where e.request_id=m.id and not exists(
        select 1 from private.project_shared_chat_messages reply where reply.id=e.reply_id
      ))) as reply_recovery_available
  from private.project_shared_chat_messages m
  where m.organization_id=p_org and m.project_id=p_project and m.channel=p_channel
   and (p_before is null or (m.created_at,m.id)<(p_before,p_before_id))
  order by m.created_at desc,m.id desc limit 51
 ), selected as (select * from page order by created_at desc,id desc limit 50)
 select coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at,s.id) from selected s),'[]'::jsonb),
  (select count(*)>50 from page),
  (select jsonb_build_object('created_at',s.created_at,'id',s.id) from selected s order by s.created_at,s.id limit 1)
 into messages,more,cursor_value;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'channel',p_channel,
  'messages',messages,'has_older',more,'cursor',cursor_value);
end; $$;
commit;
