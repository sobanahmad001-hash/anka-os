// Run with PGDATABASE pointing at an empty disposable database.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFileSync} from 'node:fs'
const run=promisify(execFile)
const read=name=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8').replaceAll('\r\n','\n')
const sql=text=>run(process.env.PSQL||'psql',['-XAtq','-v','ON_ERROR_STOP=1','-c',text],{timeout:20000,maxBuffer:100000})
const original=read('20261210141722_website_figma_build.sql')
const routine=name=>{
 const start=original.indexOf('create function public.'+name+'(')
 assert.ok(start>=0)
 return original.slice(start,original.indexOf('end;$$;',start)+7)
}
const setup=`
create schema private;create schema auth;create schema extensions;create extension pgcrypto with schema extensions;
create table public.projects(id uuid,organization_id uuid,owner_id uuid,archived_at timestamptz);
create table public.organization_memberships(organization_id uuid,user_id uuid,member_kind text,status text,role text);
create table private.hybrid_wordpress_draft_targets(id uuid,organization_id uuid,project_id uuid,card_kind text,card_id uuid,user_id uuid,revoked_at timestamptz,verified_at timestamptz,verified_by uuid,base_url text,site_id text);
create table private.project_shared_chat_messages(id uuid primary key,organization_id uuid,project_id uuid,author_id uuid,channel text,role text,body text,evidence jsonb,created_at timestamptz default now());
create function auth.uid() returns uuid language sql as $$select md5(coalesce(nullif(current_setting('test.actor',true),''),'owner'))::uuid$$;
create function auth.jwt() returns jsonb language sql as $$select coalesce(nullif(current_setting('test.jwt',true),'')::jsonb,'{}')$$;
create function auth.role() returns text language sql as $$select 'authenticated'::text$$;
create function private.website_design_active_draft_grant(t private.hybrid_wordpress_draft_targets) returns boolean language sql as $$select true$$;
create function private.work_asset_card(uuid,uuid,text,uuid,boolean) returns void language sql as $$select null::void$$;
create function private.website_write_authorized(o uuid,p uuid) returns uuid language plpgsql as $$
begin perform from public.projects where id=p and organization_id=o for update;if not found then raise insufficient_privilege;end if;return auth.uid();end$$;
create function private.website_figma_source(o uuid,p uuid,c uuid,v uuid) returns jsonb language plpgsql as $$
begin perform from public.projects where id=p and organization_id=o for share;
 if auth.jwt()->>'client_id' is not null or v<>md5('version')::uuid then raise insufficient_privilege;end if;
 perform pg_sleep(.35);
 return jsonb_build_object('id',v,'evidence',jsonb_build_object('work_item_id',md5('card')::uuid,'checksum','abc','build','{"executable":true}'::jsonb));end$$;
insert into public.projects values(md5('project')::uuid,md5('org')::uuid,md5('owner')::uuid,null);
insert into public.organization_memberships values(md5('org')::uuid,md5('owner')::uuid,'team','active','system_owner');
insert into private.hybrid_wordpress_draft_targets values(md5('target')::uuid,md5('org')::uuid,md5('project')::uuid,'engagement_work_item',md5('card')::uuid,auth.uid(),null,now(),auth.uid(),'https://example.test','site');
create function public.project_role_work(p uuid,a text,k text,c uuid) returns void language plpgsql as $$
begin perform from public.projects where id=p for share;perform pg_sleep(.35);end$$;
`
const args=['org','project','page','version'].map(s=>"md5('"+s+"')::uuid").join(',')
const approval="md5('approval')::uuid"
const core= ['website_figma_draft_target','approve_website_figma_build','website_figma_execution_source'].map(routine).join('\n')
await sql(setup+core+'alter function public.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid) set schema private;')
await sql(`select public.approve_website_figma_build(${args},${approval},'abc',md5('target')::uuid,public.website_figma_draft_target(${args})->>'checksum');`)
const execute=`select private.website_figma_execution_source(${args},${approval})->'grant';`
await sql(`create function public.sphere_delivery_evidence(p_project uuid,p_kind text,p_card uuid,p_action text,p_input jsonb) returns jsonb language plpgsql as $$
declare org uuid;actor uuid:=auth.uid();
begin
 perform public.project_role_work(p_project,'read',p_kind,p_card);
 if p_action='qa' and p_input->>'method'='signed_wordpress_draft' then return private.website_figma_execution_source(${args},${approval})->'grant';end if;
 return '{}'::jsonb;end;$$;`)
const work=`select public.sphere_delivery_evidence(md5('project')::uuid,'page',md5('page')::uuid,'qa','{"method":"signed_wordpress_draft"}');`
const simultaneous=(left,right)=>Promise.allSettled([sql(left),sql(right)])
const before=await simultaneous(execute,work)
assert.equal(before.filter(r=>r.status==='rejected'&&r.reason.stderr.includes('deadlock detected')).length,1)
const expected=before.find(r=>r.status==='fulfilled').value.stdout.trim()
await sql(read('20261218091400_figma_draft_project_lock_order.sql'))
for(const [left,right] of [[execute,execute],[work,execute],[work,work]]){
 for(const result of await simultaneous(left,right)){
  assert.equal(result.status,'fulfilled',result.reason?.stderr)
  assert.equal(result.value.stdout.trim(),expected)
 }
}
await assert.rejects(sql("set test.actor='other';"+work),e=>e.stderr.includes('insufficient_privilege')||e.stderr.includes('insufficient privilege'))
await assert.rejects(sql(`set test.jwt='{"client_id":"oauth"}';`+execute),e=>e.stderr.includes('insufficient_privilege')||e.stderr.includes('insufficient privilege'))
console.log('Reproduced the original deadlock. All six parallel calls reopened the identical grant; other owner and OAuth denied.')
