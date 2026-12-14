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

from urllib.parse import urlsplit
import re
if any(urlsplit(os.environ[k]).hostname not in ('127.0.0.1','localhost') for k in ('API_URL','AUTH_URL')) or not re.fullmatch(r'anka-sales-517-[0-9]+-db',os.environ['QA_PG']):
    raise RuntimeError('A disposable local Sales test stack is required')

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
from pathlib import Path
from datetime import timedelta
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'services/sales-email'))
import reach_worker as worker
def uid():return str(uuid.uuid4())
def jwt(user):
    head=enc(b'{"alg":"HS256","typ":"JWT"}')+'.'+enc(json.dumps({'sub':user,'role':'authenticated','exp':int(time.time())+600}).encode())
    return head+'.'+enc(hmac.new(os.environ['QA_SECRET'].encode(),head.encode(),hashlib.sha256).digest())
project=uid();wrong_org=uid();a_user=uid()
sql(f"insert into projects values('{project}','{org}','Fixture project',null);insert into organizations values('{wrong_org}');insert into auth.users(id,email) values('{a_user}','admin@example.invalid');insert into organization_memberships values('{org}','{a_user}','team','active','operations_admin');")
tokens.extend([jwt(owner),jwt(a_user)])
def command(op,data=None,who=2,target=org):
    return api(who,'/rpc/sales_email_campaign',{'org':target,'op':op,'input':data or {}})
def deny(f):
    try:f()
    except RuntimeError:return
    raise AssertionError('Unexpected access')
for actor in (0,1):
    for op in ('dashboard','consent','unsubscribe','save','approve','schedule','cancel'):
        deny(lambda:command(op,who=actor))
    assert command('calendar',{'project':project},who=actor)==[]
    deny(lambda:api(actor,'/rpc/sales_reach_worker',{'org':org,'op':'claim','tick':datetime.now(timezone.utc).isoformat()}))
for actor in (2,3,4):
    assert command('dashboard',who=actor)['projects'][0]['id']==project
    deny(lambda:command('dashboard',who=actor,target=wrong_org))
    assert command('calendar',{'project':project},who=actor,target=wrong_org)==[]
now=datetime.now(timezone.utc)
day=now+timedelta(days=1)
while day.weekday()>4: day+=timedelta(days=1)
day=day.replace(hour=16,minute=0,second=0,microsecond=0)
def when(delta):return (day+timedelta(minutes=delta)).replace(tzinfo=None).isoformat()
for i in range(3):
    command('consent',dict(address=f'qa{i}@fixture.invalid',evidence='Disposable permission record '+str(i),consent_at=(now-timedelta(days=1)).isoformat()),who=i+2)
people=command('dashboard')['people']
def saved(addresses,actor):
    cid=uid();draft=dict(id=cid,revision=0,title='Fixture campaign',project=project,subject='Fixture subject',body='Approved fixture text',sender='info@fixture.invalid',audience=addresses)
    command('save',draft,who=actor)
    return cid
def transition(op,cid,**kw):
    return command(op,dict(id=cid,revision=1,**kw))
cid=saved([people[0]['id']],3)
transition('approve',cid)
transition('schedule',cid,local_time=when(3),zone='UTC')
transition('schedule',cid,local_time=when(0),zone='UTC')
cal=command('calendar',{'project':project})
assert len(cal)==1 and cal[0]['id']==cid and cal[0]['zone']=='UTC'
assert command('calendar',{'project':project},who=0)==[]
store=worker.Store('http://localhost',admin,org)
store.url=os.environ['API_URL']+'/rpc/sales_reach_worker'
class Provider:
    def __init__(self):self.sent=[];self.fault=False;self.confirmed=False;self.hook=None
    def prepare(self,job):
        if self.hook:self.hook(job);self.hook=None
        assert job['revision']==1 and job['body']=='Approved fixture text'
        return uid(),job['addresses']
    def send(self,remote):
        self.sent.append(remote)
        if self.fault:raise TimeoutError()
    def accepted(self,remote):return self.confirmed
provider=Provider()
def step(offset=0):return worker.step(store,provider,lambda:day+timedelta(minutes=offset))
assert step(-1)=='idle'
with ThreadPoolExecutor(2) as pool:
    outcomes=list(pool.map(lambda _:step(),range(2)))
assert sorted(outcomes)==['accepted','idle'] and len(provider.sent)==1
assert step()=='idle'
cancelled=saved([people[1]['id']],4);transition('approve',cancelled);transition('schedule',cancelled,local_time=when(0),zone='UTC')
provider.hook=lambda job:transition('cancel',cancelled)
assert step()=='inactive' and len(provider.sent)==1
late=saved([people[1]['id']],2);transition('approve',late);transition('schedule',late,local_time=when(0),zone='UTC')
provider.hook=lambda job:command('unsubscribe',{'person':people[1]['id']})
assert step()=='blocked' and len(provider.sent)==1
uncertain=saved([people[2]['id']],2);transition('approve',uncertain);transition('schedule',uncertain,local_time=when(0),zone='UTC')
provider.fault=True
assert step()=='unknown' and len(provider.sent)==2
assert step(4)=='idle' and len(provider.sent)==2
provider.confirmed=True
assert step(5)=='idle' and len(provider.sent)==2
campaigns=command('dashboard')['campaigns']
assert next(c for c in campaigns if c['id']==uncertain)['state']=='accepted'
assert len(command('calendar',{'project':project}))==4
assert sql('select count(*) from sales_private.reach_approvals')=='4'
assert sql('select count(*) from sales_private.reach_dispatches')=='2'
# Simulate remaining Anka allowance on the same day, including unresolved reservations.
sql(f"update sales_private.reach_dispatches set addresses=array(select 'limit'||g||'@fixture.invalid' from generate_series(1,499) g) where campaign_id='{cid}';")
limited=saved([people[0]['id']],2);transition('approve',limited);transition('schedule',limited,local_time=when(0),zone='UTC')
assert step()=='blocked' and len(provider.sent)==2
# A marketing unsubscribe cannot be cleared by importing consent again.
command('consent',dict(address=people[1]['address'],evidence='Second synthetic intake',consent_at=(now-timedelta(days=1)).isoformat()))
deny(lambda:saved([people[1]['id']],3))
print('PASS daily cap, held reservations and repeated consent intake.')
print('PASS manager, admin and owner campaigns; rep and cross-organization API/calendar denials; consent preview, approval, reschedule, browser-closed dispatch, concurrent workers, cancel during preparation, late unsubscribe, unknown acknowledgement and read-only reconciliation.')
