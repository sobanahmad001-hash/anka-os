// Run against an empty disposable database: node tests/assigned-design-card.mjs
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const migrations = '../supabase/migrations/'
const queue = read(migrations+'20261215140500_project_design_queue.sql')
const prior = read('./project-design-queue.sql').split('set local role anka_design_only;')[0]
  .replace(/^\\ir .*project_design_queue.sql\s*$/m, () => queue)
const governance = read(migrations+'20260904130000_p7_governed_deliverable_release.sql')
const operations = ['private.p7_replay','private.p7_record','private.p7_team','private.p7_set_assignment',
  'public.list_deliverable_reviewer_candidates','public.create_governed_deliverable_version','public.submit_governed_deliverable_version']
const functions = operations.map(name => {
  const start=governance.indexOf('create function '+name+'(')
  const end=governance.indexOf('$$;',governance.indexOf('as $$',start)+5)
  if(start<0 || end<0) throw Error('Missing review function '+name)
  return governance.slice(start,end+3)
}).join('\n')
const setup = `
create schema storage;
create schema extensions;
create extension pgcrypto with schema extensions;
alter table public.projects add client_id uuid, add owner_id uuid;
create table public.profiles(id uuid,full_name text,email text);
create table public.workstreams(id uuid primary key default gen_random_uuid(),organization_id uuid,project_id uuid,department_id text,name text,status text default 'planned',created_at timestamptz default now(),unique(project_id,department_id,name));
create table public.deliverables(id uuid primary key default gen_random_uuid(),organization_id uuid,project_id uuid,workstream_id uuid,title text,created_by uuid,owner_id uuid,current_version_id uuid,status text);
create table public.files(id uuid primary key default gen_random_uuid(),organization_id uuid,project_id uuid,storage_bucket text,storage_path text,file_name text,mime_type text,size_bytes bigint,checksum text,visibility text,uploaded_by uuid,archived_at timestamptz,unique(storage_bucket,storage_path));
create table public.deliverable_versions(id uuid primary key default gen_random_uuid(),organization_id uuid,project_id uuid,deliverable_id uuid,version_number int,title text,change_summary text,file_id uuid,preview_metadata jsonb,review_status text,created_by uuid,client_approval_required boolean,state_version bigint default 1);
create table public.deliverable_review_assignments(id uuid default gen_random_uuid(),organization_id uuid,project_id uuid,deliverable_id uuid,deliverable_version_id uuid,workstream_id uuid,client_id uuid,reviewer_id uuid,assigned_by uuid,nominated_by uuid,status text default 'current',reason text,ended_at timestamptz);
create table public.deliverable_lifecycle_events(organization_id uuid,project_id uuid,deliverable_id uuid,deliverable_version_id uuid,workstream_id uuid,client_id uuid,event_type text,actor_id uuid,actor_kind text,metadata jsonb);
create table public.deliverable_action_requests(organization_id uuid,actor_id uuid,action text,request_id uuid,payload_checksum text,result jsonb);
create table private.work_asset_pins(project_id uuid,card_kind text,card_id uuid,asset_kind text,asset_id uuid,created_by uuid);
create table storage.objects(bucket_id text,name text,metadata jsonb,owner_id text);
alter table storage.objects enable row level security;
create policy existing_owner_read on storage.objects for select to public using(owner_id=auth.uid()::text);
create policy existing_owner_insert on storage.objects for insert to public with check(owner_id=auth.uid()::text);
create function private.p7_eligible_reviewer(p_org uuid,p_project uuid,p_department text,p_creator uuid,p_owner uuid,p_reviewer uuid) returns boolean language sql as $$select p_reviewer=md5('reviewer')::uuid and p_reviewer<>p_creator$$;
update auth.users set raw_app_meta_data='{"workspace_scope":"design"}' where id=md5('designer')::uuid;
insert into public.organization_memberships values(md5('org')::uuid,md5('reviewer')::uuid,'team','department_manager','design','active');
insert into public.profiles values(md5('reviewer')::uuid,'Fixture reviewer',null);
update public.tasks set assigned_to=md5('designer')::uuid where department_id='design';
update public.work_items set id=md5(title)::uuid;
insert into public.work_items values(md5('mine')::uuid,md5('org')::uuid,md5('Joined')::uuid,'My design','not_started',null,md5('designer')::uuid,'brief','design',null);
`
const checks = `
grant usage on schema auth to anka_design_only;
select set_config('fixture.role','anka_design_only',true);
set local role anka_design_only;
do $test$
declare p uuid:=md5('Joined')::uuid;c uuid:=md5('mine')::uuid;u uuid:=md5('designer')::uuid;v uuid;r jsonb;s uuid:=gen_random_uuid();t uuid;path text:=concat_ws('/',p,u,'design','work_item',c,repeat('a',64));
begin
 perform set_config('request.path','/rpc/design_card_workspace',true);perform public.hybrid_oauth_api_guard();
 if public.design_card_workspace(p,'work_item',c)->'version' <> 'null'::jsonb then raise exception 'Expected empty draft';end if;
 foreach t in array array[md5('colleague')::uuid,md5('unassigned')::uuid] loop
   begin perform public.design_card_workspace(p,'work_item',t,'save',gen_random_uuid(),null,'note');raise exception 'Unexpected write';exception when insufficient_privilege then null;end;
 end loop;
 begin perform public.design_card_workspace(md5('Future')::uuid,'work_item',c);raise exception 'Unexpected project';exception when insufficient_privilege then null;end;
 begin insert into storage.objects values('unrelated',path,'{}',u::text);raise exception 'Unrelated bucket';exception when insufficient_privilege then null;end;
 begin insert into storage.objects values('work-card-files',replace(path,c::text,md5('colleague')::uuid::text),'{}',u::text);raise exception 'Unassigned upload';exception when insufficient_privilege then null;end;
 insert into storage.objects values('work-card-files',path,'{"size":"140","mimetype":"image/png"}',u::text);
 r:=public.design_card_workspace(p,'work_item',c,'save',s,null,'First draft','https://www.figma.com/design/abc/Test',repeat('a',64),'layout.png');
 v:=(r->>'saved')::uuid;
 if v is null or public.design_card_workspace(p,'work_item',c,'save',s,null,'First draft','https://www.figma.com/design/abc/Test',repeat('a',64),'layout.png')<>r then raise exception 'Save replay failed';end if;
 r:=public.design_card_workspace(p,'work_item',c);
 if r#>>'{version,filename}' is distinct from 'layout.png' or r#>>'{version,figma}' is distinct from 'https://www.figma.com/design/abc/Test' or r#>>'{reviewers,0,name}' is distinct from 'Fixture reviewer' then raise exception 'Draft failed to reopen: %',r;end if;
 begin perform public.design_card_workspace(p,'work_item',c,'save',gen_random_uuid(),null,'Stale');raise exception 'Stale accepted';exception when serialization_failure then null;end;
 begin perform public.design_card_workspace(p,'work_item',c,'submit',gen_random_uuid(),v,p_reviewer=>u);raise exception 'Self review';exception when insufficient_privilege then null;end;
 perform public.design_card_workspace(p,'work_item',c,'submit',gen_random_uuid(),v,p_reviewer=>md5('reviewer')::uuid);
 perform public.design_card_workspace(p,'work_item',c,'submit',gen_random_uuid(),v,p_reviewer=>md5('reviewer')::uuid);
 if public.design_card_workspace(p,'work_item',c)#>>'{version,status}' is distinct from 'ready_for_internal_review' then raise exception 'Submit failed';end if;
end;$test$;
reset role;
do $$begin
 if (select count(*) from public.deliverable_review_assignments where status='current')<>1 or
    (select count(*) from private.work_asset_pins where asset_kind='version' and card_kind='engagement_work_item')<>1 then raise exception 'Review routing or pin failed';end if;
end;$$;
update public.work_items set assignee_id=md5('colleague')::uuid where id=md5('mine')::uuid;
set local role anka_design_only;
do $$begin
 if exists(select from storage.objects) then raise exception 'Reassigned file remained visible';end if;
 begin perform public.design_card_workspace(md5('Joined')::uuid,'work_item',md5('mine')::uuid);raise exception 'Reassigned card still open';exception when insufficient_privilege then null;end;
end;$$;
reset role;
do $$declare t uuid;v jsonb;
begin
 select id into t from public.tasks where department_id='design' limit 1;
 v:=public.design_card_workspace(md5('Joined')::uuid,'project_task',t,'save',gen_random_uuid(),null,'Task draft','https://figma.com/proto/def');
 if v->>'saved' is null then raise exception 'Task save failed';end if;
end;$$;
rollback;
`
const [sourceSetup,sourceChecks]=read('./design-source-assignment.sql').split('-- ASSIGNMENT CHECKS')
const sql = [prior,setup,functions,read(migrations+'20261215150000_assigned_design_card_work.sql'),sourceSetup,
  read(migrations+'20261216121047_source_design_assignments.sql'),checks.replace('rollback;',()=>sourceChecks+'\nrollback;')].join('\n')
const [teamSetup,teamChecks]=read('./project-role-work.sql').split('-- TEAM ROLE CHECKS')
const teamMigration=read(migrations+'20261216164937_project_team_work.sql')
export const assignedCardSql=sql.replace('rollback;',()=>[teamSetup,teamMigration,teamChecks,'rollback;'].join('\n'))
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const run=spawnSync(process.env.PSQL || 'psql',['-X','-v','ON_ERROR_STOP=1'],{input:assignedCardSql,encoding:'utf8'})
  if(run.error)throw run.error
  if(run.status!==0){console.error(run.stderr);process.exit(1)}
  console.log('Assigned design save, file isolation, Figma, review, retry, reassignment and both card types passed.')
}
