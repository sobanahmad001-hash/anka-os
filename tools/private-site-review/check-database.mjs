/* global process */
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const uid=crypto.randomUUID(), project='90d76f02-69a6-47e2-b77e-7bac5adf6f2c',page=crypto.randomUUID(),version=crypto.randomUUID(),approval=crypto.randomUUID(),lease=crypto.randomUUID()
const ctx={approved:true,hold:false,client:false,copy:'v5',design:'d5',seo_matches:true,seo_fields:{canonical:'https://homesentra.com/'},destination:'https://homesentra.com',paired:{post:44,draft:'target'}}
const grant={post_id:44,site_id:'site',target_id:'target',base_url:'https://homesentra.com',draft_only:true}
const source={evidence:{build:{executable:true,source:{content:{version_id:'v5',design_version_id:'d5'}}}}}
try{
await db.exec(`create schema private;create schema auth;create role anon;create role authenticated;
create table public.projects(id uuid primary key,owner_id uuid,organization_id uuid,archived_at timestamptz);
insert into public.projects values('${project}','${uid}',gen_random_uuid(),null);
create table private.website_figma_history(id uuid,project_id uuid,page_id text,evidence jsonb,created_at timestamptz);
insert into private.website_figma_history values('${version}','${project}','${page}','{"action":"website_figma_build"}',now());
create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$;
create function auth.role() returns text language sql as $$select 'authenticated'$$;
create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
create function private.delivery_manager(uuid,uuid,uuid) returns boolean language sql as $$ select true $$;
create function private.sphere_blocker(uuid,text,uuid) returns jsonb language sql as $$ select null::jsonb $$;
create function private.sphere_page_context(uuid,uuid) returns jsonb language sql as $$ select '${JSON.stringify(ctx)}'::jsonb $$;
create function private.website_figma_source(uuid,uuid,uuid,uuid) returns jsonb language sql as $$ select '${JSON.stringify(source)}'::jsonb $$;
create function public.website_figma_draft_target(uuid,uuid,uuid,uuid) returns jsonb language sql as $$ select '${JSON.stringify(grant)}'::jsonb $$;
create function public.website_figma_execution_source(uuid,uuid,uuid,uuid,uuid) returns jsonb language sql as $$ select '${JSON.stringify({grant,source})}'::jsonb $$;`)
await db.exec(readFileSync('supabase/migrations/20261224151000_sphere_private_builds.sql','utf8'))
const rpc=async(a,input={},id=lease)=> (await db.query('select public.sphere_private_build($1,$2,$3,$4,$5,$6,$7) as result',[project,a,page,version,approval,id,input])).rows[0].result
const inspect=await rpc('inspect')
const {stage,revision_id,report,attempts,brief,...inputs}=inspect
const args={inputs,brief:{motion:'static',rights:'r',intent:'i',links:'l',backup:'b',reference:'s',confirmed:true}}
await assert.rejects(rpc('claim',{...args,inputs:{}}),/changed/)
const first=await rpc('claim',args)
await assert.rejects(rpc('claim',args),/running/)
await assert.rejects(rpc('reserve',{expected_version:'a'.repeat(64)},crypto.randomUUID()))
await rpc('reserve',{expected_version:'a'.repeat(64)})
await rpc('pause')
const second=await rpc('claim',args)
assert.equal(first.request_id,second.request_id)
assert.equal(second.expected_version,'a'.repeat(64))
await rpc('saved',{revision_id:15,receipt_id:second.request_id,saved_version:'b'.repeat(64),blocks_sha256:'c'.repeat(64)})
await assert.rejects(rpc('checked',{report:[]}))
const rows=[360,390,768,1024,1440,1920].map(width=>({width,issues:1,warnings:0,detail:'overflow'}))
assert.equal((await rpc('checked',{report:rows})).stage,'issues')
await rpc('claim',args)
assert.equal((await rpc('checked',{report:rows})).stage,'engineering')
await assert.rejects(rpc('claim',args))
assert.equal((await rpc('list'))[0].attempts,3)
await db.exec('update public.projects set owner_id=gen_random_uuid()')
await assert.rejects(rpc('inspect'))
console.log('SQL pilot state, lease, spoofed snapshot, reservation, retry, QA, cap and access tests OK')
}catch(e){console.error(e.message,e.where,e.detail);process.exitCode=1}finally{await db.close()}
