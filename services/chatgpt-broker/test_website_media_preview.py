"""Authenticated previews must use and verify the receiver's original file bytes."""
import base64
import hashlib
import unittest
from types import SimpleNamespace
from uuid import uuid4

import httpx2 as httpx
from starlette.applications import Starlette
from starlette.routing import Route

from website_media_http import register_website_media_http


class OriginalMediaPreview(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        ids=[str(uuid4()) for _ in range(5)]
        self.scope=dict(organization_id=ids[0],project_id=ids[1],card_kind='engagement_work_item',card_id=ids[2])
        self.wp='https://site.fixture.test'
        self.binding=dict(origin=self.wp,site_id=ids[3],card_id=ids[2])
        route=dict(organization_id=ids[0],project_id=ids[1],origin=self.wp,site_id=ids[3],user='fixture',password='fixture')
        self.raw=b'original PNG bytes with metadata'
        self.item=dict(attachment_id=79,url=self.wp+'/media/photo.png',checksum=hashlib.sha256(self.raw).hexdigest(),
                       mime_type='image/png',byte_length=len(self.raw),title='Reviewed photo',alt='Photo')
        self.wp_result=dict(scope=self.scope,origin=self.wp,site_id=ids[3],post_id=30)
        self.original=dict(self.wp_result,item=self.item,bytes_base64=base64.b64encode(self.raw).decode('ascii'))
        self.lookups=[]
        async def receiver(route,action,command):
            self.lookups.append(action)
            self.assertEqual(command['scope'],self.scope)
            if action=='read_media':
                return dict(self.wp_result,items=[self.item])
            self.assertEqual(command['checksum'],self.item['checksum'])
            return self.original
        async def upstream(request):
            self.assertEqual(str(request.url),'https://db.fixture.test/rest/v1/rpc/website_design_media_library_scope')
            return httpx.Response(200,json=self.binding)
        routes=[]
        class Server:
            def custom_route(self,path,methods):
                def register(handler):
                    routes.append(Route(path,handler,methods=methods))
                    return handler
                return register
        settings=SimpleNamespace(work_chat_origins=['https://app.fixture.test'],supabase_url='https://db.fixture.test',
                                 publishable_key='fixture',wordpress_routes=[route])
        register_website_media_http(Server(),settings,receiver,httpx.MockTransport(upstream))
        self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=Starlette(routes=routes)),base_url='https://broker.fixture.test')
        self.body=dict(scope=self.scope,page_id=ids[4],reply_id=str(uuid4()),checksum='a'*64,
                       action='preview',attachment_id=79,image_checksum=self.item['checksum'])
        self.headers={'Authorization':'Bearer fixture','Origin':'https://app.fixture.test'}

    async def asyncTearDown(self):
        await self.client.aclose()

    async def preview(self):
        return await self.client.post('/website-chat/media-library',json=self.body,headers=self.headers)

    async def test_returns_exact_original_without_public_fetch(self):
        response=await self.preview()
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.content,self.raw)
        self.assertEqual(response.headers['cache-control'],'no-store')
        self.assertEqual(self.lookups,['read_media','read_media_original'])

    async def test_altered_bytes_or_binding_are_denied(self):
        self.original['bytes_base64']=base64.b64encode(b'X'*len(self.raw)).decode('ascii')
        self.assertEqual((await self.preview()).status_code,400)
        self.original.update(post_id=99,bytes_base64=base64.b64encode(self.raw).decode('ascii'))
        self.assertEqual((await self.preview()).status_code,400)
