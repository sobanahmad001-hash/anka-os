import json
import unittest
from types import SimpleNamespace
from uuid import uuid4
import httpx2 as httpx
from starlette.applications import Starlette
from starlette.routing import Route
from test_website_design_drafts import source_fixture
import test_wordpress_drafts as fixtures
from website_design_http import register_website_design_http


class NativeDesignHttp(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.f=fixtures.DraftRecovery();await self.f.asyncSetUp()
        self.source,self.approval=source_fixture()
        scope=self.source['design']['scope']
        self.f.scope.update(organization_id=scope['organization_id'],project_id=scope['project_id'],card_id=scope['work_item_id'])
        self.allowed=True;self.receiver_calls=0
        async def upstream(request):
            if request.url.path=='/auth/v1/user':
                return httpx.Response(200 if self.allowed else 401,json={'id':'synthetic'})
            name=request.url.path.rsplit('/',1)[1];args=json.loads(request.content)
            if name=='read_website_design_draft':return httpx.Response(200,json=self.source)
            if name=='website_design_wordpress_scope':
                self.assertEqual(args['p_approval'],self.approval)
                result=await self.f.pipeline.rpc('hybrid_wordpress_draft_scope',{'p_project':scope['project_id']})
                return httpx.Response(200,json=dict(result,target_environment='approved_design'))
            return httpx.Response(200,json=await self.f.pipeline.rpc(name,args))
        async def receiver(route,action,command):
            self.receiver_calls+=1
            return await self.f.pipeline.receiver(action,command)
        routes=[]
        class Server:
            def custom_route(self,path,methods):
                def register(fn):routes.append(Route(path,fn,methods=methods));return fn
                return register
        settings=SimpleNamespace(work_chat_origins=['https://app.fixture.test'],supabase_url='https://auth.fixture.test',publishable_key='synthetic',wordpress_routes=[dict(organization_id=scope['organization_id'],project_id=scope['project_id'],origin=self.f.origin,site_id=self.f.site,user='fixture',password='synthetic')])
        register_website_design_http(Server(),settings,receiver,httpx.MockTransport(upstream))
        self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=Starlette(routes=routes)),base_url='https://broker.fixture.test')
        self.headers={'Origin':'https://app.fixture.test','Authorization':'Bearer synthetic'}
        self.body=dict(scope=self.f.scope,page_id=scope['page_id'],reply_id=self.source['reply_id'],approval_id=self.approval)

    async def asyncTearDown(self):await self.client.aclose()

    async def test_native_prepare_save_retry_and_reopen(self):
        r=await self.client.post('/website-chat/design-draft',headers=self.headers,json=dict(self.body,action='prepare'))
        self.assertEqual(r.status_code,200);prepared=r.json()
        command=dict(self.body,action='save',request_id=str(uuid4()),expected_version=prepared['draft']['version'])
        first=await self.client.post('/website-chat/design-draft',headers=self.headers,json=command)
        retry=await self.client.post('/website-chat/design-draft',headers=self.headers,json=command)
        self.assertEqual(first.status_code,200);self.assertEqual(first.json(),retry.json())
        current=await self.client.post('/website-chat/design-draft',headers=self.headers,json=dict(self.body,action='read'))
        self.assertEqual(current.json()['blocks'],prepared['blocks'])
        self.assertEqual((self.f.writes,len(self.f.work)),(1,1))

    async def test_untrusted_content_and_bad_origin_never_reach_receiver(self):
        for headers,body in [(self.headers,dict(self.body,action='prepare',blocks='injected')),
                             ({'Origin':'https://evil.fixture.test'},dict(self.body,action='prepare')),
                             ({'Origin':self.headers['Origin']},dict(self.body,action='prepare'))]:
            result=await self.client.post('/website-chat/design-draft',headers=headers,json=body)
            self.assertEqual(result.status_code,403)
        self.assertEqual(self.receiver_calls,0)
        self.allowed=False
        result=await self.client.post('/website-chat/design-draft',headers=self.headers,json=dict(self.body,action='prepare'))
        self.assertEqual(result.status_code,403);self.assertEqual(self.receiver_calls,0)
