import {verifyHostinger} from './hostinger.ts'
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
