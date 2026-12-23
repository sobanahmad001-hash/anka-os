import sys,unittest
from pathlib import Path
from uuid import uuid4
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'services/sales-email'))
from reach_worker import Reach

class FixtureReach(Reach):
    def __init__(self):
        super().__init__('fixture',str(uuid4()),'info@fixture.invalid','eq')
        self.segment,self.template,self.draft=[str(uuid4()) for _ in range(3)]
        self.calls=[]
        self.members=[{'email':'one@fixture.invalid','subscription_status':'subscribed'}]
    def request(self,method,path,body=None):
        self.calls.append((method,path,body))
        if path=='/segmentation/segments':return {'uuid':self.segment}
        if path=='/templates':return {'uuid':self.template}
        if path=='/campaigns':return {'uuid':self.draft}
        if method=='PATCH':
            return dict(uuid=self.draft,is_all_contacts=False,status='draft',template_uuid=self.template,sender_email=self.sender,subject='Fixture')
        if '/contacts?' in path:return {'data':self.members}
        if path.endswith('/send'):return {}
        return {'status':'publish'}

class Contract(unittest.TestCase):
    def setUp(self):
        self.api=FixtureReach()
        self.job=dict(sender=self.api.sender,title='Fixture',revision=2,subject='Fixture',body='Hello <team>',addresses=['one@fixture.invalid'])
    def test_html_template(self):
        design=dict(brand='A & B',headline='<News>',preheader='New',button='Explore',url='https://example.test/?a=1&b=2',color='#112233')
        self.job.update(newsletter=design,layout_revision=1,body='Hello <team>\n\n- One\n- Two')
        self.api.prepare(self.job)
        body=self.api.calls[1][2]['template_content']
        for expected in ('&lt;News&gt;', 'A &amp; B', 'Hello &lt;team&gt;', '<li ', 'href="https://example.test/?a=1&amp;b=2"'):
            self.assertIn(expected,body)
        self.api.calls.clear()
        design['url']='javascript:alert(1)'
        with self.assertRaises(ValueError):self.api.prepare(self.job)
        self.assertEqual(self.api.calls,[])
    def test_exact_template_and_segment(self):
        remote,members=self.api.prepare(self.job)
        self.assertEqual(members,self.job['addresses'])
        self.assertEqual(self.api.calls[0][2]['conditions'],[dict(attribute='email',operator='eq',value=members[0])])
        self.assertEqual(self.api.calls[1][2]['template_content'],'<div>Hello &lt;team&gt;</div>')
        self.assertEqual(self.api.calls[3][2],dict(all_contacts=False,segment_uuids=[self.api.segment]))
        self.api.send(remote)
        self.assertTrue(self.api.accepted(remote))
        self.assertEqual(sum(path.endswith('/send') for _,path,_ in self.api.calls),1)
    def test_mismatched_or_unsubscribed_audience(self):
        for members in ([],[{'email':'other@fixture.invalid','subscription_status':'subscribed'}],[{'email':'one@fixture.invalid','subscription_status':'unsubscribed'}]):
            self.api.members=members
            with self.assertRaises(ValueError):self.api.prepare(self.job)
        self.assertFalse(any(path.endswith('/send') for _,path,_ in self.api.calls))
if __name__=='__main__':unittest.main()
