begin;

create function public.project_marketing_publishing_connection(p_org uuid, p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  member_role text := private.n1c_require_scope(p_org, p_project, auth.uid());
  account jsonb;
begin
  select jsonb_build_object('page_id', page_id, 'name', page_name) into account
    from private.marketing_facebook_publish_accounts
    where organization_id=p_org and project_id=p_project;
  return jsonb_build_object('project_id',p_project,'account',account,
    'can_connect',member_role in ('system_owner','operations_admin','executive'));
end;
$$;
revoke all on function public.project_marketing_publishing_connection(uuid,uuid) from public,anon;
grant execute on function public.project_marketing_publishing_connection(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
