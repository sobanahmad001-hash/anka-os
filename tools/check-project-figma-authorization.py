"""Disposable loopback PostgreSQL checks. Vault is a plaintext fixture, never production."""
from pathlib import Path
import json, re, socket, subprocess, uuid
repo=Path(__file__).resolve().parents[1]
qa=repo.parent/'figma-native';qa.mkdir(exist_ok=True)
pg=Path('C:/Users/USER/Documents/Codex/2026-09-21/anka-legacy-alignment/verification/postgres17/bundle/pgsql/bin')
data=qa/'data';port=30141;flags=getattr(subprocess,'CREATE_NO_WINDOW',0)
def cmd(name,args):
 r=subprocess.run([str(pg/name),*map(str,args)],capture_output=True,timeout=60,creationflags=flags)
 if r.returncode:raise RuntimeError((r.stdout+r.stderr).decode(errors='replace'))
 return r
if not data.exists():
 with socket.socket() as s:s.bind(('127.0.0.1',port))
 cmd('initdb.exe',['-D',data,'-U','postgres','-A','trust','--encoding=UTF8','--locale=C'])
with socket.socket() as s:s.bind(('127.0.0.1',port))
with (qa/'start.log').open('ab') as log:
 r=subprocess.run([str(pg/'pg_ctl.exe'),'-D',str(data),'-l',str(qa/'server.log'),'-o',f'-h 127.0.0.1 -p {port}','-w','start'],stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT,timeout=60,creationflags=flags)
 assert r.returncode==0
db='figma_auth_'+uuid.uuid4().hex[:8];out=qa/db;out.mkdir();checks=[]
base=['-X','-qAt','-w','-h','127.0.0.1','-p',str(port),'-U','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose']
def run(name,sql,database=None,denied=None):
 (out/(name+'.sql')).write_text(sql,encoding='utf8')
 r=subprocess.run([str(pg/'psql.exe'),*base,'-d',database or db],input=sql.encode(),capture_output=True,timeout=30,creationflags=flags)
 (out/(name+'.log')).write_bytes(r.stdout+r.stderr)
 if denied:assert r.returncode and denied in r.stderr.decode(),(name,r.stdout,r.stderr)
 else:assert r.returncode==0,(name,r.stdout,r.stderr)
 return r.stdout.decode().strip().splitlines()[-1] if r.stdout.strip() else ''
def check(name,sql,expected=None,denied=None):
 value=run(name,sql,denied=denied)
 if expected is not None:assert value==str(expected),(name,value,expected)
 checks.append({'name':name,'passed':True})
def fn(path,name):
 text=(repo/path).read_text(encoding='utf8')
 return re.search(r'create(?:\s+or\s+replace)?\s+function\s+'+re.escape(name)+r'\s*\([\s\S]*?\bas\s+(\$\w*\$)[\s\S]*?\1\s*;',text,re.I).group()
o='00000000-0000-4000-8000-000000000001';a='00000000-0000-4000-8000-000000000002';b='00000000-0000-4000-8000-000000000003';actor='00000000-0000-4000-8000-000000000004';other='00000000-0000-4000-8000-000000000005'
q=lambda v:"'"+str(v).replace("'","''")+"'"
auth=lambda who=actor:"set role authenticated;select set_config('request.jwt.claims','"+json.dumps({'sub':who,'role':'authenticated'})+"',false);"
service="set role service_role;select set_config('request.jwt.claims','{}',false);"
scope=f'{q(o)},{q(a)}'
token="jsonb_build_object('access_token','fixture-access','refresh_token','fixture-refresh','expires_at',now()+interval '1 hour')"
finish=lambda p,rev,user='123',file='FixtureA':f"select public.finish_project_figma_authorization({q(o)},{q(p)},{q(actor)},{rev},{q(file)},'Fixture design',{q(user)},{token});"
try:
 assert Path(run('ownership',"select current_setting('data_directory');",'postgres')).resolve()==data.resolve()
 run('create-db','create database '+db,'postgres')
 run('bootstrap',"""
 do $$begin
 if not exists(select from pg_roles where rolname='anon') then create role anon;end if;
 if not exists(select from pg_roles where rolname='authenticated') then create role authenticated;end if;
 if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls;end if;
 end$$;
 create schema private;create schema auth;create schema vault;
 create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
 create table public.organizations(id uuid primary key,status text);
 create table public.projects(id uuid primary key,organization_id uuid,owner_id uuid,archived_at timestamptz);
 create table public.organization_memberships(organization_id uuid,user_id uuid,member_kind text,status text,role text);
 create table public.engagements(id uuid,organization_id uuid,project_id uuid,status text);
 create table public.integration_connections(id uuid primary key,organization_id uuid,provider text,display_name text,public_config jsonb,status text check(status in ('disconnected','configured','verified','error','disabled')),last_checked_at timestamptz,last_check_status text,created_by uuid,archived_at timestamptz,secret_name text);
 create table public.integration_connection_engagements(connection_id uuid,engagement_id uuid);
 create table private.work_asset_urls(id uuid default gen_random_uuid(),project_id uuid,url text);
 create function public.attach_work_card_asset(o uuid,p uuid,k text,c uuid,t text,x uuid,u text) returns uuid language plpgsql as $$declare result uuid;begin select id into result from private.work_asset_urls where project_id=p and url=u;if result is null then insert into private.work_asset_urls(project_id,url) values(p,u) returning id into result;end if;return result;end$$;
 create function private.can_access_project(p uuid) returns boolean language sql stable as $$select exists(select from public.projects p1 join public.organization_memberships m on m.organization_id=p1.organization_id and m.user_id=auth.uid() and m.status='active' where p1.id=p)$$;
 create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text);
 create view vault.decrypted_secrets as select id,secret as decrypted_secret from vault.secrets;
 create function vault.create_secret(s text) returns uuid language plpgsql as $$declare id uuid;begin insert into vault.secrets(secret) values(s) returning secrets.id into id;return id;end$$;
 create function vault.update_secret(i uuid,s text) returns void language sql as $$update vault.secrets set secret=s where id=i$$;
 grant usage on schema public,auth to authenticated,service_role;
 """+f"insert into public.organizations values({q(o)},'active');insert into public.projects values({q(a)},{q(o)},{q(actor)},null),({q(b)},{q(o)},{q(actor)},null);insert into public.organization_memberships values({q(o)},{q(actor)},'team','active','member'),({q(o)},{q(other)},'team','active','member');")
 run('real-scope',fn('supabase/migrations/20260919145156_n1c_assignment_enforcement.sql','private.n1c_require_scope'))
 drive=(repo/'supabase/migrations/20261116140000_project_drive_folders.sql').read_text(encoding='utf8').split('-- Only the verified Edge handler')[0]
 run('real-drive-settings',drive+'commit;')
 run('real-figma-files',(repo/'supabase/migrations/20261116160000_project_figma_files.sql').read_text(encoding='utf8'))
 run('candidate-migration',(repo/'supabase/migrations/20261214172000_project_figma_authorization.sql').read_text(encoding='utf8'))
 check('ordinary-member-cannot-start',auth(other)+f"select public.start_project_figma_authorization({scope},0,'FixtureA',repeat('a',64),repeat('b',64));",denied='42501')
 check('owner-start',auth()+f"select public.start_project_figma_authorization({scope},0,'FixtureA',repeat('a',64),repeat('b',64));")
 check('claim-service-only',auth()+"select public.claim_project_figma_authorization(repeat('a',64));",denied='42501')
 check('claim-once',service+"select public.claim_project_figma_authorization(repeat('a',64))->>'file_key';",'FixtureA')
 check('claim-replay',service+"select public.claim_project_figma_authorization(repeat('a',64));",denied='Expired authorization')
 run('expired-state-fixture',f"insert into private.figma_authorization_requests values(repeat('e',64),{q(o)},{q(a)},{q(actor)},'FixtureA',0,repeat('v',64),now()-interval '1 second');")
 check('expired-state',service+"select public.claim_project_figma_authorization(repeat('e',64));",denied='Expired authorization')
 check('finish-owner',service+finish(a,0))
 check('same-project-visible',auth()+f"select public.work_figma_settings({scope})->'file'->>'file_key';",'FixtureA')
 check('other-project-hidden',auth()+f"select jsonb_array_length(public.work_figma_settings({q(o)},{q(b)})->'choices');",0)
 check('cross-project-binding-denied',auth()+f"select public.set_work_figma_file({q(o)},{q(b)},0,(select (public.work_figma_settings({scope})->'file'->>'id')::uuid),'FixtureA');",denied='Design file unavailable')
 cid=run('connection-id',f"select connection_id from private.work_figma_files where project_id={q(a)};")
 get=lambda p=a,c=cid,file='FixtureA',who=actor,force='null':f"select public.project_figma_token({q(o)},{q(p)},{q(c)},{q(file)},{q(who)},{force})"
 check('token-not-public',auth()+get()+';',denied='42501')
 check('correct-token',service+get()+"->>'access_token';",'fixture-access')
 check('wrong-project-token',service+get(b)+';',denied='42501')
 check('wrong-file-token',service+get(file='FixtureB')+';',denied='42501')
 check('refresh-claim',service+get(force='1')+"->>'revision';",2)
 check('refresh-concurrent-pending',service+get(force='1')+"->>'pending';",'true')
 check('refresh-normal-read-also-pending',service+get()+"->>'pending';",'true')
 check('stale-refresh-completion',service+"select public.replace_project_figma_token('123',1,'stale',now()+interval '1 hour');",denied='40001')
 check('refresh-completes',service+"select public.replace_project_figma_token('123',2,'renewed',now()+interval '1 hour');")
 check('retry-sees-renewed',service+get(force='1')+"->>'access_token';",'renewed')
 run('revoke-membership',f"update public.organization_memberships set status='inactive' where user_id={q(actor)};")
 check('changed-permission-token',service+get()+';',denied='42501')
 check('changed-permission-callback',service+finish(a,1),denied='42501')
 run('restore-membership',f"update public.organization_memberships set status='active' where user_id={q(actor)};")
 check('stale-binding-callback',service+finish(a,0),denied='40001')
 check('second-project-same-account',service+finish(b,0,file='FixtureB'))
 check('old-attachment',auth()+f"select public.attach_work_figma_frame({scope},1,'FixtureA','1:2','v1','page',{q(a)});")
 check('pending-before-disconnect',auth()+f"select public.start_project_figma_authorization({scope},1,'FixtureA',repeat('f',64),repeat('b',64));")
 saved=run('attachment-id',f"select id from private.work_asset_urls where project_id={q(a)};")
 check('disconnect',auth()+f"select public.set_work_figma_file({scope},1,null,null)->>'revision';",2)
 check('disconnected-token-denied',service+get()+';',denied='42501')
 check('disconnected-no-choice',auth()+f"select jsonb_array_length(public.work_figma_settings({scope})->'choices');",0)
 check('disconnect-invalidates-state',service+"select public.claim_project_figma_authorization(repeat('f',64));",denied='Expired authorization')
 check('shared-account-preserved',service+get(b,run('cid-b',f"select connection_id from private.work_figma_files where project_id={q(b)};"),'FixtureB')+"->>'access_token';",'fixture-access')
 check('prior-attachment-preserved',f"select count(*) from private.work_asset_urls where id={q(saved)} and url like '%version-id=v1';",1)
 check('stale-attachment-denied',auth()+f"select public.attach_work_figma_frame({scope},1,'FixtureA','1:2','v1','page',{q(a)});",denied='Project design file changed')
 check('last-disconnect',auth()+f"select public.set_work_figma_file({q(o)},{q(b)},1,null,null)->>'revision';",2)
 check('last-account-secret-deleted',"select count(*) from vault.secrets;",0)
 check('old-callback-after-disconnect',service+finish(a,1),denied='40001')
 check('reconnect-different-account',service+finish(a,2))
 check('switch-account',service+finish(a,3,user='456'))
 check('unused-previous-account-removed',"select count(*) from private.figma_authorized_accounts where provider_user='123';",0)
 check('only-current-secret',"select count(*) from vault.secrets;",1)
 check('null-callback-file-denied',service+finish(a,4).replace("'FixtureA','Fixture design'","null,'Fixture design'"),denied='22023')
 check('no-public-secret-rpc',"select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('project_figma_token','replace_project_figma_token','release_project_figma_refresh','finish_project_figma_authorization','claim_project_figma_authorization') and has_function_privilege('authenticated',p.oid,'execute');",0)
 check('private-tables-denied',auth()+'select * from private.figma_authorized_accounts;',denied='42501')
 print(json.dumps({'database':db,'port':port,'checks':checks,'passed':len(checks),'vault':'synthetic plaintext fixture; encryption not proven'},indent=2))
finally:
 cmd('pg_ctl.exe',['-D',data,'-m','fast','-w','stop'])
