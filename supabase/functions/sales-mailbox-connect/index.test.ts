import {verifyHostinger} from './hostinger.ts'
import {submit,inbox} from './delivery.ts'
import {createHandler} from './index.ts'

function assert(value:unknown,reason='Assertion failed'):asserts value {
  if(!value)throw new Error(reason)
}

const address='rep@ankasphere.com',password='fixture "synth\\etic"'
const identity='00000000-0000-4000-8000-000000000001'
function post(action:string,extra:Record<string,unknown>={},claims:Record<string,string>={role:'anka_sales_only'}) {
  return new Request('http://localhost/edge',{method:'POST',headers:{Authorization:'Bearer e30.'+btoa(JSON.stringify(claims))+'.fixture'},
    body:JSON.stringify({action,...extra})})
}

Deno.test('TLS SMTP and IMAP authentication plus persisted status readback',async()=>{
  // Generate a one-use certificate exclusively for the local test listeners.
  const args=['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1','-addext','basicConstraints=critical,CA:FALSE',
    '-addext','extendedKeyUsage=serverAuth','-keyout','-','-out','-']
  const win=Deno.build.os==='windows'
  const command=new Deno.Command(win?'wsl':'openssl',{args:win?['-d','Anka-Ubuntu','--','openssl',...args]:args})
  const output=await command.output()
  assert(output.success,'Test certificate generation failed')
  const pem=new TextDecoder().decode(output.stdout)
  const cert=pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)?.[0]
  const key=pem.match(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/)?.[0]
  assert(key&&cert)
  const smtp=Deno.listenTls({hostname:'127.0.0.1',port:0,cert,key})
  const imap=Deno.listenTls({hostname:'127.0.0.1',port:0,cert,key})
  let verified=0,stored:Record<string,unknown>={}
  const encoder=new TextEncoder()
  const login=btoa('\0'+address+'\0'+password)
  async function conversation(listener:Deno.TlsListener,imapMode:boolean) {
    const conn=await listener.accept()
    async function say(line:string){await conn.write(encoder.encode(line+'\r\n'))}
    async function expect(wanted:string){
      let line='';const byte=new Uint8Array(1)
      while(!line.endsWith('\r\n')){assert(await conn.read(byte)===1,'Early disconnect');line+=String.fromCharCode(byte[0])}
      assert(line===wanted+'\r\n','Unexpected protocol command')
    }
    try{
      if(imapMode){
        await say('* OK fixture')
        await expect('A1 LOGIN "'+address+'" "fixture \\"synth\\\\etic\\""')
        await say('A1 OK authenticated')
        await expect('A2 EXAMINE INBOX')
        await say('* 0 EXISTS');await say('A2 OK [READ-ONLY] selected')
      }else{
        await say('220 fixture ready')
        await expect('EHLO ankasphere.com')
        await say('250-fixture');await say('250 AUTH PLAIN')
        await expect('AUTH PLAIN '+login)
        await say('235 2.7.0 verified')
      }
      verified++
    }finally{conn.close()}
  }
  const handle=createHandler(()=>({
    user:async()=>identity,
    call:async (actor,op,payload)=>{
      assert(actor===identity)
      if(op==='status')return stored
      assert(op==='connect'&&verified===2&&payload.password===password)
      stored={connected:true,address:payload.address}
      return stored
    },
    verify:(a,p)=>verifyHostinger(a,p,options=>{
      const outbound=options.hostname==='smtp.hostinger.com'&&options.port===465
      assert(outbound||options.hostname==='imap.hostinger.com'&&options.port===993)
      return Deno.connectTls({hostname:'127.0.0.1',port:outbound?smtp.addr.port:imap.addr.port,caCerts:[cert]})
    })
  }))
  try{
    const [result]=await Promise.all([handle(post('connect',{address,password})),conversation(smtp,false),conversation(imap,true)])
    assert(result.ok&&verified===2)
    const output=await result.json()
    assert(output.connected&&output.address===address&&output.password===undefined)
    const status=await (await handle(post('status'))).json()
    assert(status.connected&&status.address===address&&status.delivery===false&&status.can_sync===false)
  }finally{smtp.close();imap.close()}
})

Deno.test('role, address, failed auth, and assignment guards precede transport and secret storage',async()=>{
  let rep=false,checks=0,writes=0,calls=0
  const handle=createHandler(()=>({
    user:async bearer=>{assert(bearer.startsWith('Bearer '));calls++;return identity},
    call:async (_actor,op,payload)=>{
      if(op==='status'){if(!rep)throw new Error('Denied');return {}}
      if(op==='list'){assert(payload.contact===identity);return []}
      writes++;return {}
    },
    verify:async()=>{checks++;throw new Error('simulated provider rejection')}
  }))
  assert(!(await handle(post('connect',{address,password}))).ok)
  assert(checks===0&&writes===0)
  rep=true
  assert((await handle(post('connect',{address:'someone@example.org',password}))).status===400)
  assert((await handle(post('connect',{address,password:'bad\r\nline'}))).status===400)
  assert((await handle(post('connect',{address,password,hostname:'example.org'}))).status===400)
  assert((await handle(post('connect',{address,password},{role:'authenticated'}))).status===403)
  assert((await handle(post('connect',{address,password},{role:'anka_sales_only',client_id:'oauth'}))).status===403)
  assert(checks===0&&writes===0)
  const rejection=await handle(post('connect',{address,password}))
  assert(rejection.status===422&&!(await rejection.text()).includes(password))
  assert(Number(checks)===1&&writes===0)
  assert((await handle(post('list',{contact:identity}))).ok)
  assert((await handle(post('send',{contact:identity}))).status===400)
  assert((await handle(post('sync',{contact:identity}))).status===400)
  assert(calls>0)
})

Deno.test('only the failing step is disclosed and a failed mailbox check is never stored',async()=>{
  const ok='220 Ready\r\n250 AUTH PLAIN\r\n235 Accepted\r\n'
  const cases=[
    ['', '', 'secure connection to Hostinger outgoing'],
    ['220 Ready\r\n250 AUTH PLAIN\r\n535 sensitive diagnostic\r\n','','declined outgoing sign-in'],
    ['220 Ready\r\n250 AUTH PLAIN\r\n454 temporary\r\n','','did not confirm outgoing sign-in'],
    [ok,'','could not connect securely to Hostinger incoming'],
    [ok,'* OK Ready\r\nA1 NO [AUTHENTICATIONFAILED] sensitive diagnostic\r\n','declined incoming sign-in'],
    [ok,'* OK Ready\r\nA1 OK Accepted\r\nA2 NO Unavailable\r\n','Both sign-ins passed']
  ]
  for(const [outbound,inbound,message] of cases){
    let stored=false
    const handler=createHandler(()=>({
      user:async()=>identity,
      call:async(_actor,op)=>{if(op!=='status')stored=true;return {}},
      verify:(a,p)=>verifyHostinger(a,p,async options=>{
        const response=options.port===465?outbound:inbound
        if(!response)throw new Error('sensitive diagnostic')
        let fresh=true
        return {
          async read(buf:Uint8Array){
            if(!fresh)return null
            fresh=false
            return new TextEncoder().encodeInto(response,buf).written
          },
          async write(buf:Uint8Array){return buf.length},
          close(){}
        }
      })
    }))
    const res=await handler(post('connect',{address,password}))
    const body=await res.json()
    assert(res.status===422&&!stored&&body.error.includes(message),message)
    assert(!body.error.includes(address)&&!body.error.includes(password)&&!body.error.includes('sensitive diagnostic'))
  }
})

const peer='lead@example.org',contact='00000000-0000-4000-8000-000000000002'
const request='00000000-0000-4000-8000-000000000003'
const envelope={sender:address,recipient:peer,password,version:'fixture',subject:'Hello 世界',message_id:'<test@ankasphere.com>',
  connected_at:'2026-12-01T00:00:00Z',last_uid:0,reply_to:'<original@example.org>'}
function socket(script:string){
  const input=new TextEncoder().encode(script)
  let offset=0
  const writes:string[]=[]
  return {writes,dial:async()=>({
    async read(buf:Uint8Array){
      const chunk=input.slice(offset,offset+17)
      if(!chunk.length)return null
      buf.set(chunk);offset+=chunk.length;return chunk.length
    },
    async write(buf:Uint8Array){writes.push(new TextDecoder().decode(buf));return buf.length},
    close(){}
  })}
}
Deno.test('one SMTP envelope, threaded reply, encoded body and ambiguous final response',async()=>{
  const script='220 Ready\r\n250 AUTH PLAIN\r\n235 Accepted\r\n250 OK\r\n250 OK\r\n354 Continue\r\n'
  const fixture=socket(script+'250 queued\r\n')
  const result=await submit(envelope,'one\r\n.\r\ntwo',fixture.dial)
  assert(result.state==='accepted')
  assert(fixture.writes.filter(l=>l.startsWith('RCPT TO:')).join('')==='RCPT TO:<'+peer+'>\r\n')
  const data=fixture.writes.at(-1)||''
  assert(data.startsWith('From: '+address+'\r\n'))
  assert(data.includes('In-Reply-To: <original@example.org>')&&data.includes(btoa('one\r\n.\r\ntwo')))
  assert((await submit(envelope,'mail',socket(script).dial)).state==='unknown')
  assert((await submit(envelope,'mail',socket(script+'550 fail\r\n').dial)).state==='rejected')
})
Deno.test('read-only sync filters unrelated mail and preserves message IDs, text and checkpoint',async()=>{
  const source='From: '+peer+'\r\nTo: '+address+'\r\nMessage-ID: <reply@example.org>\r\nIn-Reply-To: '+envelope.message_id+
    '\r\nSubject: Test\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHello café\r\nM0 OK spoof\r\n'
  const fetch=(n:number,body:string)=>'* 1 FETCH (UID '+(n+1)+' INTERNALDATE "16-Dec-2026 10:00:00 +0000" BODY[]<0> {'+
    new TextEncoder().encode(body).length+'}\r\n'+body+')\r\nM'+n+' OK done\r\n'
  const fixture=socket('* OK ready\r\nA1 OK authenticated\r\n* OK [UIDVALIDITY 50] valid\r\nA2 OK opened\r\n* SEARCH 1 2 3\r\nA3 OK done\r\n'+
    fetch(0,source)+fetch(1,source.replace(peer,'other@example.org'))+fetch(2,source.replace(address,'someone@example.org')))
  const page=await inbox(envelope,fixture.dial)
  assert(page.messages.length===1&&page.messages[0].references.includes(envelope.message_id))
  assert(page.messages[0].body.includes('café')&&page.last_uid===3&&page.validity===50)
  assert(fixture.writes.some(line=>line.includes('EXAMINE INBOX'))&&fixture.writes.some(line=>line.includes('BODY.PEEK')))
})
Deno.test('agent sends only to the current saved recipient, once, and credentials never leave the handler',async()=>{
  let sent=0,finished='',duplicate=false
  const handle=createHandler(()=>({
    user:async()=>identity,verify:async()=>{},sync:inbox,
    call:async(_actor,op,payload)=>{
      if(op==='status')return {address,connected:true}
      if(op==='reserve')return duplicate?{state:finished,duplicate:true}:envelope
      if(op==='finish'){finished=String(payload.state);return {state:finished}}
      throw Error('Unexpected op')
    },
    send:async()=>{sent++;return {state:'accepted'}}
  }))
  const body={contact,request,expected:peer,subject:'Hi',body:'Message'}
  const status=await (await handle(post('status'))).json()
  assert(status.delivery&&status.can_sync)
  assert((await handle(post('send',{...body,sales_name:'Other'}))).status===400)
  assert((await handle(post('send',{...body,to:'other@example.org'}))).status===400)
  assert((await handle(post('send',{...body,subject:'Hi\r\nBcc: other@example.org'}))).status===400)
  assert((await handle(post('send',{...body,expected:'other@example.org'}))).status===409)
  assert(sent===0)
  const first=await handle(post('send',body))
  assert(first.ok&&JSON.stringify(await first.json())==='{"state":"accepted"}')
  duplicate=true
  assert((await handle(post('send',body))).ok&&Number(sent)===1)
})

Deno.test('organization-scoped OS accounts must pass the same server-side authorization before connecting',async()=>{
  let allowed=false
  const handle=createHandler(()=>({
    user:async()=>identity,
    call:async (actor,op,_payload,org)=>{
      assert(actor===identity&&op==='status'&&org===identity)
      if(!allowed)throw new Error('Not a team member')
      return {connected:false}
    },
    verify:async()=>{throw new Error('unexpected credential check')}
  }))
  const status=()=>handle(post('status',{org:identity},{role:'authenticated'}))
  assert(!(await status()).ok)
  allowed=true
  assert((await status()).ok)
  assert(!(await handle(post('status',{org:identity},{role:'authenticated',client_id:'external'}))).ok)
  assert(!(await handle(post('status',{org:'invalid'},{role:'authenticated'}))).ok)
  assert(!(await handle(post('status',{org:identity,actor:identity},{role:'authenticated'}))).ok)
})

Deno.test('only a saved display name can label the verified sender, never a second address or header',async()=>{
  const script='220 Ready\r\n250 AUTH PLAIN\r\n235 Accepted\r\n250 OK\r\n250 OK\r\n354 Continue\r\n250 queued\r\n'
  const fixture=socket(script)
  const display='Léa Chan'
  const info={...envelope,sales_name:display}
  assert((await submit(info,'Test',fixture.dial)).state==='accepted')
  const name=btoa(String.fromCharCode(...new TextEncoder().encode(display)))
  assert(fixture.writes.at(-1)?.startsWith('From: =?UTF-8?B?'+name+'?= <'+address+'>\r\n'))
  assert(fixture.writes.includes('MAIL FROM:<'+address+'>\r\n'))
  const reject=socket(script)
  const unsafe={...info,sales_name:'A\r\nBcc: x@example.org'}
  assert((await submit(unsafe,'Test',reject.dial)).state==='rejected'&&!reject.writes.length)
})
