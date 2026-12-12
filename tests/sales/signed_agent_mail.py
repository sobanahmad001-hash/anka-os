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


import importlib.util, pathlib, sys, tempfile, threading, ssl, imaplib, smtplib
from http.server import ThreadingHTTPServer
from email.message import EmailMessage
from email.parser import BytesParser
from email import policy as mime_policy
from datetime import timedelta
root=pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/'tests/sales'))
from mail_fixture import Fixture
spec=importlib.util.spec_from_file_location('mailbox_app',root/'api/sales-mailbox.py')
app=importlib.util.module_from_spec(spec);spec.loader.exec_module(app)
database=app.Database('http://localhost',admin)
database.auth_url=os.environ['AUTH_URL']+'/user'
database.rpc_url=os.environ['API_URL']+'/rpc/sales_mail_transport'
addresses=['avery@fixture.invalid','blair@fixture.invalid']
secrets=[str(uuid.uuid4()),str(uuid.uuid4())]
with tempfile.TemporaryDirectory() as directory:
    cert=directory+'/cert.pem';key=directory+'/key.pem'
    subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    fixture=Fixture(cert,key,dict(zip(addresses,secrets)))
    class LocalTransport(app.Hostinger):
        def smtp(self):return smtplib.SMTP_SSL('localhost',fixture.smtp_port,context=fixture.ca,timeout=5)
        def imap(self):return imaplib.IMAP4_SSL('localhost',fixture.imap_port,ssl_context=fixture.ca,timeout=5)
    service=app.Mailbox(database,LocalTransport(),True,True,['fixture.invalid'])
    class Serve(app.handler):
        application=staticmethod(lambda:service)
    server=ThreadingHTTPServer(('127.0.0.1',0),Serve)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    os.environ['MAIL_URL']='http://127.0.0.1:'+str(server.server_port)
    def mail(i,action,**args):return request('MAIL_URL','/api/sales-mailbox',tokens[i],dict(action=action,**args))
    def denied(f):
        try:f()
        except RuntimeError:return
        raise AssertionError('Unexpected access or delivery')
    try:
        contacts=[]
        peer='customer@fixture.invalid'
        for i in (0,1):
            assert mail(i,'status')['connected']==False
            assert mail(i,'connect',address=addresses[i],password=secrets[i])['connected']
            assert mail(i,'status')['address']==addresses[i]
            details={'email':peer if i==0 else 'second@fixture.invalid'}
            contacts.append(api(i,'/sales_records?select=id',dict(organization_id=org,kind='contact',name='Mail fixture',details=details))[0]['id'])
        denied(lambda:mail(2,'status'))
        denied(lambda:mail(1,'list',contact=contacts[0]))
        denied(lambda:mail(0,'connect',address=addresses[1],password=secrets[1]))
        args=dict(contact=contacts[0],request=str(uuid.uuid4()),subject='Fixture introduction',body='Hello from the fixture')
        denied(lambda:mail(0,'send',**args,to=['one@example.invalid','two@example.invalid']))
        denied(lambda:mail(0,'send',**dict(args,contact=contacts)))
        assert mail(0,'send',**args)['state']=='accepted'
        assert mail(0,'send',**args)['duplicate']
        assert len(fixture.sent)==1
        sent=BytesParser(policy=mime_policy.default).parsebytes(fixture.sent[0][2])
        assert sent['From']==addresses[0] and sent['To']==peer
        inbound=EmailMessage();inbound['From']=peer;inbound['To']=addresses[0];inbound['Subject']='Re: Fixture introduction';inbound['Message-ID']='<reply@fixture.invalid>';inbound['In-Reply-To']=sent['Message-ID'];inbound.set_content('Please call tomorrow.')
        fixture.messages[addresses[0]].append((datetime.now(timezone.utc),inbound.as_bytes()))
        synced=mail(0,'sync',contact=contacts[0])
        assert synced['received']==1,synced
        assert mail(0,'sync',contact=contacts[0])['received']==0
        messages=mail(0,'list',contact=contacts[0])
        assert len(messages)==2 and len({m['thread'] for m in messages})==1
        received=next(m for m in messages if m['direction']=='in')
        assert 'Please call tomorrow' in received['body']
        reply=dict(contact=contacts[0],request=str(uuid.uuid4()),subject='Re: Fixture introduction',body='Confirmed.',parent=received['id'])
        assert mail(0,'send',**reply)['state']=='accepted'
        delivered=BytesParser(policy=mime_policy.default).parsebytes(fixture.sent[-1][2])
        assert delivered['In-Reply-To']==inbound['Message-ID'] and delivered['References']==inbound['Message-ID']
        assert len(api(0,'/sales_activities'))==3 and api(1,'/sales_activities')==[]
        assert mail(1,'list',contact=contacts[1])==[]
        denied(lambda:mail(1,'send',**dict(reply,contact=contacts[1],request=str(uuid.uuid4()))))
        own=dict(args,contact=contacts[1],request=str(uuid.uuid4()))
        assert mail(1,'send',**own)['state']=='accepted' and fixture.sent[-1][0]==addresses[1]
        fixture.passwords[addresses[1]]='changed-secret'
        assert mail(1,'send',**dict(own,request=str(uuid.uuid4()),body='New fixture'))['state']=='rejected'
        assert mail(1,'status')['reconnect']==True
        assert mail(1,'connect',address=addresses[1],password='changed-secret')['connected']
        assert not mail(1,'status')['reconnect']
        actual_send=service.transport.send
        service.transport.send=lambda *_: (_ for _ in ()).throw(TimeoutError())
        uncertain=dict(own,request=str(uuid.uuid4()),body='Uncertain fixture')
        assert mail(1,'send',**uncertain)['state']=='unknown'
        assert mail(1,'send',**uncertain)['duplicate']
        denied(lambda:mail(1,'send',**dict(uncertain,request=str(uuid.uuid4())))
        )
        service.transport.send=actual_send
        service.delivery=False
        denied(lambda:mail(0,'send',**dict(args,request=str(uuid.uuid4()))))
        assert sql('select count(*) from sales_private.agent_mail')=='6'
        print('PASS two individual SSL mailboxes, verified signed-in users, actor/contact isolation, single recipient, send-once, reconnect, inbound reply sync, thread headers, timeline, unknown outcome and disabled delivery.')
    finally:
        server.shutdown();server.server_close();fixture.close()
