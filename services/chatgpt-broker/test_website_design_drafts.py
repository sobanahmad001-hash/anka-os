import copy
import json
import unittest
from pathlib import Path
from uuid import uuid4
from website_design_blocks import render_saved_design, REPLY, CHECKSUM, FRAMES
from website_design_drafts import WebsiteDesignDrafts
from test_wordpress_drafts import DraftRecovery


def source_fixture():
    row=json.loads((Path(__file__).parent/'fixtures/homepage225.json').read_text(encoding='utf-8'))
    design=row['evidence']['design']
    approval=dict(design['scope'],id=str(uuid4()),reply_id=REPLY,payload_checksum=CHECKSUM,desktop_url=FRAMES[0],mobile_url=FRAMES[1])
    return dict(reply_id=REPLY,design=design,approvals=[approval]),approval['id']


class Renderer(unittest.TestCase):
    def test_native_content_exact_and_deterministic(self):
        source,approval=source_fixture()
        result=render_saved_design(source,approval)
        self.assertEqual(result,render_saved_design(source,approval))
        self.assertEqual(result['blocks'].count('<h1 '),1)
        self.assertEqual(result['blocks'].count('<h2 '),5)
        for section in source['design']['proposal']['content']['sections']:
            self.assertIn('id="'+section['key']+'"',result['blocks'])
        for forbidden in ('wp:html','<svg','<style','<script','ra-home-v1','ad-threshold'):
            self.assertNotIn(forbidden,result['blocks'])
        self.assertTrue(result['blocks'].startswith('<!-- wp:group {"className":"ra-design-225"} -->'))

    def test_wrong_source_checksum_scope_or_frame_rejected(self):
        source,approval=source_fixture()
        for mutate in [lambda s:s.update(reply_id=str(uuid4())),
                       lambda s:s['design']['proposal']['content'].update(title='Tampered'),
                       lambda s:s['approvals'][0].update(page_id=str(uuid4())),
                       lambda s:s['approvals'][0].update(desktop_url=FRAMES[1])]:
            changed=copy.deepcopy(source);mutate(changed)
            with self.assertRaises(ValueError):render_saved_design(changed,approval)


class DesignRecovery(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.f=DraftRecovery();await self.f.asyncSetUp()
        self.source,self.approval=source_fixture()
        ds=self.source['design']['scope']
        self.f.scope.update(organization_id=ds['organization_id'],project_id=ds['project_id'],card_kind='engagement_work_item',card_id=ds['work_item_id'])
        self.allowed=True
        async def rpc(name,args):
            if name=='read_website_design_draft':return self.source
            if name=='website_design_wordpress_scope':
                if not self.allowed:raise PermissionError('Revoked')
                result=await self.f.pipeline.rpc('hybrid_wordpress_draft_scope',{'p_project':self.f.scope['project_id']})
                return dict(result,target_environment='approved_design')
            return await self.f.pipeline.rpc(name,args)
        self.adapter=WebsiteDesignDrafts(rpc,self.f.pipeline.receiver,self.f.origin,self.f.site,
            dict(p_org=ds['organization_id'],p_project=ds['project_id'],p_page=ds['page_id'],p_reply=REPLY,p_approval=self.approval))

    async def test_save_loss_retry_and_revocation(self):
        before=await self.adapter.prepare(self.f.scope)
        request=str(uuid4())
        self.f.fail_receiver=True
        with self.assertRaises(TimeoutError):
            await self.adapter.save(self.f.scope,request,before['draft']['version'])
        saved=await self.adapter.save(self.f.scope,request,before['draft']['version'])
        self.assertEqual(saved['wordpress']['blocks'],before['blocks'])
        self.assertEqual(self.f.writes,1)
        self.assertEqual(len(self.f.work),1)
        self.allowed=False
        with self.assertRaises(PermissionError):await self.adapter.save(self.f.scope,request,before['draft']['version'])
        self.assertEqual(self.f.writes,1)

    async def test_foreign_card_and_missing_read_rejected(self):
        with self.assertRaises((PermissionError,ValueError)):
            await self.adapter.prepare(dict(self.f.scope,card_id=str(uuid4())))
        with self.assertRaises(ValueError):await self.adapter.save(self.f.scope,str(uuid4()),None)
        self.assertEqual(self.f.writes,0)
