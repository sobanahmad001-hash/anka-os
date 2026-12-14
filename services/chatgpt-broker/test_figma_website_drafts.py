import copy
import base64
import hashlib
import unittest
from uuid import uuid4
from figma_website_drafts import FigmaWebsiteDrafts,RENDERER,render_build
from native_website_drafts import STYLE_SIGNATURE
from test_wordpress_drafts import DraftRecovery


def build_fixture():
    def frame(prefix,size):return dict(id=prefix+':1',name='Buyer fixture',kind='group',style={'display':'flex','flexDirection':'column','gap':'16px'},children=[dict(id=prefix+':2',name='H1',kind='heading',level=1,text='Buyer <guide>',style={'fontSize':str(size)+'px'},children=[]),dict(id=prefix+':3',name='CTA',kind='paragraph',text='Contact us',href='/contact/',style={},children=[])])
    return dict(schema='anka.figma-website-build.v1',renderer=RENDERER,executable=True,issues=[],assets=[],source=dict(file_key='FixtureFile',file_version='v1',desktop_id='1:1',mobile_id='2:1'),frames=dict(desktop=frame('1',42),mobile=frame('2',28)))


class FigmaDrafts(unittest.IsolatedAsyncioTestCase):
    def test_render_requires_independent_video_and_poster_attachments(self):
        build=build_fixture()
        build['frames']['desktop']['children'].append(dict(id='1:14',kind='video',asset_id='clip',poster_id='poster',alt='Clip',style={}))
        clip=dict(mime_type='video/mp4',checksum='a'*64,attachment_id=19,url='https://wp.test/uploads/clip.mp4')
        poster=dict(mime_type='image/png',checksum='b'*64,attachment_id=20,url='https://wp.test/uploads/still.png')
        html=render_build(build,{'clip':clip,'poster':poster})
        self.assertIn('<!-- wp:video',html)
        self.assertIn('controls="controls" preload="metadata"',html)
        self.assertIn('poster="'+poster['url']+'"',html)
        self.assertIn('src="'+clip['url']+'"',html)
        for invalid in ({'clip':clip},{'clip':poster,'poster':poster}):
            with self.assertRaises(ValueError):render_build(build,invalid)

    async def asyncSetUp(self):
        self.f=DraftRecovery();await self.f.asyncSetUp()
        self.f.page.update(figma_renderer=RENDERER,native_style_signature=STYLE_SIGNATURE)
        self.binding=dict(p_org=self.f.scope['organization_id'],p_project=self.f.scope['project_id'],p_page=str(uuid4()),p_version=str(uuid4()),p_approval=str(uuid4()))
        self.evidence=dict(build=build_fixture(),checksum='f'*64,page_id=self.binding['p_page'],work_item_id=self.f.scope['card_id'])
        self.source=dict(source=dict(id=self.binding['p_version'],organization_id=self.binding['p_org'],project_id=self.binding['p_project'],evidence=self.evidence),approval=dict(id=self.binding['p_approval'],evidence=dict(checksum='f'*64)))
        async def rpc(name,args):
            if name=='website_figma_execution_source':
                if args!=self.binding:raise PermissionError('Wrong source binding')
                grant=await self.f.pipeline.rpc('hybrid_wordpress_draft_scope',dict(p_project=self.binding['p_project']))
                return dict(self.source,grant=grant)
            return await self.f.pipeline.rpc(name,args)
        self.adapter=FigmaWebsiteDrafts(rpc,self.f.pipeline.receiver,self.f.origin,self.f.site,self.binding)

    async def test_exact_editable_draft_reopen_identical_retry(self):
        p=await self.adapter.prepare(self.f.scope)
        request=str(uuid4())
        first=await self.adapter.save(self.f.scope,request,p['draft']['version'])
        retry=await self.adapter.save(self.f.scope,request,p['draft']['version'])
        current=await self.adapter.pipeline.read(self.f.scope)
        self.assertEqual(first,retry);self.assertEqual(first['wordpress']['blocks'],current['blocks'])
        self.assertIn('wp:anka/figma-layer',current['blocks']);self.assertIn('Buyer \\u0026lt;guide\\u0026gt;',current['blocks'])
        self.assertIn('28px',current['blocks']);self.assertEqual((self.f.writes,len(self.f.work)),(1,1));self.assertFalse(first['published'])

    async def test_lost_work_response_recovers_without_second_wp_revision(self):
        p=await self.adapter.prepare(self.f.scope);request=str(uuid4());self.f.fail_work=True
        with self.assertRaises(TimeoutError):await self.adapter.save(self.f.scope,request,p['draft']['version'])
        await self.adapter.save(self.f.scope,request,p['draft']['version'])

    async def test_preview_requires_the_saved_scoped_revision(self):
        with self.assertRaises(ValueError):
            await self.adapter.preview(self.f.scope)
        prepared=await self.adapter.prepare(self.f.scope)
        await self.adapter.save(self.f.scope,str(uuid4()),prepared['draft']['version'])
        original=self.adapter.pipeline.receiver
        async def preview(action,cmd):
            if action!='figma_preview':return await original(action,cmd)
            return dict(scope=cmd['scope'],site_id=self.f.site,origin=self.f.origin,post_id=self.f.page['post_id'],
                version=cmd['expected_version'],blocks_sha256=cmd['blocks_sha256'],html='<!doctype html><p>Saved page</p>')
        self.adapter.pipeline.receiver=preview
        self.assertEqual((await self.adapter.preview(self.f.scope))['post_id'],self.f.page['post_id'])
        self.f.page['blocks']+='changed'
        with self.assertRaises(ValueError):
            await self.adapter.preview(self.f.scope)
        self.assertEqual((self.f.writes,len(self.f.work)),(1,1))

    async def test_workshop_image_uses_checked_original_for_both_frames_and_identical_retry(self):
        raw=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOe+3KsAAAAASUVORK5CYII=')
        checksum=hashlib.sha256(raw).hexdigest()
        version=str(uuid4());original_reads=[];media=[]
        async def original(requested):
            self.assertEqual(requested,version)
            original_reads.append(requested)
            return raw
        self.adapter.workshop_photo=original
        receiver=self.adapter.pipeline.receiver
        async def route(action,body):
            if action not in ('read_media','import_media'):return await receiver(action,body)
            result=dict(scope=self.f.scope,site_id=self.f.site,origin=self.f.origin,post_id=self.f.page['post_id'])
            if action=='import_media':
                self.assertEqual(base64.b64decode(body['bytes_base64']),raw)
                self.assertEqual(media,[])
                media.append(dict(checksum=checksum,byte_length=len(raw),url=self.f.origin+'/image.png',attachment_id=234))
                return dict(result,item=media[0])
            return dict(result,items=media)
        self.adapter.pipeline.receiver=route
        build=self.evidence['build']
        for mode in ('desktop','mobile'):
            node=build['frames'][mode];slot=mode+':'+node['id']
            node['children'].append(dict(id=node['id'].split(':')[0]+':4',kind='image',asset_id=slot,alt='Front door',style={}))
            build['assets'].append(dict(id=slot,workshop=dict(version_id=version,checksum=checksum),mime_type='image/png',checksum=checksum))
        p=await self.adapter.prepare(self.f.scope)
        self.assertEqual(len(original_reads),1);self.assertEqual(len(p['pending_media']),2)
        request=str(uuid4());first=await self.adapter.save(self.f.scope,request,p['draft']['version'])
        self.assertEqual(first,await self.adapter.save(self.f.scope,request,p['draft']['version']))
        self.assertEqual((len(media),self.f.writes,len(self.f.work)),(1,1,1))
        self.assertEqual(first['wordpress']['blocks'].count('alt="Front door"'),2)
        raw+=b'changed'
        with self.assertRaises(ValueError):await self.adapter.prepare(self.f.scope)

    async def test_cross_project_and_changed_source_cannot_execute(self):
        bad=dict(self.f.scope,project_id=str(uuid4()))
        with self.assertRaises(ValueError):await self.adapter.prepare(bad)
        self.source['source']['project_id']=str(uuid4())
        with self.assertRaises(PermissionError):await self.adapter.prepare(self.f.scope)
        self.assertEqual(self.f.writes,0)

    async def test_stale_draft_and_missing_renderer_fail_closed(self):
        p=await self.adapter.prepare(self.f.scope);self.f.page['version']='b'*64
        with self.assertRaises(ValueError):await self.adapter.save(self.f.scope,str(uuid4()),p['draft']['version'])
        del self.f.page['figma_renderer']
        with self.assertRaises(ValueError):await self.adapter.prepare(self.f.scope)
        self.assertEqual(self.f.writes,0)

    def test_unsupported_and_injected_style_or_link_fail(self):
        for change in ('blocked','style','link'):
            b=build_fixture()
            if change=='blocked':b['issues']=[dict(severity='blocked')]
            elif change=='style':b['frames']['desktop']['style']['backgroundColor']='red;background:url(evil)'
            else:b['frames']['desktop']['children'][1]['href']='javascript:alert(1)'
            with self.assertRaises(ValueError):render_build(b)

if __name__=='__main__':unittest.main()
