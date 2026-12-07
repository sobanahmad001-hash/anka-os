import hashlib
import unittest
from contextlib import asynccontextmanager
from datetime import datetime,timedelta,timezone
from types import SimpleNamespace
from uuid import uuid4

from website_draft_media import approved_original


class SignedOriginal(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.org,self.actor,self.job_id,self.operation=(str(uuid4()) for _ in range(4))
        self.body=b'a bounded synthetic original'
        self.sha=hashlib.sha256(self.body).hexdigest()
        self.scope={'organization_id':self.org,'project_id':str(uuid4())}
        self.pin={'output_id':self.job_id+':0','checksum':self.sha,'source_card_id':str(uuid4())}
        self.job={'id':self.job_id,'operation_key':self.operation,'request':{'organization_id':self.org}}
        self.origin='https://storage.example.test'
        self.url=f'{self.origin}/storage/v1/object/sign/design-generated-media/{self.org}/private/{self.actor}/media/{self.job_id}/0.jpg?token=test'
        self.output=dict(id=self.pin['output_id'],mime_type='image/jpeg',byte_length=len(self.body),extension='jpg',
                         checksum=self.sha,signed_url=self.url,expires_at=(datetime.now(timezone.utc)+timedelta(minutes=1)).isoformat())
        self.signed=dict(self.job,status='ready',outputs=[self.output])
        self.downloads=0

    async def rpc(self,method,args):
        self.assertEqual((method,args['p_card'],args['p_action']),('moodboard_image_command',self.pin['source_card_id'],'read'))
        return [dict(self.pin,approved_at='verified',job=self.job)]

    async def post(self,url,headers,json):
        self.assertEqual(url,self.origin+'/functions/v1/design-workshop')
        self.assertEqual(headers,{'Authorization':'Bearer owner-fixture'})
        return SimpleNamespace(status_code=200,content=b'fixture',json=lambda:{'data':self.signed})

    @asynccontextmanager
    async def stream(self,method,url,*,follow_redirects):
        self.assertEqual((method,url,follow_redirects),('GET',self.url,False))
        self.downloads+=1
        async def chunks():
            yield self.body
        yield SimpleNamespace(status_code=200,aiter_bytes=chunks)

    async def run_fetch(self):
        return await approved_original(self,SimpleNamespace(supabase_url=self.origin),{'Authorization':'Bearer owner-fixture'},
                                       self.rpc,self.actor,self.scope,self.pin)

    async def test_only_original_bytes_return(self):
        result=await self.run_fetch()
        self.assertEqual((result['byte_length'],result['checksum']),(len(self.body),self.sha))
        self.assertEqual(set(result),{'bytes_base64','mime_type','byte_length','checksum'})

    async def test_wrong_origin_or_private_actor_denied_before_download(self):
        for url in [self.url.replace(self.origin,'https://other.example.test'),self.url.replace(self.actor,str(uuid4()))]:
            self.output['signed_url']=url
            with self.assertRaisesRegex(ValueError,'scoped project storage'):
                await self.run_fetch()
        self.assertEqual(self.downloads,0)

    async def test_changed_bytes_length_and_expiry(self):
        self.body=b'X'*len(self.body)
        with self.assertRaisesRegex(ValueError,'bytes changed'):
            await self.run_fetch()
        self.output['byte_length']=1
        with self.assertRaisesRegex(ValueError,'size'):
            await self.run_fetch()
        self.output['expires_at']='2000-01-01T00:00:00+00:00'
        with self.assertRaisesRegex(ValueError,'Expired'):
            await self.run_fetch()
