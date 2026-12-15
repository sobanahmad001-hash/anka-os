// Run with node supabase/tests/team-saved-work-history.mjs on an empty disposable
// database only. The thread resolver here models the project grants checked
// separately by tests/team-release.mjs. The RPC body comes from the real migration.
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'

const read = name => readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8')
export function historySQL(base) {
  const original=base.match(/create function public\.team_work_collaboration\([^]*?end;\$\$;/)?.[0]
  if (!original) throw Error('Missing collaboration RPC')
  return `
begin;
create schema auth;
create schema private;
create function auth.uid() returns uuid language sql as $$select md5(current_setting('test.actor'))::uuid$$;
create function auth.role() returns text language sql as $$select 'anka_design_only'::text$$;
create table public.projects(id uuid,organization_id uuid,name text);
create table private.team_discussion(id uuid);
create table private.team_questions(id uuid);
create table private.project_work_briefs(project_id uuid, source_kind text,source_id uuid,version_id uuid);
create table private.work_content_versions(project_id uuid,document_id uuid,id uuid,version int,body text,author uuid,created_at timestamptz default now());
create table private.team_activity(project_id uuid,kind text,source_id uuid,action text,version_number int);
create table private.team_review_events(project_id uuid,source_kind text,source_id uuid,copy_version uuid);
create table private.design_assignment_sources(project_id uuid,source_kind text,source_id uuid,task_id uuid);
create table private.design_card_versions(project_id uuid,card_kind text,card_id uuid,version_id uuid,author_id uuid);
create table public.deliverable_versions(project_id uuid,id uuid,version_number int,review_status text,change_summary text,file_id uuid,preview_metadata jsonb,created_at timestamptz default now());
create table private.project_team_design_inputs(design_version uuid,copy_version uuid);
create table private.design_page_frame_pairs(version_id uuid,desktop_url text,mobile_url text);
create table public.files(project_id uuid,id uuid,storage_bucket text,file_name text,storage_path text,archived_at timestamptz);
create function private.team_threads(uuid) returns table(kind text,id uuid,task uuid,can_write_copy boolean,manager boolean)
language sql as $$select 'page',md5('source')::uuid,md5('task')::uuid,
current_setting('test.actor') in ('manager','writer'),current_setting('test.actor')='manager'
where $1=md5('project')::uuid and current_setting('test.actor')<>'revoked'$$;
create function private.design_card_assignment(uuid,text,uuid) returns setof bool language sql
as $$select true where current_setting('test.actor')='designer' and $1=md5('project')::uuid and $2='project_task' and $3=md5('task')::uuid$$;
create function private.team_file_read(text) returns boolean language sql as $$select $1='permitted'$$;
create function private.design_card_file_allowed(text,boolean) returns boolean language sql as $$select false$$;
${original}
revoke all on function public.team_work_collaboration(uuid,text,uuid,text,jsonb) from public;
${read('20261216175001_team_saved_work_history.sql')}
do $$
declare
  p uuid:=md5('project')::uuid; s uuid:=md5('source')::uuid; t uuid:=md5('task')::uuid;
  writer uuid:=md5('writer')::uuid; designer uuid:=md5('designer')::uuid;
  h jsonb;
begin
  if exists(select from pg_proc p1 cross join lateral aclexplode(p1.proacl) a
    where p1.oid='public.team_work_collaboration(uuid,text,uuid,text,jsonb)'::regprocedure and a.grantee=0)
    then raise exception 'ACL changed'; end if;
  insert into public.projects values(p,md5('org')::uuid,'Fixture');
  insert into private.project_work_briefs values(p,'page',s,md5('copy3')::uuid);
  insert into private.work_content_versions select p,s,md5('copy'||i)::uuid,i,'copy'||i,writer from generate_series(1,3) i;
  insert into private.work_content_versions values(md5('other')::uuid,s,gen_random_uuid(),2,'other project',writer);
  insert into private.team_activity values(p,'page',s,'copy_submitted',2);
  insert into private.design_assignment_sources values(p,'page',s,t);
  insert into private.design_card_versions select p,'project_task',t,md5('design'||i)::uuid,designer from generate_series(1,3) i;
  insert into public.deliverable_versions select p,md5('design'||i)::uuid,i,case when i=3 then 'in_production' else 'ready_for_internal_review' end,'design'||i,md5('file'||i)::uuid,'{}'::jsonb from generate_series(1,3) i;
  insert into public.files values(p,md5('file1')::uuid,'work-card-files','blocked.jpg','blocked',null),
    (p,md5('file2')::uuid,'work-card-files','ok.jpg','permitted',null);
  perform set_config('test.actor','manager',true);
  h:=public.team_work_collaboration(p,'page',s,'history');
  if h#>>'{copies,0,copy}' is distinct from 'copy3' or h#>>'{copies,1,copy}' is distinct from 'copy2' or jsonb_array_length(h->'copies')<>2
    or h#>>'{designs,0,note}' is distinct from 'design2' or h#>>'{designs,0,file_path}' is distinct from 'permitted'
    or h#>>'{designs,1,file_path}' is not null or jsonb_array_length(h->'designs')<>2 then raise exception 'Manager %',h;end if;
  perform set_config('test.actor','writer',true);
  h:=public.team_work_collaboration(p,'page',s,'history');
  if jsonb_array_length(h->'copies')<>3 or h->'designs'<>'[]'::jsonb then raise exception 'Writer %',h;end if;
  perform set_config('test.actor','designer',true);
  h:=public.team_work_collaboration(p,'design_assignment',t,'history');
  if jsonb_array_length(h->'designs')<>3 or h->'copies'<>'[]'::jsonb then raise exception 'Designer %',h;end if;
  perform set_config('test.actor','marketer',true);
  if public.team_work_collaboration(p,'page',s,'history')<>'{"copies":[],"designs":[]}'::jsonb then raise exception 'Marketer';end if;
  perform set_config('test.actor','revoked',true);
  begin perform public.team_work_collaboration(p,'page',s,'history');raise exception 'Revoked access';
  exception when insufficient_privilege then null;end;
end;$$;
rollback;`
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const input=historySQL(read('20261216172000_team_collaboration.sql'))
  const out=spawnSync(process.env.PSQL || 'psql',['-X','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8'})
  if(out.error) throw out.error
  if(out.status!==0) throw Error(out.stderr)
  console.log('Team history passed')
}
