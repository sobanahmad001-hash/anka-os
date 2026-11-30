import json
import unittest
from types import SimpleNamespace
import httpx2 as httpx
from starlette.applications import Starlette
from starlette.routing import Route
import test_wordpress_drafts as fixtures
from wordpress_drafts import digest
from work_chat_http import register_work_chat_http


class BrowserHttpIsolation(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.fixture = fixtures.DraftRecovery()
        await self.fixture.asyncSetUp()
        f = self.fixture
        self.authorized = True
        self.auth_calls = self.receiver_calls = 0
        async def upstream(request):
            if request.url.path == '/auth/v1/user':
                self.auth_calls += 1
                ok = self.authorized and request.headers.get('authorization') == 'Bearer synthetic-user-session'
                return httpx.Response(200 if ok else 401, json={'id':'fixture-user'} if ok else {})
            name = request.url.path.rsplit('/',1)[1]
            args = json.loads(request.content)
            if name == 'work_chat_wordpress_draft_scope':
                result = await f.pipeline.rpc('hybrid_wordpress_draft_scope', args)
                return httpx.Response(200, json=dict(result,target_environment='disposable'))
            return httpx.Response(200, json=await f.pipeline.rpc(name,args))
        async def receiver(route, action, command):
            self.receiver_calls += 1
            return await f.pipeline.receiver(action,command)
        routes=[]
        class Server:
            def custom_route(self,path,methods):
                def register(fn):
                    routes.append(Route(path,fn,methods=methods));return fn
                return register
        settings=SimpleNamespace(work_chat_origins=('https://preview.example.test',),
            supabase_url='https://auth.example.test',publishable_key='synthetic-public',
            wordpress_routes=[dict(organization_id=f.scope['organization_id'],project_id=f.scope['project_id'],
                origin=f.origin,site_id=f.site,user='fixture-agent',password='synthetic-only')])
        register_work_chat_http(Server(),settings,receiver,httpx.MockTransport(upstream))
        self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=Starlette(routes=routes)),base_url='https://broker.example.test')
        self.headers={'Origin':'https://preview.example.test','Authorization':'Bearer synthetic-user-session'}

    async def asyncTearDown(self):
        await self.client.aclose()

    async def test_verified_session_exact_approval_response_loss_retry(self):
        f=self.fixture
        read=await self.client.post('/work-chat/draft',headers=self.headers,json=dict(action='read',scope=f.scope))
        self.assertEqual(read.status_code,200)
        command=dict(zip(('request_id','expected_version','title','blocks','change_summary'),f.args[1:]))
        body=dict(action='save',scope=f.scope,command=command,approved_command_sha256=digest(dict(scope=f.scope,**command)))
        f.fail_receiver=True
        first=await self.client.post('/work-chat/draft',headers=self.headers,json=body)
        self.assertEqual(first.status_code,403)
        retry=await self.client.post('/work-chat/draft',headers=self.headers,json=body)
        self.assertEqual(retry.status_code,200)
        self.assertEqual(f.writes,1)
        self.assertEqual(len(f.work),1)
        self.authorized=False
        denied=await self.client.post('/work-chat/draft',headers=self.headers,json=body)
        self.assertEqual(denied.status_code,403)
        self.assertEqual(f.writes,1)

    async def test_origin_missing_token_and_untrusted_fields_never_reach_receiver(self):
        body=dict(action='read',scope=self.fixture.scope)
        for headers,payload in [({'Origin':'https://other.example.test'},body),
                                ({'Origin':self.headers['Origin']},body),
                                (self.headers,dict(body,receiver_url='https://other.example.test'))]:
            response=await self.client.post('/work-chat/draft',headers=headers,json=payload)
            self.assertEqual(response.status_code,403)
        self.assertEqual(self.receiver_calls,0)
        self.assertEqual(self.fixture.writes,0)


if __name__=='__main__':
    unittest.main()
