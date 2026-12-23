// Run from the repository root with @electric-sql/pglite available. Synthetic data only.
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db = new PGlite()
const file = path=>readFileSync('supabase/migrations/'+path+'.sql','utf8')
const schema=file('20261218090100_sphere_project_operations')
const between=(start,end)=>schema.slice(schema.indexOf(start),schema.indexOf(end,schema.indexOf(start)))
const [org,project,actor,card,version,rep,contact]=Array.from({length:7},()=>crypto.randomUUID())
const first=async(sql,params=[]) => (await db.query('select '+sql+' as result',params)).rows[0].result
const exec=async sql=>{try{await db.exec(sql)}catch(e){console.error(e.message,sql.slice(Math.max(0,e.position-70),Number(e.position)+90));throw e}}
await exec(`
 create role authenticated;create role anon;create role service_role;create role anka_design_only;create role anka_sales_only;
 create schema auth;create schema private;create schema sales_private;
 create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb);
 create table public.organizations(id uuid primary key,status text);
 create table public.projects(id uuid primary key,organization_id uuid,name text,status text,archived_at timestamptz);
 create table public.organization_memberships(organization_id uuid,user_id uuid,status text,role text,member_kind text,updated_at timestamptz);
 create table public.sales_records(id uuid,organization_id uuid,owner_id uuid,kind text,details jsonb,archived boolean default false);
 create table sales_private.prospects(org_id uuid,state text,person jsonb,match_keys text[]);
 create table sales_private.agent_mailboxes(address text);
 create function auth.uid() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
 create function auth.role() returns text language sql as $$select 'authenticated'::text$$;
 create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.sales_role(uuid) returns text language sql as $$select current_setting('test.sales')$$;
 create function sales_private.callhippo_role(uuid,uuid) returns text language sql as $$select current_setting('test.sales')$$;
 create function sales_private.prospect_blocked(jsonb) returns boolean language sql as $$select false$$;
 create function sales_private.prospect_keys(jsonb) returns text[] language sql as $$select '{}'::text[]$$;
 create table private.sphere_eligible_managers(project_id uuid,user_id uuid);
 create table private.sphere_non_email_destinations(project_id uuid,provider text,target_id uuid,label text);
 create table private.marketing_activity_details(project_id uuid,organization_id uuid,record_kind text,record_id uuid,channel text,engagement_id uuid default '${project}');
 create table public.engagements(id uuid,organization_id uuid,project_id uuid,status text);
 create table public.engagement_services(organization_id uuid,engagement_id uuid,service_id uuid,status text);
 create table public.service_catalog(id uuid,organization_id uuid,is_active boolean,department_id text);
 insert into public.engagements values('${project}','${org}','${project}','active');
 insert into public.service_catalog values('${card}','${org}',true,'marketing');
 insert into public.engagement_services values('${org}','${project}','${card}','planned');
 create table private.work_content_versions(id uuid,project_id uuid,body text);
 create function private.sphere_permitted(uuid,text,uuid,uuid,timestamptz default null) returns boolean language sql as $$select false$$;
 create function private.sphere_email_version(uuid,text,uuid) returns uuid language sql as $$select id from private.work_content_versions where project_id=$1$$;
 set test.actor='${actor}';set test.sales='admin';
 insert into auth.users(id) values('${actor}'),('${rep}');
 insert into public.organizations values('${org}','active');
 insert into public.projects values('${project}','${org}','Demo','active',null);
 insert into public.organization_memberships values('${org}','${actor}','active','system_owner','team',now()-interval '1 day');
 insert into private.marketing_activity_details values('${project}','${org}','project_task','${card}','email');
 insert into private.work_content_versions values('${version}','${project}','Approved words');
 insert into public.sales_records values('${contact}','${org}','${rep}','contact','{"email":"a@example.test"}',false);
`)
await exec(file('20261212173147_sales_reach_campaigns'))
await exec(between('create table private.sphere_email_links','create function private.sphere_email_version')+
 between('create function private.sphere_email_current','create function public.sphere_email')+
 between('CREATE OR REPLACE FUNCTION public.sales_reach_worker','alter function private.sphere_execution_state'))
await exec(file('20261223010000_sphere_campaign_replies'))
const email=(action='read',input={})=>first("public.sphere_email($1,'project_task',$2,$3,$4)",[project,card,action,input])
const intake=(op,data)=>first("public.sphere_campaign_intake($1,'news@example.test',$2,$3)",[project,op,{validity:3,...data}])
const inbox=(action='list',item=null)=>first("public.sales_campaign_inbox($1,$2,$3)",[org,action,item])
const worker=(op,data={},time=null)=>first('public.sales_reach_worker($1,$2,coalesce($3::timestamptz,now()),$4)',[org,op,time,{protocol:'team-v1',...data}])
await exec(file('20261223030000_sphere_newsletter_preview'))
assert.equal(await first("has_function_privilege('authenticated','private.sphere_email(uuid,text,uuid,text,jsonb)','execute')"),false)
const layout={brand:'Demo',headline:'One update',color:'#184633',button:'Explore',url:'https://example.test/work',preheader:'Inside'}
const saveLayout=(format,revision,overrides={})=>email('layout',{format,layout_revision:revision,version,design:layout,...overrides})
assert.equal((await email()).project_name,'Demo')
await exec('begin;delete from private.work_content_versions')
const emptyLayout=await saveLayout('html',0,{version:null})
assert.equal(emptyLayout.layout.version,null)
assert.equal(emptyLayout.copy,null)
assert.equal(emptyLayout.campaign,null)
assert.equal(await first('(select count(*)::int from private.campaign_subscribers)'),0)
await exec('rollback')
await assert.rejects(saveLayout('html',0,{design:{...layout,body:'Unreviewed text'}}),/branding/)
await assert.rejects(saveLayout('html',0,{design:{...layout,button:''}}),/button/)
await assert.rejects(saveLayout('html',0,{design:{...layout,url:'https://user@host.test'}}),/button/)
await assert.rejects(saveLayout('html',0,{design:{...layout,url:'javascript:alert(1)'}}),/button/)
await assert.rejects(saveLayout('html',0,{version:crypto.randomUUID()}),/copy/)
await assert.rejects(saveLayout('html',0,{design:{...layout,color:'url(test)'}}),/branding/)
await assert.rejects(first("public.sphere_email($1,'project_task',$2,'layout',$3)",[project,crypto.randomUUID(),{}]),/insufficient|permission/)
const preview=await saveLayout('html',0)
assert.equal(preview.layout.format,'html')
assert.equal(preview.layout.revision,1)
assert.deepEqual(preview.layout.design,layout)
assert.equal(preview.campaign,null)
assert.equal((await email()).layout.version,version)
await assert.rejects(saveLayout('plain',0),/layout/)
await assert.rejects(email('save',{}),/preview/)
await assert.rejects(email('schedule',{}),/preview/)
await assert.rejects(email('approve',{}),/preview/)
await exec(`set test.actor='${rep}'`)
await assert.rejects(saveLayout('plain',1),/insufficient|permission/)
await exec(`set test.actor='${actor}'`)
await exec(file('20261224011000_sphere_newsletter_release'))
const plain=await saveLayout('plain',1)
assert.equal(plain.layout.format,'plain')
assert.equal(plain.layout.revision,2)
assert.deepEqual(plain.layout.design,layout)
assert.equal(await first('(select count(*)::int from private.sphere_newsletter_revisions)'),2)
assert.equal((await email()).allowed,false)
assert.equal(await first("has_function_privilege('authenticated','public.sphere_campaign_intake(uuid,text,text,jsonb)','execute')"),false)
await assert.rejects(first("public.sales_email_campaign($1,'save')",[org]),/Sphere Project Work/)
await intake('open',{baseline:0})
await assert.rejects(intake('open',{validity:4,baseline:1}),/validity/)
await intake('finish',{uid:0})
const subscriber={address:'a@example.test',segment:'January',evidence:'Sample form',consent_at:'2025-01-01'}
await email('consent',subscriber)
const draft={subject:'January',brand:'Demo',version,count:1,segment:'January'}
await assert.rejects(email('save',{...draft,version:crypto.randomUUID()}),/approved/)
const {campaign}=await email('save',draft)
assert.equal(campaign.body,'Approved words')
assert.equal(JSON.stringify(await email()).includes('a@example.test'),false)
await assert.rejects(email('save',draft),/revision/)
const exact={version,campaign:campaign.id,revision:1}
await assert.rejects(email('approve',exact),/Activate Marketing/)
await exec("update public.engagement_services set status='active'")
await assert.rejects(db.exec("insert into sales_private.agent_mailboxes values('news@example.test')"),/personal mailbox/)
const due=new Date(Date.now()+8*86400000)
while([0,6].includes(due.getUTCDay()))due.setUTCDate(due.getUTCDate()+1)
due.setUTCHours(15,0,0,0)
const schedule={...exact,local_time:due.toISOString().slice(0,16),zone:'UTC'}
// Exercise HTML on a disposable branch of the same approved work card.
await exec('begin')
const html={...exact,format:'html',layout_revision:3}
await saveLayout('html',2)
await exec('savepoint oldlayout')
await assert.rejects(email('approve',html),/Layout changed/)
await exec('rollback to oldlayout')
const branded=await email('save',{...draft,...html})
assert.equal(branded.link.layout_revision,3)
html.revision=branded.campaign.revision
await email('approve',html)
await worker('claim')
await exec('savepoint nohtml')
await assert.rejects(email('schedule',{...schedule,...html}),/HTML delivery/)
await exec('rollback to nohtml')
const capability={newsletter:'v1'}
await worker('claim',capability)
await email('schedule',{...schedule,...html})
await exec('savepoint legacy')
assert.equal((await worker('claim',{},due)).state,'blocked')
await exec('rollback to legacy')
const rich=await worker('claim',capability,due)
assert.deepEqual(rich.newsletter,layout)
const guarded={id:rich.id,attempt:rich.attempt,addresses:rich.addresses,brand:rich.brand,provider_id:'fixture',...capability}
await exec('savepoint wronglayout')
assert.equal((await worker('dispatch',{...guarded,layout_revision:2},due)).state,'blocked')
await exec('rollback to wronglayout')
assert.equal((await worker('dispatch',{...guarded,layout_revision:3},due)).state,'sending')
await exec('rollback')
await email('approve',exact)
await assert.rejects(saveLayout('html',2),/locked/)
await assert.rejects(email('schedule',schedule),/inbox/)
await worker('claim')
assert.equal((await email('schedule',schedule)).campaign.state,'scheduled')
assert.equal((await email('calendar'))[0].state,'scheduled')
// Simulate an approval change and an opt-out arriving after scheduling.
await exec("begin;update private.work_content_versions set body='Changed after review'")
assert.equal((await worker('claim',{},due)).state,'blocked')
await exec('rollback;begin')
await email('unsubscribe',subscriber)
assert.equal((await worker('claim',{},due)).state,'blocked')
await exec('rollback;begin')
await intake('message',{peer:subscriber.address,subject:'Earlier response',uid:1,body:'Stop'})
assert.equal((await worker('claim',{},due)).state,'blocked')
await exec('rollback;begin')
await email('cancel',exact)
assert.deepEqual(await worker('claim',{},due),{})
await exec('rollback')
const job=await worker('claim',{},due)
assert.equal(job.id,campaign.id)
const dispatch={id:job.id,brand:job.brand,attempt:job.attempt,addresses:job.addresses,provider_id:'fixture'}
await exec("begin;update private.campaign_mailboxes set seen_at=now()-interval '10 minutes'")
assert.equal((await worker('dispatch',dispatch,due)).state,'blocked')
await exec('rollback')
assert.equal((await worker('dispatch',dispatch,due)).state,'sending')
await worker('settle',{...dispatch,state:'accepted'},due)
const message={peer:subscriber.address,subject:'Re: January',uid:1,body:'Can we talk?'}
await intake('message',message)
assert.equal((await intake('message',message)).duplicate,true)
await intake('message',{...message,peer:'other@example.test',uid:2})
assert.equal((await email()).replies,1)
assert.equal((await email()).segments[0].size,0)
assert.equal((await inbox()).length,2)
await exec(`set test.actor='${rep}';set test.sales='rep'`)
await assert.rejects(email(),/insufficient_privilege|insufficient privilege|denied/)
const visible=await inbox()
assert.equal(visible.length,1)
assert.equal(visible[0].contact,contact)
assert.equal(visible[0].body,null)
assert.equal((await inbox('list',visible[0].id))[0].body,message.body)
await assert.rejects(inbox('unsubscribe',visible[0].id))
await exec(`insert into public.sales_records select gen_random_uuid(),organization_id,owner_id,kind,details,false from public.sales_records`)
assert.deepEqual(await inbox(),[])
await exec(`set test.actor='${actor}';set test.sales='admin'`)
await exec("begin;insert into sales_private.reach_dispatches select gen_random_uuid(), campaign_id, org_id, revision, addresses, instant, 'second', state from sales_private.reach_dispatches")
await intake('message',{...message,uid:3,subject:'Different subject'})
assert.equal((await inbox())[0].campaign,null)
await exec('rollback')
await inbox('unsubscribe',visible[0].id)
await assert.rejects(email('consent',subscriber),/suppressed/)
assert.equal((await inbox('history')).length,1)
await db.close()
console.log('Sphere → simulated dispatch → Sales handoff passed')
