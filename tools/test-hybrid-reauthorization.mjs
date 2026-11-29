import fs from 'node:fs';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
const f=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));assert.equal(f.origin,'http://127.0.0.1:55621');
const q=s=>"'"+s.replaceAll("'","''")+"'";const db='supabase_db_anka-hybrid-20261126';
const docker=(args,input)=>execFileSync('wsl.exe',['-d','Anka-Ubuntu','--','docker',...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:60000});
assert.equal(docker(['inspect','-f','{{index .Config.Labels "com.supabase.cli.project"}}',db]).trim(),'anka-hybrid-20261126');
docker(['exec','-i',db,'sh'],'for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do pg_isready -U postgres >/dev/null 2>&1 && exit 0; sleep 2; done; exit 1');
const migration=fs.readFileSync(new URL('../supabase/migrations/20261129113343_hybrid_oauth_explicit_reauthorization.sql',import.meta.url),'utf8').replace(/^begin;/,'').replace(/commit;\s*$/,'');
const call=`public.reauthorize_hybrid_oauth_grant(${q(f.client_id)},${q(f.org)},${q(f.p2.project_id)},true)`;
const deny=expr=>`do $$begin begin perform ${expr};raise exception 'unexpected authorization';exception when insufficient_privilege then null;end;end$$;`;
let sql=`begin;${migration}
update private.hybrid_oauth_grants set revoked_at=now() where user_id=${q(f.actor)} and client_id=${q(f.client_id)};
select set_config('request.jwt.claims',jsonb_build_object('sub',${q(f.actor)},'role','authenticated')::text,true);set local role authenticated;
do $$declare g jsonb;begin g:=public.list_hybrid_oauth_connections();if jsonb_array_length(g)<>1 or g->0->>'revoked_at' is null then raise exception 'revoked own grant missing';end if;end$$;
reset role;
do $$begin if not exists(select 1 from private.hybrid_oauth_grants where user_id=${q(f.actor)} and revoked_at is not null)then raise exception 'listing restored grant';end if;end$$;
set local role authenticated;
${deny(`public.reauthorize_hybrid_oauth_grant('99999999-9999-4999-8999-999999999999',${q(f.org)},${q(f.p2.project_id)},true)`)}
${deny(`public.reauthorize_hybrid_oauth_grant(${q(f.client_id)},${q(f.org)},'99999999-9999-4999-8999-999999999999',true)`)}
do $$begin if public.list_hybrid_oauth_connections()->0->>'revoked_at' is null then raise exception 'denial restored grant';end if;end$$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub','99999999-9999-4999-8999-999999999999','role','authenticated')::text,true);set local role authenticated;
do $$begin if public.list_hybrid_oauth_connections()<>'[]'::jsonb then raise exception 'other user visible';end if;end$$;${deny(call)}reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',${q(f.actor)},'role','authenticated','client_id',${q(f.client_id)})::text,true);set local role authenticated;${deny(call)}${deny('public.list_hybrid_oauth_connections()')}reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',${q(f.actor)},'role','authenticated')::text,true);
update auth.oauth_clients set deleted_at=now() where id=${q(f.client_id)};set local role authenticated;${deny(call)}reset role;update auth.oauth_clients set deleted_at=null where id=${q(f.client_id)};
set local role authenticated;select ${call};select ${call};
do $$declare g jsonb;begin g:=public.list_hybrid_oauth_connections();if jsonb_array_length(g)<>1 or g->0->>'project_id'<>${q(f.p2.project_id)} or g->0->>'can_save'<>'true' or g->0->>'revoked_at' is not null then raise exception 'restored selection differs';end if;end$$;reset role;
do $$begin if has_function_privilege('hybrid_mcp','public.reauthorize_hybrid_oauth_grant(uuid,uuid,uuid,boolean)','EXECUTE') or has_function_privilege('anon','public.list_hybrid_oauth_connections()','EXECUTE') then raise exception 'public execution exposed';end if;end$$;
rollback;`;
try{docker(['exec','-i',db,'psql','-XqAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],sql);console.log('PASS 12 transactional reauthorization checks; authenticated own revoked metadata, zero auto restore, invalid/foreign/deleted clients, wrong project and OAuth denial, affirmative restore, identical retry, private privileges. Rolled back.');}catch(e){console.error(e.stderr?.toString());process.exit(1);}
