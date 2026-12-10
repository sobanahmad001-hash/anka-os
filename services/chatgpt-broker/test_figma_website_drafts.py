import copy
import unittest
from uuid import uuid4
from figma_website_drafts import FigmaWebsiteDrafts,RENDERER,render_build
from native_website_drafts import STYLE_SIGNATURE
from test_wordpress_drafts import DraftRecovery


def build_fixture():
    def frame(prefix,size):return dict(id=prefix+':1',name='Buyer fixture',kind='group',style={'display':'flex','flexDirection':'column','gap':'16px'},children=[dict(id=prefix+':2',name='H1',kind='heading',level=1,text='Buyer <guide>',style={'fontSize':str(size)+'px'},children=[]),dict(id=prefix+':3',name='CTA',kind='paragraph',text='Contact us',href='/contact/',style={},children=[])])
    return dict(schema='anka.figma-website-build.v1',renderer=RENDERER,executable=True,issues=[],assets=[],source=dict(file_key='FixtureFile',file_version='v1',desktop_id='1:1',mobile_id='2:1'),frames=dict(desktop=frame('1',42),mobile=frame('2',28)))


class FigmaDrafts(unittest.IsolatedAsyncioTestCase):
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
        self.assertEqual((self.f.writes,len(self.f.work)),(1,1))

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
