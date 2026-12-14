# Native Website Content draft repair

Website Content passes `card_kind='page'` to `save_hybrid_work_draft`, but the latest adapter accepts only Project Task and Engagement Work Item. The save therefore returns SQLSTATE 22023 before reaching the existing Website authorization checks.

The additive migration permits `page` for native `authenticated` sessions only. The prior native-session guard still rejects OAuth client claims. `hybrid_mcp` retains its exact project-grant requirement and its two existing card kinds.

The rest of the function is unchanged: project/card authorization, immutable versions, request identity, locks, stale-edit rejection, and receipt. CREATE OR REPLACE preserves owner and ACL. No approval or publication action is added.

## Validation

- Source-fidelity comparison against main `12090e524beabc443b98a5ed63c00cfc0c60d26a`: every character outside the intended kind gate is unchanged.
- Patch whitespace check passed.
- `supabase/tests/website_page_hybrid_draft.behavior.sql` exercises native page save/reopen/retry/versioning, denial paths, a valid OAuth grant still rejecting pages, both existing OAuth card kinds, pins, and absence of approval side effects. It requires disposable fixture records and a live fixture OAuth session; it rolls back.
- The SQL behavior suite was not executed in the preparation environment because PostgreSQL/psql are unavailable. Run it in a disposable fully migrated database before treating the full contract as runtime-verified.
- Maintainer applied migration `20261209171128` (`native_website_page_content_drafts`) with the expected-definition MD5 precondition. The retained native **Retry same save** succeeded, producing homepage draft v1 with version ID `0579e3c4-6156-4464-997a-c344bc3ea5f3`. The native approval UI then separately approved that exact version for Page design. This is runtime verification of the native page flow, not of every SQL test case.
- Post-deployment definition MD5 is `78bd96bf530eef880ff8b7cf831bb1d7`. Read-only verification confirmed unchanged owner, ACL, SECURITY DEFINER, and empty search_path. No merge or deployment was performed by the patch-preparation task.

## Deployment verification

The migration checks the inspected pre-repair definition's MD5, `12308a4580f5235b568d4f7c8ec3bd5e`, before replacing it. Unexpected drift stops the transaction. The recorded filename matches the deployed migration version, so normal migration replay must not execute it again on the already-repaired database. Owner must remain `postgres`, SECURITY DEFINER true, `search_path=""`, and execute grants unchanged for `authenticated`/`hybrid_mcp` with no anonymous/service-role grant.

Confirm the native save remains an unapproved draft. Exact content approval, design, and publication stay separate.

## Rollback

Use a new tracked rollback migration restoring the function below. It retains existing drafts, asset pins, primary-asset records, and approvals. Page writes through this RPC become blocked again; it does not remove saved content.

```sql
begin;
set local lock_timeout='5s';
create or replace function public.save_hybrid_work_draft(p_org uuid,p_project uuid,p_card_kind text,p_card_id uuid,p_request uuid,p_previous uuid,p_title text,p_body text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare saved private.work_content_versions; base private.work_content_versions; latest uuid;
begin
 if auth.role()='hybrid_mcp' then perform private.require_hybrid_oauth_grant(p_org,p_project,true);
 elsif auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null then raise insufficient_privilege;end if;
 if p_request is null or p_card_kind not in ('project_task','engagement_work_item') then raise invalid_parameter_value;end if;
 perform private.work_asset_card(p_org,p_project,p_card_kind,p_card_id,true);
 perform 1 from public.projects where id=p_project and organization_id=p_org and archived_at is null for share;
 if not found then raise insufficient_privilege;end if;
 -- Serialize a document across cards, as one document can be reused on several cards.
 if p_previous is not null then
  select * into strict base from private.work_content_versions where id=p_previous and project_id=p_project;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(coalesce(base.document_id,p_request)::text,113));
 perform pg_advisory_xact_lock(hashtextextended(p_card_id::text,112));
 if not exists(select from private.work_content_versions where id=p_request) and p_previous is not null then
  select id into latest from private.work_content_versions where project_id=p_project and document_id=base.document_id order by version desc limit 1;
  if latest is distinct from p_previous then raise exception 'Reopen the latest draft before saving' using errcode='40001';end if;
 end if;
 perform public.save_work_content(p_org,p_project,p_card_kind,p_card_id,p_request,p_previous,p_title,p_body);
 select * into strict saved from private.work_content_versions where id=p_request and project_id=p_project;
 return jsonb_build_object('schema_version',1,'organization_id',p_org,'project_id',p_project,'card_kind',p_card_kind,'card_id',p_card_id,'request_id',p_request,'asset_kind','content','document_id',saved.document_id,'version_id',saved.id,'version_number',saved.version,'state','draft');
end;$$;
notify pgrst,'reload schema';
commit;
```

The separate missing Content workstream on new Brand statement creation is outside this repair.
