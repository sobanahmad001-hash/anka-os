const {PGlite}=require('@electric-sql/pglite')
const fs=require('fs'),r=p=>fs.readFileSync(p,'utf8')
const sql=r('supabase/migrations/20261222110000_company_workspace.sql')
const dir='./'
const fixtures=r(dir+'tests/anka-people-fixture.sql').split('\\ir')[0].replace(/^\\.*$/mg,'')+
r(dir+'supabase/migrations/20261220215723_anka_people_links.sql')
;(async()=>{const db=new PGlite()
 try{
 await db.exec(fixtures)
 await db.exec(r(dir+'tests/anka-people.sql').replace(/^\\.*$/mg,''))
 console.log('existing People integration checks passed')
 await db.exec(`
 alter table private.active_team_managers add column organization_id uuid;
 alter table sales_records add primary key(id);
 alter table sales_records add column stage_id uuid,add column name text;
 create table sales_handoffs(deal_id uuid primary key,project_id uuid);
 create table sales_stages(id uuid,outcome text);
 create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
 create or replace function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('test.claims',true),''),'{}')::jsonb$$;
 create or replace function auth.role() returns text language sql stable as $$select coalesce(auth.jwt()->>'role','authenticated')$$;
 create function public.sales_admin(uuid) returns boolean language sql stable as $$select exists(select from public.organization_memberships where organization_id=$1 and user_id=auth.uid() and role='system_owner')$$;
 create function public.sales_handoff(uuid,uuid,uuid,text,text,text) returns sales_handoffs language sql as $$insert into public.sales_handoffs values($1,$3) returning *$$;
 create function public.hybrid_oauth_token_hook_before_design(jsonb) returns jsonb language sql as $$select $1$$;
 `)
 await db.exec(sql)
 await db.exec(r('tests/company-workspace.sql'))
 console.log('company session switching, role guard, stale links, route acceptance, retry and revocation PASS')
 await db.exec("rollback")
 const res=await db.query("select to_regclass('private.company_routes') as r")
 if(res.rows[0].r!==null)throw Error('rollback failed')
 console.log('rollback passed')
 }catch(e){console.error(e.message,e.detail,e.where,e.position, e.query?.slice(Math.max(0,Number(e.position||0)-110),Number(e.position||0)+160));process.exitCode=1}
 finally{await db.close()}
})()
