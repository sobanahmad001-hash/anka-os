-- No real account or external transport. Prove exact target and account revocation.
update auth.users set raw_app_meta_data='{"workspace_scope":"design","marketing_manager":true}' where id=md5('mm_manager')::uuid;
insert into private.marketing_manager_grants(organization_id,user_id,granted_by)
 values(md5('org')::uuid,md5('mm_manager')::uuid,md5('mm_owner')::uuid);
insert into public.project_manager_bindings(user_id,organization_id,project_id)
 values(md5('mm_manager')::uuid,md5('org')::uuid,md5('Joined')::uuid);
insert into private.marketing_facebook_publish_accounts values(md5('org')::uuid,md5('Joined')::uuid,'12','Pilot','cipher','iv');
select set_config('fixture.uid',md5('mm_owner')::uuid::text,true),set_config('fixture.role','authenticated',true);
select public.sphere_channel_setup(md5('Joined')::uuid,'add','{"label":"Video","account":"@team","origin":"https://video.example.test"}');
select public.sphere_channel_setup(md5('Joined')::uuid,'add','{"label":"Video","account":"@other","origin":"https://video.example.test"}');
select public.sphere_publishing_access(md5('Joined')::uuid,'grant',md5('mm_manager')::uuid,'facebook',md5('12')::uuid);
select public.sphere_publishing_access(md5('Joined')::uuid,'grant',md5('mm_manager')::uuid,'manual',id)
 from private.sphere_channel_destinations where account='@team';
update private.project_work_briefs set approved_version=version_id,copy_approved_version=version_id,
 approved_by=md5('mm_manager')::uuid,detail='{"needs_design":false}',ready=true where source_id=md5('cal')::uuid;
select set_config('fixture.uid',md5('mm_manager')::uuid::text,true),set_config('fixture.role','anka_design_only',true);

-- An actual reservation is kept for an unknown result. A stale or incorrect
-- reference cannot close it, and a positive response still needs verification.
savepoint send_attempt;
do $$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('cal')::uuid; k text:='project_task'; manager uuid:=auth.uid();
 s jsonb; args jsonb; delivery jsonb; plan jsonb; claim uuid; target uuid;
begin
 select id into target from private.sphere_channel_destinations where account='@team';
 update public.tasks set due_date=current_date+2 where id=c;
 s:=public.team_marketing_delivery(p,k,c);
 plan:=jsonb_build_object('copy',s#>>'{package,copy}','design',s#>>'{package,design}','page_id','12','day',s->>'day',
   'zone',s->>'zone','time','13:00','request',gen_random_uuid(),'delegated',false,'revision',0);
 delivery:=public.team_marketing_delivery(p,k,c,'authorize',plan);
 claim:=(public.team_marketing_delivery(p,k,c,'begin',delivery)->>'claim')::uuid;
 s:=public.team_marketing_delivery(p,k,c);
 if claim is null or s->>'can_resolve' is distinct from 'false' then raise exception 'Fresh send exposed';end if;
 args:=jsonb_build_object('decision','accepted','reference','12_345','note','Inspected the exact package in Meta Business Suite.',
  'checked',true,'delivery',delivery->>'id','copy',plan->>'copy','page','12','attempt',claim,'revision',s#>>'{delivery,revision}');
 begin perform public.team_marketing_delivery(p,k,c,'resolve',args);raise exception 'Overrode fresh send';
 exception when serialization_failure then null;end;
 update private.marketing_destination_deliveries set updated_at=clock_timestamp()-interval '20 minutes' where attempt_id=claim;
 if public.team_marketing_delivery(p,k,c)->>'can_resolve' is distinct from 'true' then raise exception 'Stalled attempt not recoverable';end if;
 update private.marketing_destination_deliveries set state='unknown' where attempt_id=claim;
 begin perform public.team_marketing_delivery(p,k,c,'route',jsonb_build_object('package',s->>'package_id','target',target,'confirmed',true,'request',gen_random_uuid()));
 raise exception 'Uncertain attempt redirected';exception when raise_exception then if sqlerrm not like 'An existing%' then raise;end if;end;
 begin perform public.team_marketing_delivery(p,k,c,'resolve',args||'{"reference":"32_123"}');
 raise exception 'Wrong Page';exception when raise_exception then if sqlerrm not like 'Enter the original%' then raise;end if;end;
 perform set_config('fixture.uid',md5('planner')::uuid::text,true);
 begin perform public.team_marketing_delivery(p,k,c,'resolve',args);raise exception 'Contributor resolved';exception when insufficient_privilege then null;end;
 perform set_config('fixture.uid',manager::text,true);
 perform public.team_marketing_delivery(p,k,c,'resolve',args);
 if not exists(select from private.marketing_destination_deliveries where attempt_id=claim and state='submitted'
    and remote_id='12_345' and delivered_at is null) then raise exception 'Recovered reference closed delivery';end if;
 if public.team_marketing_delivery(p,k,c,'begin',delivery)->>'state' is distinct from 'submitted' then raise exception 'Duplicate send';end if;
 begin perform public.team_marketing_delivery(p,k,c,'resolve',args);raise exception 'Resolved twice';exception when serialization_failure then null;end;
end;$$;
rollback to send_attempt;

-- A provider-confirmed rejection clears the stale claim but cannot reuse the old authorization.
do $$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('cal')::uuid; k text:='project_task'; manager uuid:=auth.uid();
 s jsonb; args jsonb; delivery jsonb; plan jsonb; claim uuid; target uuid;
begin
 update public.tasks set due_date=current_date+2 where id=c;
 s:=public.team_marketing_delivery(p,k,c);
 plan:=jsonb_build_object('copy',s#>>'{package,copy}','design',s#>>'{package,design}','page_id','12','day',s->>'day',
   'zone',s->>'zone','time','13:00','request',gen_random_uuid(),'delegated',false,'revision',0);
 delivery:=public.team_marketing_delivery(p,k,c,'authorize',plan);
 claim:=(public.team_marketing_delivery(p,k,c,'begin',delivery)->>'claim')::uuid;
 update private.marketing_destination_deliveries set updated_at=clock_timestamp()-interval '20 minutes' where attempt_id=claim;
 s:=public.team_marketing_delivery(p,k,c);
 args:=jsonb_build_object('decision','declined','reference','CASE_1234','note','Support confirmed the request failed before acceptance.',
   'declined',true,'checked',true,'delivery',delivery->>'id','copy',plan->>'copy','page','12','attempt',claim,'revision',s#>>'{delivery,revision}');
 perform public.team_marketing_delivery(p,k,c,'resolve',args);
 s:=public.team_marketing_delivery(p,k,c);
 if s->>'fresh_plan' is distinct from 'true' then raise exception 'Old approval reusable';end if;
 begin perform public.team_marketing_delivery(p,k,c,'begin',s->'delivery');raise exception 'Reissued without approval';
 exception when insufficient_privilege then null;end;
 perform public.team_marketing_delivery(p,k,c,'authorize',plan||jsonb_build_object('request',gen_random_uuid(),'revision',s#>'{delivery,revision}'));
 if not exists(select from private.sphere_send_checks where attempt_id=claim and decision='declined') then raise exception 'Lost original receipt';end if;
end;$$;
rollback to send_attempt;
release savepoint send_attempt;

-- Unsupported social destination, exact grant, account, URL and version enforcement.
do $$
declare p uuid:=md5('Joined')::uuid; c uuid:=md5('cal')::uuid; k text:='project_task'; manager uuid:=auth.uid();
 s jsonb; args jsonb; target uuid; other uuid; approval uuid:=gen_random_uuid(); receipt uuid:=gen_random_uuid();
begin
 update public.tasks set due_date=current_date where id=c;
 select id into target from private.sphere_channel_destinations where account='@team';
 select id into other from private.sphere_channel_destinations where account='@other';
 s:=public.team_marketing_delivery(p,k,c);
 args:=jsonb_build_object('target',target,'package',s->>'package_id','confirmed',true,'request',gen_random_uuid());
 begin perform public.sphere_channel_setup(p,'add','{}');raise exception 'Manager self-registered';exception when insufficient_privilege then null;end;
 begin perform public.team_marketing_delivery(p,k,c,'route',args||jsonb_build_object('target',other));
  raise exception 'Wrong account';exception when insufficient_privilege then null;end;
 perform public.team_marketing_delivery(p,k,c,'route',args);
 perform public.team_marketing_delivery(p,k,c,'route',args);
 begin perform public.team_marketing_delivery(p,k,c,'authorize','{}');raise exception 'Native route bypass';
 exception when raise_exception then if sqlerrm not like 'This activity%' then raise;end if;end;
 s:=public.sphere_delivery_evidence(p,k,c);
 if s->>'state' is distinct from 'manual' or s->>'account' is distinct from '@team' or s->>'granted' is distinct from 'true'
    then raise exception 'Manual routing %',s;end if;
 args:=jsonb_build_object('target',target,'package',s->>'package','confirmed',true,'request',approval);
 perform public.sphere_delivery_evidence(p,k,c,'authorize',args);
 args:=args||jsonb_build_object('request',receipt,'authorization',approval,'published',clock_timestamp(),
   'account','@team','url','https://video.example.test/post/123');
 begin perform public.sphere_delivery_evidence(p,k,c,'receipt',args||'{"url":"https://video.example.test.other.test/post/123"}');
 raise exception 'Other host';exception when raise_exception then if sqlerrm not like 'Check the Facebook%' then raise;end if;end;
 perform public.sphere_delivery_evidence(p,k,c,'receipt',args);
 if private.sphere_execution_state(p,k,c) is distinct from 'verification' then raise exception 'Missing human inspection';end if;
 perform public.sphere_delivery_evidence(p,k,c,'verify',args||jsonb_build_object('request',gen_random_uuid(),'checked',true,'receipt',receipt,
   'note','Inspected published post and exact account.'));
 if private.sphere_execution_state(p,k,c) is distinct from 'verified' then raise exception 'Failed verification';end if;
 update private.project_work_briefs set approved_version=null where source_id=c;
 if private.sphere_execution_state(p,k,c)='verified' then raise exception 'Stale approval retained';end if;
 perform set_config('fixture.uid',md5('mm_owner')::uuid::text,true);perform set_config('fixture.role','authenticated',true);
 perform public.sphere_channel_setup(p,'retire',jsonb_build_object('target',target));
 if private.sphere_permitted(p,'manual',target,manager) then raise exception 'Retired channel grant still active';end if;
end;$$;
