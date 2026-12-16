import asyncio
import copy
import base64
import hashlib
import html
import json
import re
import struct
import unittest
import zlib
from uuid import uuid4
from figma_website_drafts import FigmaWebsiteDrafts,RENDERER,render_build
from native_website_drafts import STYLE_SIGNATURE
from test_wordpress_drafts import DraftRecovery


def build_fixture():
    def frame(prefix,size):return dict(id=prefix+':1',name='Buyer fixture',kind='group',style={'display':'flex','flexDirection':'column','gap':'16px'},children=[dict(id=prefix+':2',name='H1',kind='heading',level=1,text='Buyer <guide>',style={'fontSize':str(size)+'px'},children=[]),dict(id=prefix+':3',name='CTA',kind='paragraph',text='Contact us',href='/contact/',style={},children=[])])
    return dict(schema='anka.figma-website-build.v1',renderer=RENDERER,executable=True,issues=[],assets=[],source=dict(file_key='FixtureFile',file_version='v1',desktop_id='1:1',mobile_id='2:1'),frames=dict(desktop=frame('1',42),mobile=frame('2',28)))


class FigmaDrafts(unittest.IsolatedAsyncioTestCase):
    def test_literal_text_and_summary_use_wordpress_canonical_entities(self):
        build=build_fixture()
        wording='Price: x=y & "notes" <example>'
        frame=build['frames']['desktop']
        frame['children'][0]['text']=wording
        frame['children'].append(dict(id='1:14',kind='disclosure',style={},summary=wording,open=False,
                                      children=[dict(id='1:15',kind='paragraph',text='Answer',style={})]))
        attrs=[json.loads(x) for x in re.findall(r'<!-- wp:anka/figma-layer (.+?) -->',render_build(build))]
        for item,key in [('1:2','text'),('1:14','summary')]:
            encoded=next(a[key] for a in attrs if a['nodeId']==item)
            self.assertEqual(encoded,'Price&#058; x&#061;y &amp; &quot;notes&quot; &lt;example&gt;')
            self.assertEqual(html.unescape(encoded),wording)

    def test_homepage_faq_instance_layers_preserve_exact_identity(self):
        build=build_fixture()
        build['frames']['desktop']['children'][0]['id']='I801:22;811:73'
        build['frames']['mobile']['children'][0]['id']='I802:22;812:73;813:19'
        blocks=render_build(build)
        self.assertIn('"nodeId":"I801:22;811:73"',blocks)
        self.assertIn('"nodeId":"I802:22;812:73;813:19"',blocks)
        for value in ('I801:22','801:22;811:73','I801:22;811:73/','I801:22;811:73"','1:'+'0'*511):
            build['frames']['desktop']['children'][0]['id']=value
            with self.assertRaisesRegex(ValueError,'Bounded Figma node required'):
                render_build(build)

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

    def test_paint_precedes_editable_heading_and_uses_local_attachment(self):
        build=build_fixture()
        frame=build['frames']['desktop']
        frame['style']['backdropFilter']='blur(22px)'
        frame['children'].insert(0,dict(id='8:4',kind='paint',style={},asset_id='plate',alt=''))
        local=dict(attachment_id=35,checksum='c'*64,url='https://wp.test/uploads/plate.png')
        blocks=render_build(build,{'plate':local})
        self.assertLess(blocks.index('"kind":"paint"'),blocks.index('"kind":"heading"'))
        self.assertIn('wp-image-35',blocks)
        for invalid in ('blur(129px)','url(https://example.test)','blur(-1px)'):
            frame['style']['backdropFilter']=invalid
            with self.assertRaisesRegex(ValueError,'Bounded background blur'):
                render_build(build,{'plate':local})

    async def test_paint_requires_supported_receiver_before_transfer(self):
        self.evidence['build']['assets'].append({'render_role':'paint'})
        with self.assertRaisesRegex(ValueError,'Update the WordPress connector'):
            await self.adapter.prepare(self.f.scope)
        self.assertEqual(self.f.writes,0)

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

    async def test_scoped_read_batches_keep_all_layers_and_recheck_every_distinct_file_each_time(self):
        build=self.evidence['build']
        blobs={}
        for i in range(32):
            raw=b'fixture-original-'+bytes([i%24])
            sha=hashlib.sha256(raw).hexdigest()
            asset=dict(id='51:'+str(i),checksum=sha,byte_length=len(raw),bytes_base64=base64.b64encode(raw).decode(),mime_type='image/png')
            if i>=24:asset['render_role']='artwork'
            build['assets'].append(asset)
            mode='desktop' if i<16 else 'mobile'
            build['frames'][mode]['children'].append(dict(id=asset['id'],asset_id=asset['id'],kind='image',alt=str(i),style={}))
            blobs[sha]=raw
        receiver=self.adapter.pipeline.receiver
        counts=[];active=peak=0;wrong_scope=False;fail_read=False
        async def scoped(action,command):
            nonlocal active,peak
            if action!='read_media':
                self.assertEqual(action,'read')
                return await receiver(action,command)
            self.assertEqual(command['scope'],self.f.scope)
            sha=command['checksum'];counts.append(sha)
            active+=1;peak=max(active,peak)
            try:
                await asyncio.sleep(0)
                if fail_read:raise PermissionError('Destination access revoked')
                item=dict(attachment_id=1,checksum=sha,byte_length=len(blobs[sha]),url=self.f.origin+'/'+sha+'.png',mime_type='image/png')
                return dict(scope=dict(self.f.scope,project_id=str(uuid4())) if wrong_scope else self.f.scope,
                    post_id=self.f.page['post_id'],site_id=self.f.site,origin=self.f.origin,items=[item])
            finally:active-=1
        self.adapter.pipeline.receiver=scoped
        result=await self.adapter.prepare(self.f.scope)
        self.assertEqual((len(counts),len(set(counts)),peak,active),(24,24,3,0))
        self.assertEqual(result['blocks'].count('<!-- wp:image'),32)
        self.assertEqual((await self.adapter.prepare(self.f.scope))['blocks'],result['blocks'])
        self.assertEqual(len(counts),48)
        wrong_scope=True;counts.clear()
        with self.assertRaisesRegex(ValueError,'destination mismatch'):await self.adapter.prepare(self.f.scope)
        self.assertEqual((len(counts),active),(3,0))
        wrong_scope=False;fail_read=True;counts.clear()
        with self.assertRaisesRegex(PermissionError,'revoked'):await self.adapter.prepare(self.f.scope)
        self.assertEqual((len(counts),active,self.f.writes),(3,0,0))

    async def test_large_page_with_sixteen_images_and_disclosure(self):
        build=self.evidence['build']
        receipts={}
        receiver=self.adapter.pipeline.receiver
        async def media_route(action,command):
            if action not in ('read_media','import_media'):
                return await receiver(action,command)
            result=dict(scope=self.f.scope,site_id=self.f.site,origin=self.f.origin,post_id=self.f.page['post_id'])
            sha=command['checksum']
            if action=='read_media':
                return dict(result,items=[receipts[sha]] if sha in receipts else [])
            raw=base64.b64decode(command['bytes_base64'],validate=True)
            self.assertEqual(hashlib.sha256(raw).hexdigest(),sha)
            self.assertNotIn(sha,receipts)
            receipts[sha]=dict(checksum=sha,byte_length=len(raw),url=self.f.origin+'/'+sha+'.png',attachment_id=len(receipts)+1)
            return dict(result,item=receipts[sha])
        self.adapter.pipeline.receiver=media_route
        def chunk(name,data):
            return struct.pack('>I',len(data))+name+data+struct.pack('>I',zlib.crc32(name+data))
        for i in range(16):
            mode='desktop' if i<8 else 'mobile'
            ident='54:'+str(i+1)
            raw=(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',1,1,8,6,0,0,0))+
                 chunk(b'IDAT',zlib.compress(bytes((0,i,10,25,255))))+chunk(b'IEND',b''))
            sha=hashlib.sha256(raw).hexdigest()
            build['assets'].append(dict(id=ident,checksum=sha,byte_length=len(raw),bytes_base64=base64.b64encode(raw).decode(),mime_type='image/png'))
            build['frames'][mode]['children'].append(dict(id=ident,kind='image',asset_id=ident,alt='Fixture '+str(i),style={}))
        for pass_index,frame in enumerate(build['frames'].values()):
            for i in range(270):
                frame['children'].append(dict(id=f'{60+pass_index}:{i}',kind='paragraph',style={'fontSize':'16px'},text='Fixture page text. '*16))
            frame['children'].append(dict(kind='disclosure',id=f'I80:{pass_index};81:2',name='Question',summary='Hours & coverage?',
                open=bool(pass_index),style={},children=[dict(id=f'I80:{pass_index};81:3',kind='paragraph',text='Exact expanded variant answer.',style={})]))
        prepared=await self.adapter.prepare(self.f.scope)
        self.assertEqual(len(prepared['pending_media']),16)
        request=str(uuid4())
        old=prepared['draft']['version']
        first=await self.adapter.save(self.f.scope,request,old)
        self.assertEqual(first,await self.adapter.save(self.f.scope,request,old))
        reread=await self.adapter.pipeline.read(self.f.scope)
        blocks=reread['blocks']
        self.assertEqual(first['wordpress']['blocks'],blocks)
        self.assertTrue(210000<len(blocks.encode())<=300000)
        self.assertEqual(blocks.count('<!-- wp:image'),16)
        self.assertIn('"open":true',blocks)
        self.assertIn('"open":false',blocks)
        self.assertIn('Exact expanded variant answer.',blocks)
        self.assertEqual((len(receipts),self.f.writes,len(self.f.work)),(16,1,1))

    async def test_unusable_build_and_asset_budget_cannot_transfer(self):
        build=self.evidence['build']
        old=self.f.page['version']
        build['assets']=[dict(byte_length=350000) for _ in range(4)]
        with self.assertRaisesRegex(ValueError,'image budget'):await self.adapter.save(self.f.scope,str(uuid4()),old)
        build['assets']=[dict(byte_length=1) for _ in range(25)]
        with self.assertRaisesRegex(ValueError,'image budget'):await self.adapter.save(self.f.scope,str(uuid4()),old)
        build['issues']=[dict(severity='blocked')]
        with self.assertRaisesRegex(ValueError,'unsupported source'):await self.adapter.save(self.f.scope,str(uuid4()),old)
        self.assertEqual(self.f.writes,0)

    def test_disclosure_requires_reviewed_text_and_typed_state(self):
        build=build_fixture();children=build['frames']['desktop']['children']
        disclosure=dict(id='I8:2;6:3',kind='disclosure',summary='Hours?',open=False,style={},children=[children[1]])
        children.append(disclosure)
        for bad in ({'open':'false'},{'summary':' '},{'summary':'x'*1001},{'children':[]}):
            children[-1]=dict(disclosure,**bad)
            with self.assertRaisesRegex(ValueError,'reviewed FAQ'):render_build(build)

    def test_free_layout_styles_use_only_bounded_offsets(self):
        build=build_fixture()
        frame=build['frames']['desktop']
        frame['style']=dict(position='relative',overflow='hidden')
        layer=frame['children'][0]
        layer['style']=dict(position='absolute',left='-12.5px',top='32768px')
        self.assertIn('"left":"-12.5px"',render_build(build))
        for invalid in ({'position':'fixed'},{'overflow':'scroll'},{'left':'-32769px'},
                        {'left':'20%'},{'top':2},{'top':'40000px'},{'top':'inherit'}):
            layer['style']=invalid
            with self.assertRaises(ValueError):render_build(build)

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
