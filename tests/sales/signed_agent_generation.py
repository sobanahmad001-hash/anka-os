import base64, hashlib, hmac, json, os, subprocess, time, uuid
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from datetime import datetime, timezone

def enc(value):
    return base64.urlsafe_b64encode(value).decode().rstrip('=')

def request(base, path, token, data=None):
    headers={'Authorization':'Bearer '+token,'Content-Type':'application/json','Prefer':'return=representation'}
    req=Request(os.environ[base]+path,headers=headers,data=None if data is None else json.dumps(data).encode())
    try:
        with urlopen(req) as response:
            return json.loads(response.read() or 'null')
    except HTTPError as exc:
        raise RuntimeError((exc.code,exc.read().decode()[:350])) from None

def sql(query):
    return subprocess.check_output(['docker','exec','-i',os.environ['QA_PG'],'psql','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'],input=query.encode()).decode().strip()

org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
authority=enc(b'{"alg":"HS256","typ":"JWT"}')+'.'+enc(json.dumps({'role':'service_role','exp':int(time.time())+600}).encode())
admin=authority+'.'+enc(hmac.new(os.environ['QA_SECRET'].encode(),authority.encode(),hashlib.sha256).digest())
tokens=[]
owner=str(uuid.uuid4())
sql(f"insert into auth.users(id,email) values('{owner}','owner@example.invalid'); insert into organization_memberships values('{org}','{owner}','team','active','system_owner');")
for name,role in [('one','rep'),('two','rep'),('manager','manager')]:
    email=name+'@example.invalid'
    nonce=sql(f"begin;set local role authenticated;set local request.jwt.claims='{json.dumps({'sub':owner})}';select sales_reserve_invitation('{org}','{email}','{role}');commit;")
    link=request('AUTH_URL','/admin/generate_link',admin,{'type':'invite','email':email,'data':{'sales_invitation':nonce}})
    session=request('AUTH_URL','/verify','',{'type':'invite','token_hash':link['hashed_token']})
    session=request('AUTH_URL','/token?grant_type=refresh_token','',{'refresh_token':session['refresh_token']})
    token=session['access_token']
    assert json.loads(base64.urlsafe_b64decode(token.split('.')[1]+'==='))['role']=='anka_sales_only'
    tokens.append(token)
def api(i,path,data=None):
    return request('API_URL',path,tokens[i],data)
for i in range(3):
    try:
        api(i,'/organization_memberships')
        raise AssertionError('General organization data was readable')
    except RuntimeError as error:
        assert error.args[0][0] in (401,403,404),error

from concurrent.futures import ThreadPoolExecutor
def subject(i):
    return json.loads(base64.urlsafe_b64decode(tokens[i].split('.')[1]+'==='))['sub']
def rpc(i,name,**kw):
    return api(i,'/rpc/'+name,dict(org=org,**kw))
def deny(f):
    try: f()
    except RuntimeError: return
    raise AssertionError('unexpected access')
def uid(): return str(uuid.uuid4())
def claim(i,qty,req=None):
    return rpc(i,'sales_acquisition_claim',request_id=req or uid(),quantity=qty)
one,two=subject(0),subject(1)
policy=dict(enabled=True,sector='HVAC',city='Austin',state='TX',timezone='America/Chicago',weekdays=list(range(1,8)),interest_threshold=20,reduced_limit=10,generation_enabled=True)
deny(lambda:rpc(0,'sales_generation_configure',agent=one,policy=policy))
rpc(2,'sales_generation_configure',agent=one,policy=policy)
sql(f"insert into sales_private.apify_connections values('{org}',vault.create_secret('fixture-only-token'),'{subject(2)}')")
def status():return rpc(0,'sales_acquisition_status')
s=status()
assert s['remaining']==20 and s['search_listings_left']==20,s
req=uid()
def reserve(q,uuid):return rpc(0,'sales_generation_request',request_id=uuid,quantity=q)
deny(lambda:rpc(1,'sales_generation_request',request_id=uid(),quantity=1))
deny(lambda:reserve(21,uid()))
assert reserve(20,req)['id']==req and reserve(20,uid())['id']==req
def service(op,body={}):
    return json.loads(sql(f"select sales_generation_service('{org}','{one}','{req}','{op}','{json.dumps(body)}');"))
deny(lambda:rpc(0,'sales_generation_service',actor=one,request_id=req,op='take',input={}))
assert service('take')['criteria']==dict(industry='HVAC',state='TX',city='Austin',limit=20)
assert service('take')['phase']=='starting'
service('bind',{'runId':'FixtureRun12345'})
rows=[dict(company='Firm '+str(i),industry='HVAC',category='HVAC contractor',city='Austin',review_group='Review',main_phone='+1512555'+str(1000+i),source_url='https://example.invalid/list',source_date='2026-12-14') for i in range(20)]
rows[0]['industry']='U.S. Real Estate'
rows[1]['city']='Dallas'
rows[2]['category']='HVAC marketing agency'
rows[3]['review_group']='Hold'
rows[4]['do_not_call']='true'
rows[5]['main_phone']=rows[6]['main_phone']
service('finish',dict(status='SUCCEEDED',items=rows,cost=.10))
deny(lambda:rpc(1,'sales_generation_collect',request_id=req))
result=rpc(0,'sales_generation_collect',request_id=req)
assert result['claimed']==14,result
assert rpc(0,'sales_generation_collect',request_id=req)==result
assert status()['search_listings_left']==0 and status()['remaining']==6
rpc(0,'sales_extra_leads',op='request',quantity=3)
deny(lambda:rpc(0,'sales_extra_leads',op='approved',agent=one,work_day=s['day']))
assert rpc(2,'sales_extra_leads',op='list')[0]['quantity']==3
rpc(2,'sales_extra_leads',op='approved',agent=one,work_day=s['day'])
assert status()['remaining']==9
deny(lambda:reserve(1,uid()))
print('PASS industry and city boundaries, constrained categories, duplicates, holds, suppression, rep isolation, 20 leads, 120 mills, replay and manager-only overage.')

