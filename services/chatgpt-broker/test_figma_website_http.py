import json
import unittest
from types import SimpleNamespace
from uuid import uuid4
import httpx2 as httpx
from starlette.applications import Starlette
from starlette.routing import Route
from test_figma_website_drafts import FigmaDrafts
from figma_website_http import register_figma_website_http


class FigmaHttp(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.fixture=FigmaDrafts();await self.fixture.asyncSetUp()
        self.f=self.fixture.f;self.calls=0;self.allowed=True;self.paired=None;self.relay_calls=[]
        async def upstream(request):
            if request.url.path=='/auth/v1/user':return httpx.Response(200 if self.allowed else 401,json={'id':'fixture'})
            name=request.url.path.rsplit('/',1)[1];args=json.loads(request.content)
            if name=='website_figma_execution_source':
                if args!=self.fixture.binding:return httpx.Response(403,json={})
                source=await self.fixture.adapter.source()
                if self.paired:source['grant'].update(paired_target=self.paired,post_id=self.f.page['post_id'])
                return httpx.Response(200,json=source)
            if name=='website-private-draft':
                self.assertEqual(request.headers['X-Anka-Draft-Relay'],self.settings.paired_draft_relay_key)
                self.assertEqual(args['target'],self.paired)
                self.assertEqual(args['approval'],self.fixture.binding['p_approval'])
                self.relay_calls.append(args['operation'])
                return httpx.Response(200,json=await self.f.pipeline.receiver(args['operation'],args['command']))
            return httpx.Response(200,json=await self.f.pipeline.rpc(name,args))
        async def receiver(route,action,command):
            self.calls+=1
            return await self.f.pipeline.receiver(action,command)
        routes=[]
        class Server:
            def custom_route(self,path,methods):
                def register(fn):routes.append(Route(path,fn,methods=methods));return fn
                return register
        settings=SimpleNamespace(work_chat_origins=['https://app.fixture.test'],supabase_url='https://db.fixture.test',publishable_key='fixture-key',wordpress_routes=[dict(organization_id=self.f.scope['organization_id'],project_id=self.f.scope['project_id'],origin=self.f.origin,site_id=self.f.site,user='fixture',password='disposable')])
        self.settings=settings
        register_figma_website_http(Server(),settings,receiver,httpx.MockTransport(upstream))
        self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=Starlette(routes=routes)),base_url='https://broker.fixture.test')
        self.headers={'Origin':'https://app.fixture.test','Authorization':'Bearer synthetic-fixture'}
        b=self.fixture.binding
        self.body=dict(scope=self.f.scope,page_id=b['p_page'],version_id=b['p_version'],approval_id=b['p_approval'])

    async def asyncTearDown(self):await self.client.aclose()

    async def test_signed_in_prepare_save_retry_and_read(self):
        prepared=await self.client.post('/website-chat/figma-draft',headers=self.headers,json=dict(self.body,action='prepare'))
        self.assertEqual(prepared.status_code,200)
        command=dict(self.body,action='save',request_id=str(uuid4()),expected_version=prepared.json()['draft']['version'])
        first=await self.client.post('/website-chat/figma-draft',headers=self.headers,json=command)
        second=await self.client.post('/website-chat/figma-draft',headers=self.headers,json=command)
        self.assertEqual(first.status_code,200);self.assertEqual(first.json(),second.json())
        current=await self.client.post('/website-chat/figma-draft',headers=self.headers,json=dict(self.body,action='read'))
        self.assertEqual(current.json()['blocks'],first.json()['wordpress']['blocks']);self.assertEqual(self.f.writes,1)

    async def test_injected_content_bad_origin_and_anonymous_never_reach_receiver(self):
        for headers,body in [(self.headers,dict(self.body,action='prepare',blocks='untrusted')),({'Origin':'https://evil.fixture.test'},dict(self.body,action='prepare')),({'Origin':self.headers['Origin']},dict(self.body,action='prepare'))]:
            result=await self.client.post('/website-chat/figma-draft',headers=headers,json=body);self.assertEqual(result.status_code,403)
        self.assertEqual(self.calls,0)
        self.allowed=False
        result=await self.client.post('/website-chat/figma-draft',headers=self.headers,json=dict(self.body,action='prepare'))
        self.assertEqual(result.status_code,403);self.assertEqual(self.calls,0)

    async def test_paired_site_prepares_and_saves_without_a_configured_project_route(self):
        self.paired=str(uuid4());self.settings.wordpress_routes=[];self.settings.paired_draft_relay_key='a'*64
        prepared=await self.client.post('/website-chat/figma-draft',headers=self.headers,json=dict(self.body,action='prepare'))
        self.assertEqual(prepared.status_code,200)
        command=dict(self.body,action='save',request_id=str(uuid4()),expected_version=prepared.json()['draft']['version'])
        saved=await self.client.post('/website-chat/figma-draft',headers=self.headers,json=command)
        self.assertEqual(saved.status_code,200)
        self.assertEqual(saved.json()['wordpress']['status'],'draft')
        self.assertEqual(self.calls,0);self.assertIn('save',self.relay_calls)
