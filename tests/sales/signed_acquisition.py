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
    raise RuntimeError('Disposable local Sales test stack required')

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
batch=uid()
def prospect(n,**fields):
    d=dict(company='Fixture '+str(n),city='Austin',industry='HVAC',main_phone='+1512555'+str(n).zfill(4),source_url='https://example.invalid/municipal',source='Permit',source_date='2026-01-01',website='https://fixture'+str(n)+'.invalid')
    return dict(d,**fields)
rows=[prospect(n) for n in range(1,13)]
rows[7]['city']='Dallas'
rows[8]['industry']='U.S. Real Estate'
rows[9]['review_group']='Hold'
rows[10]['hold_reason']='Branch mismatch'
rows[11]['do_not_call']='true'
def act(action,items,key=None):
    return rpc(2,'sales_prospect_action',request_id=key or uid(),action=action,items=items,label='Synthetic Austin')
act('import',rows,batch)
prospects=rpc(2,'sales_prospect_list',batch_id=batch)
approve=[dict(id=r['id'],revision=r['revision']) for r in prospects if r['state']=='review' and r['person']['company']!='Fixture 7']
act('approve',approve)
policy=dict(enabled=True,batch_id=batch,sector='HVAC',city='Austin',timezone='America/Chicago',weekdays=list(range(1,8)),normal_limit=2,interest_threshold=1,reduced_limit=0)
def config(agent,**change):
    rpc(2,'sales_acquisition_configure',agent=agent,policy=dict(policy,**change))
deny(lambda:rpc(0,'sales_acquisition_configure',agent=one,policy=policy))
deny(lambda:rpc(1,'sales_acquisition_team'))
deny(lambda:rpc(2,'sales_acquisition_claim',quantity=1,request_id=uid()))
assert claim(0,5)['claimed']==0
for a in (one,two): config(a)
# Include archived contacts and late-arriving duplicates introduced since pool approval.
for n in (5,6):
    phone=rows[n-1]['main_phone']
    sql(f"insert into sales_records(organization_id,kind,name,owner_id,details,archived) values('{org}','contact','Previous','{two}',jsonb_build_object('phone','{phone}'),{str(n==5).lower()});")
req=uid()
with ThreadPoolExecutor(3) as pool:
    f=[pool.submit(claim,i,2,k) for i,k in ((0,req),(0,req),(1,uid()))]
    results=[v.result() for v in f]
assert all(r['claimed']==2 for r in results),results
assert claim(0,2,req)==results[0]
deny(lambda:claim(1,2,req))
deny(lambda:claim(0,1,req))
assert claim(0,1)['claimed']==0
def status():return rpc(0,'sales_acquisition_status')
assert status()['remaining']==0 and status()['claimed']==2
queue=rpc(0,'sales_acquisition_web_queue')
assert len(queue)==2 and not set(queue)&set(rpc(1,'sales_acquisition_web_queue'))
assert len(api(0,'/sales_tasks'))==2
lead=api(0,'/sales_records?kind=eq.contact')[0]
assert lead['id'] in queue and lead['details']['prospect_sources'] and lead['details']['brief']
assert api(1,'/sales_records?id=eq.'+lead['id'])==[]
assert any(r['id']==lead['id'] for r in api(2,'/sales_records?kind=eq.contact'))
config(one,normal_limit=50)
assert claim(0,50)['claimed']==0
now=datetime.now(timezone.utc).isoformat()
entry=uid()
api(0,'/rpc/sales_log_entry',dict(entry_id=entry,target=lead['id'],entry_kind='Note',happened=now,body='Interested',metadata={'outcome':'Interested'},next_title='Follow up',next_due=now))
assert status()['interested']==1 and status()['remaining']==0
sql(f"update sales_tasks set completed_at=now() where record_id='{lead['id']}';")
assert status()['remaining']==48
today=int(sql("select extract(isodow from now() at time zone 'America/Chicago')::int"))
config(one,normal_limit=50,weekdays=[today%7+1])
assert status()['allowance']==0
config(one,enabled=False)
assert not status()['enabled']
large=uid()
act('import',[prospect(n) for n in range(101,154)],large)
fresh=rpc(2,'sales_prospect_list',batch_id=large)
act('approve',[dict(id=r['id'],revision=r['revision']) for r in fresh])
config(one,batch_id=large,normal_limit=50,interest_threshold=20,reduced_limit=10)
assert claim(0,47)['claimed']==47 and status()['remaining']==1
assert claim(0,2)['claimed']==1 and status()['remaining']==0
sql(f"update sales_private.acquisition_grants set granted_at=now()-interval '2 days' where agent_id='{one}';")
contacts=api(0,'/sales_records?kind=eq.contact&order=created_at.desc&limit=20')
assert status()['remaining']==50
for i,contact in enumerate(contacts):
    api(0,'/rpc/sales_log_entry',dict(entry_id=uid(),target=contact['id'],entry_kind='Note',happened=now,body='Interested',metadata={'outcome':'Interested'},next_title='Follow up',next_due=now))
    if i==18: assert status()['remaining']==50 and status()['interested']==19
assert status()['remaining']==10 and status()['interested']==20
sql(f"update sales_tasks set completed_at=now() where record_id='{contacts[0]['id']}' and title='Follow up';")
assert status()['remaining']==50 and status()['interested']==19
extra=contacts[0]['id']
api(0,'/rpc/sales_log_entry',dict(entry_id=uid(),target=extra,entry_kind='Note',happened=datetime.now(timezone.utc).isoformat(),body='Not interested',metadata={'outcome':'Not interested'},next_title=None,next_due=None))
api(0,'/rpc/sales_log_entry',dict(entry_id=uid(),target=extra,entry_kind='Note',happened=datetime.now(timezone.utc).isoformat(),body='Callback requested',metadata={'outcome':'Callback requested'},next_title='Routine callback',next_due=now))
assert status()['interested']==19
def update_contact(contact,change):
    sql(f"update sales_records set {change} where id='{contact}';")
update_contact(contacts[1]['id'],"details=details||jsonb_build_object('do_not_contact',true)")
assert status()['interested']==18
update_contact(contacts[2]['id'],f"owner_id='{two}'")
assert status()['interested']==17
print('PASS routine callback, suppression, completed follow-up and reassigned record are excluded.')
print('PASS 49/50 daily grant boundary, next day, 19/20 active follow-ups and recovery with initial call task still open.')
print('PASS manager plus two signed-in agents; concurrent and replayed claims; roles, city, industry, held, suppressed, archived, duplicate, source evidence, private queues, interested follow-ups, weekdays, pause and allowance accounting.')
