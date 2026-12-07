"""Draft handoff across two independent project scopes, without provider calls."""
import json
import unittest
from pathlib import Path
from uuid import uuid4

from native_website_drafts import RENDERER, STYLE_SIGNATURE, render_native
from website_design_blocks import digest
from website_design_drafts import WebsiteDesignDrafts
import test_wordpress_drafts as fixtures


class NativeDraft(unittest.IsolatedAsyncioTestCase):
    async def test_interactions_require_receiver_capability_and_preserve_exact_retry(self):
        self.proposal['layout']['sections'][0]['effects'] = dict(hero='immersive',sticky=True,hover='lift',reveal=True)
        self.renew_fixture_review()
        with self.assertRaisesRegex(ValueError,'interactions receiver'):
            await self.adapter.prepare(self.scope)
        self.assertEqual(self.f.writes,0)
        self.f.page['workspace_interactions']='anka-native-interactions-v1'
        prepared=await self.adapter.prepare(self.scope)
        self.assertIn('an-hero-immersive an-sticky an-hover-lift an-reveal',prepared['blocks'])
        request=str(uuid4())
        saved=await self.adapter.save(self.scope,request,prepared['draft']['version'])
        self.assertEqual(await self.adapter.save(self.scope,request,prepared['draft']['version']),saved)
        self.assertEqual(self.f.writes,1)

    async def asyncSetUp(self):
        self.f = fixtures.DraftRecovery()
        await self.f.asyncSetUp()
        self.scope = self.f.scope
        design_scope = dict(organization_id=self.scope['organization_id'],
                            project_id=self.scope['project_id'], page_id=str(uuid4()),
                            work_item_id=self.scope['card_id'])
        reply, approval = str(uuid4()), str(uuid4())
        data = json.loads((Path(__file__).parent/'fixtures/homepage225.json').read_text())
        self.proposal = data['evidence']['design']['proposal']
        self.proposal['site']['title'] = 'Another studio'
        self.placements = []
        self.f.page['native_style_signature'] = STYLE_SIGNATURE
        self.source = dict(reply_id=reply,design=dict(schema='website_page_design_proposal',
            schema_version=1,status='pending_review',sources={'moodboard':{'source_mode':'native'}},
            scope=design_scope,proposal=self.proposal,payload_checksum=digest(self.proposal)),
            approvals=[dict(design_scope,id=approval,reply_id=reply,payload_checksum=digest(self.proposal),
                            review_mode='native',renderer_version=RENDERER,image_manifest=[])])
        async def rpc(name,args):
            if name == 'read_website_design_draft':
                return self.source
            if name == 'website_design_image_placements':
                return {'placements': self.placements}
            if name == 'website_design_wordpress_scope':
                if not self.f.granted:
                    raise PermissionError('Expired or revoked')
                return dict(self.scope,target_environment='approved_design',base_url=self.f.origin,site_id=self.f.site,draft_only=True)
            return await self.f.pipeline.rpc(name,args)
        self.adapter = WebsiteDesignDrafts(rpc,self.f.pipeline.receiver,self.f.origin,self.f.site,
            dict(p_org=design_scope['organization_id'],p_project=design_scope['project_id'],p_page=design_scope['page_id'],
                 p_reply=reply,p_approval=approval))

    async def test_reopen_retry(self):
        before = await self.adapter.prepare(self.scope)
        self.assertIn('Another studio',before['blocks'])
        self.assertIn('<!-- wp:details',before['blocks'])
        request=str(uuid4())
        saved=await self.adapter.save(self.scope,request,before['draft']['version'])
        reopened=await self.adapter.prepare(self.scope)
        self.assertEqual(reopened['draft']['blocks'],before['blocks'])
        self.assertEqual(await self.adapter.save(self.scope,request,before['draft']['version']),saved)
        self.assertEqual((self.f.writes,len(self.f.work)),(1,1))
        self.f.granted=False
        with self.assertRaises(PermissionError):
            await self.adapter.save(self.scope,request,before['draft']['version'])

    async def test_changed_source_missing_renderer_and_unsafe_links(self):
        self.f.page.pop('native_style_signature')
        with self.assertRaisesRegex(ValueError,'renderer'):
            await self.adapter.prepare(self.scope)
        self.proposal['site']['title']='new version'
        with self.assertRaisesRegex(ValueError,'source'):
            await self.adapter.prepare(self.scope)
        self.proposal['site']['navigation'][0]['path']='//other.example'
        self.renew_fixture_review()
        with self.assertRaisesRegex(ValueError,'destination'):
            await self.adapter.prepare(self.scope)

    def renew_fixture_review(self):
        checksum=digest(self.proposal)
        self.source['design']['payload_checksum']=checksum
        self.source['approvals'][0]['payload_checksum']=checksum

    async def test_empty_placements_and_approved_image_hold(self):
        self.proposal['media'][0].update(kind='photo_placement',description='A quiet street')
        self.renew_fixture_review()
        before=await self.adapter.prepare(self.scope)
        self.assertIn('Image pending approval',before['blocks'])
        self.placements=[{'media_key':self.proposal['media'][0]['key']}]
        with self.assertRaisesRegex(ValueError,'changed after owner review'):
            await self.adapter.save(self.scope,str(uuid4()),before['draft']['version'])
        self.assertEqual(self.f.writes,0)

    async def test_approved_original_import_is_exact_and_idempotent(self):
        asset=self.proposal['media'][0]
        asset.update(kind='photo_placement',description='Local architecture')
        self.renew_fixture_review()
        checksum='f'*64
        placement=dict(media_key=asset['key'],checksum=checksum,alt_text='Reviewed alt text',output_id='synthetic:0')
        self.placements=[placement]
        self.source['approvals'][0]['image_manifest']=list(self.placements)
        stored=[]
        base=dict(scope=self.scope,site_id=self.f.site,origin=self.f.origin,post_id=self.f.page['post_id'])
        async def receiver(action,cmd):
            if action=='read_media':
                return dict(base,items=stored)
            if action=='import_media':
                self.assertEqual(cmd['checksum'],checksum)
                self.assertFalse(stored)
                stored.append(dict(attachment_id=19,checksum=checksum,url=self.f.origin+'/uploads/example.jpg',
                               mime_type='image/jpeg',byte_length=4))
                return dict(base,item=stored[0])
            return await self.f.pipeline.receiver(action,cmd)
        async def original(scope,pin):
            self.assertEqual((scope,pin),(self.scope,placement))
            return dict(checksum=checksum)
        self.adapter.pipeline.receiver=receiver
        self.adapter.original=original
        before=await self.adapter.prepare(self.scope)
        self.assertEqual(before['pending_media'],[asset['key']])
        self.assertFalse(stored)
        req=str(uuid4())
        saved=await self.adapter.save(self.scope,req,before['draft']['version'])
        self.assertIn('<!-- wp:image',saved['wordpress']['blocks'])
        self.assertRegex(saved['wordpress']['blocks'],r'class="wp-image-\d+" /></figure>')
        self.assertIn('alt="Reviewed alt text"',saved['wordpress']['blocks'])
        self.assertEqual(await self.adapter.save(self.scope,req,before['draft']['version']),saved)
        self.assertEqual((len(stored),self.f.writes,len(self.f.work)),(1,1,1))
