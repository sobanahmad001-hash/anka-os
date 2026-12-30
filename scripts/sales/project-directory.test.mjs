// Disposable PostgreSQL fixture. Run with @electric-sql/pglite available locally.
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
const [company,business,second,owner,manager,agent,stranger,viewer]=Array.from({length:8},(_,i)=>'10000000-0000-4000-8000-00000000000'+i)
export async function fixture(){
 const db=new PGlite()
 await db.exec(`
 create role authenticated; create role anka_sales_only; create role service_role; create role anon;
 create schema auth; create schema sales_private;
 create table public.organizations(id uuid primary key);
 create table public.sales_pipelines(id uuid primary key,organization_id uuid,name text);
 insert into public.organizations values('${company}');
 insert into public.sales_pipelines values ('${business}','${company}','Orbair'),('${second}','${company}','Sphere');
 create function auth.uid() returns uuid language sql as $$ select current_setting('test.actor')::uuid $$;
 create function auth.jwt() returns jsonb language sql as $$ select '{"role":"anka_sales_only"}'::jsonb $$;
 create function sales_private.business_admin(uuid) returns boolean language sql as $$select auth.uid()='${owner}'$$;
 create function sales_private.business_role(uuid,uuid) returns text language sql as $$
 select case $2 when '${manager}' then 'manager' when '${viewer}' then 'manager' when '${owner}' then 'admin' else 'rep' end $$;
 create function sales_private.business_rights(uuid,uuid,uuid) returns text[] language sql as $$
 select case when $3 in ('${manager}','${viewer}') and $2='${business}' then array['manage'] else '{}' end $$;
 create function public.sales_supply(uuid) returns jsonb language sql as $$
 select '{"campaigns":[{"id":"${business}","pipeline":"${business}"},{"id":"${second}","pipeline":"${second}"}]}'::jsonb $$;
 create function public.sales_business_team(uuid) returns jsonb language sql as $$
 select jsonb_build_object('pipelines',coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'members',
 '[{"id":"${agent}","role":"rep","label":"Agent","eligible":true,"rights":[]},{"id":"${manager}","role":"manager","eligible":true,"label":"Manager","rights":["manage"]}]'::jsonb)),'[]'))
 from public.sales_pipelines p where p.organization_id=$1 and (sales_private.business_admin($1)
 or 'manage'=any(sales_private.business_rights($1,p.id,auth.uid()))) $$;
 `)
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261230214500_sales_project_directory.sql',import.meta.url),'utf8'))
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261230223000_sales_project_viewers.sql',import.meta.url),'utf8'))
 await db.exec('set role anka_sales_only')
 return {db,as:actor=>db.query("select set_config('test.actor',$1,false)",[actor]),
  directory:async()=> (await db.query('select public.sales_project_directory($1) as data',[company])).rows[0].data,
  save:async(entry,b=business)=>(await db.query('select public.sales_project_save($1,$2,$3) as id',[company,b,JSON.stringify(entry)])).rows[0].id}
}

test('scoped project directory and transactional changes',async t=>{
 const {db,as,directory,save}=await fixture()
 t.after(()=>db.close())
 const client={kind:'client',name:'Sample'}
 await as(owner)
 const other=await save(client,second)
 await as(manager)
 await assert.rejects(db.query('select * from sales_private.project_directory'),{code:'42501'})
 await assert.rejects(save(client,second),{code:'42501'})
 const id=await save(client)
 await assert.rejects(save(client),{code:'23505'})
 const project={kind:'project',client:id,name:'Dispatch',agents:[agent],manager,status:'ready',guide:{service:'Dispatch'},campaigns:['East','West'],strategies:[business]}
 await assert.rejects(save({...project,client:other}),{code:'42501'})
 await assert.rejects(save({...project,agents:[stranger]}),{code:'42501'})
 await assert.rejects(save({...project,manager:stranger}),{code:'42501'})
 await assert.rejects(save({...project,strategies:[second]}),{code:'42501'})
 const pid=await save(project)
 assert.deepEqual((await directory()).projects[0].strategies,[business])
 await assert.rejects(save({...project,name:'Clash',campaigns:['east']}),{code:'23505'})
 assert.equal((await directory()).projects.length,1)
 await as(stranger)
 assert.deepEqual((await directory()).projects,[])
 await as(agent)
 const view=await directory()
 assert.equal(view.projects[0].clientName,'Sample')
 assert.ok(!view.projects[0].agents&&!view.projects[0].strategies)
 assert.deepEqual(view.clients,[])
 await assert.rejects(save(project),{code:'42501'})
 await as(manager)
 const edit={...project,id:pid,revision:1,status:'paused'}
 await save(edit)
 await assert.rejects(save(edit),{code:'40001'})
 await as(agent)
 assert.deepEqual((await directory()).projects,[])
 await as(owner)
 await save({...edit,status:'ready',revision:2,agents:[]})
 await save({...project,client:null,name:'Our own',campaigns:[],strategies:[],status:'draft'})
 assert.equal((await directory()).projects.length,2)
 await as(agent)
 assert.deepEqual((await directory()).projects,[])
 await db.exec('reset role')
 assert.equal((await db.query('select count(*)::int as n from sales_private.project_changes')).rows[0].n,4)
})

test('sharing is explicit, read only and scoped to active managers and ready projects',async t=>{
 const {db,as,directory,save}=await fixture()
 t.after(()=>db.close())
 await as(manager)
 const project={kind:'project',name:'Dispatch',agents:[agent],manager,status:'ready',
  guide:{service:'HVAC'},campaigns:['West'],strategies:[business]}
 const id=await save(project)
 await save({...project,name:'Private',campaigns:[],strategies:[]})
 await as(viewer)
 assert.equal((await directory()).businesses.length,1)
 assert.deepEqual((await directory()).projects,[])
 const share=`insert into sales_private.project_viewers(company,business,project,manager,viewer)
  values('${company}','${business}','${id}','${manager}','${viewer}')`
 await assert.rejects(db.query(share),{code:'42501'})
 await db.exec('reset role')
 await assert.rejects(db.query(share.replace(business,second)),{code:'23503'})
 await db.query(share)
 await db.exec('set role anka_sales_only')
 const {projects}=await directory()
 assert.equal(projects.length,1)
 assert.equal(projects[0].id,id)
 assert.equal(projects[0].readOnly,true)
 assert.equal(projects[0].agentCount,1)
 assert.deepEqual(projects[0].agents,[])
 assert.deepEqual(projects[0].campaigns,['West'])
 assert.equal(projects[0].guide.service,'HVAC')
 assert.ok(!projects[0].strategies&&!projects[0].manager)
 await assert.rejects(save({...project,id,revision:1}),{code:'42501'})
 await assert.rejects(save({...project,id,manager:viewer,revision:1}),{code:'42501'})
 await as(manager)
 assert.equal((await directory()).projects.length,2)
 await save({...project,id,revision:1,status:'paused'})
 await as(viewer)
 assert.deepEqual((await directory()).projects,[])
 await as(manager)
 await save({...project,id,revision:2})
 await as(viewer)
 assert.equal((await directory()).projects.length,1)
 await db.exec(`reset role; create or replace function sales_private.business_rights(uuid,uuid,uuid)
  returns text[] language sql as $$select case when $3='${manager}' then array['manage'] else '{}' end $$;
  set role anka_sales_only`)
 assert.deepEqual((await directory()).projects,[])
})
