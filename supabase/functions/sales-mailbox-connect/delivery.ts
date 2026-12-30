import {authenticate,imapOK,MailCheckError,quoted,withTLS,type Dial,type Lines} from './hostinger.ts'
import PostalMime,{addressParser} from 'npm:postal-mime@4.2.1'

export type Envelope={
  sender:string;sales_name?:string;recipient:string;password:string;version:string;connected_at:string
  message_id:string;subject:string;reply_to?:string;validity?:number;last_uid:number
}
export type Receipt={state:'accepted'|'unknown'|'rejected';reconnect?:boolean}
const wire=/^<[^<>\s\x00-\x1f\x7f]{1,490}>$/
const tls:Dial=options=>Deno.connectTls(options)
function base64(bytes:Uint8Array){
  let raw=''
  for(let i=0;i<bytes.length;i+=4096)raw+=String.fromCharCode(...bytes.subarray(i,i+4096))
  return btoa(raw)
}
function message(info:Envelope,body:string){
  if(!wire.test(info.message_id)||(info.reply_to&&!wire.test(info.reply_to)))throw Error('Invalid thread')
  const encode=(s:string)=>base64(new TextEncoder().encode(s))
  const words=(s:string)=>s.match(/.{1,10}/gsu)?.map(chunk=>'=?UTF-8?B?'+encode(chunk)+'?=').join('\r\n ')
  const subject=words(info.subject)
  const name=info.sales_name??''
  if(typeof name!=='string'||Array.from(name).length>80||/[\x00-\x1f\x7f<>@]/.test(name))throw Error('Invalid Sales name')
  const from=name?words(name)+' <'+info.sender+'>':info.sender
  const content=encode(body.replace(/\r\n?|\n/g,'\r\n')).match(/.{1,76}/g)?.join('\r\n')
  return ['From: '+from,'To: '+info.recipient,'Date: '+new Date().toUTCString().replace('GMT','+0000'),
    'Message-ID: '+info.message_id,...(info.reply_to?['In-Reply-To: '+info.reply_to,'References: '+info.reply_to]:[]),
    'Subject: '+subject,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64','',content,'.'].join('\r\n')
}

export async function submit(info:Envelope,body:string,dial:Dial=tls):Promise<Receipt>{
  let uncertain=false
  let result:Receipt={state:'rejected'}
  try{
    const data=message(info,body)
    await withTLS('smtp.hostinger.com',465,dial,async io=>{
      await authenticate(io,info.sender,info.password)
      await io.write('MAIL FROM:<'+info.sender+'>');await io.smtp('250')
      await io.write('RCPT TO:<'+info.recipient+'>');await io.smtp('250')
      await io.write('DATA');await io.smtp('354')
      uncertain=true
      await io.write(data)
      const line=await io.read()
      if(/^250 /.test(line))result={state:'accepted'}
      else if(!/^[45]\d\d[ -]/.test(line))result={state:'unknown'}
    })
    return result
  }catch(e){
    return {state:uncertain?'unknown':'rejected',reconnect:e instanceof MailCheckError&&e.stage==='smtp_rejected'}
  }
}

// Consume FETCH literals separately. An email body can contain IMAP-looking text.
async function command(io:Lines,tag:string,request:string){
  await io.write(tag+' '+request)
  const lines:string[]=[]
  let raw:Uint8Array|undefined
  for(let n=0;n<120;n++){
    const line=await io.read()
    if(line.startsWith(tag+' ')){
      if(!line.toUpperCase().startsWith(tag+' OK'))throw Error('Mailbox read failed')
      return {lines,raw}
    }
    lines.push(line)
    const literal=/\{(\d+)\}$/.exec(line)
    if(literal){
      if(raw||!request.startsWith('UID FETCH '))throw Error('Unexpected mail content')
      raw=await io.literal(Number(literal[1]))
    }
  }
  throw Error('Mailbox read exceeded limits')
}
export async function parseReply(raw:Uint8Array,info:Envelope,received:Date){
  const msg=await PostalMime.parse(raw,{maxNestingDepth:12})
  const fields=(key:string)=>msg.headers.filter(h=>h.key===key).map(h=>h.value)
  const addresses=(key:string)=>fields(key).flatMap(v=>addressParser(v,{flatten:true})).map(a=>'address' in a?a.address?.toLowerCase():undefined)
  const from=addresses('from')
  if(fields('from').length!==1||from.length!==1||from[0]!==info.recipient||
    !['to','cc','delivered-to'].some(k=>addresses(k).includes(info.sender)))return null
  const id=msg.messageId?.trim()
  if(!id||!wire.test(id))return null
  const refs=[msg.references,msg.inReplyTo].join(' ').match(/<[^<>\s\x00-\x1f\x7f]{1,490}>/g)||[]
  const text=(msg.text||msg.html?.replace(/<[^>]*>/g,' ')||'').replace(/\0/g,'')
  return {message_id:id,references:refs.slice(-40),subject:(msg.subject||'(No subject)').replace(/[\x00-\x1f]/g,' ').slice(0,240),
    body:text.slice(0,32000),at:received.toISOString()}
}
export async function inbox(info:Envelope,dial:Dial=tls){
  let validity=0,last_uid=0,more=false
  const messages:NonNullable<Awaited<ReturnType<typeof parseReply>>>[]=[]
  await withTLS('imap.hostinger.com',993,dial,async io=>{
    if(!/^\* OK /i.test(await io.read()))throw Error('Inbox unavailable')
    await io.write('A1 LOGIN '+quoted(info.sender)+' '+quoted(info.password));await imapOK(io,'A1')
    const opened=await command(io,'A2','EXAMINE INBOX')
    validity=Number(/\[UIDVALIDITY (\d+)\]/i.exec(opened.lines.join(' '))?.[1])
    if(!Number.isSafeInteger(validity)||validity<1)throw Error('No UID validity')
    last_uid=validity===Number(info.validity)?Number(info.last_uid):0
    const since=Math.floor(Date.parse(info.connected_at)/1000)*1000
    if(!Number.isFinite(since)||!Number.isSafeInteger(last_uid)||last_uid<0)throw Error('Invalid checkpoint')
    const day=new Date(since-86400000).toUTCString().slice(5,16).replaceAll(' ','-')
    const search=await command(io,'A3','UID SEARCH FROM '+quoted(info.recipient)+' SINCE '+day+' UID '+(last_uid+1)+':*')
    const ids=search.lines.filter(l=>l.startsWith('* SEARCH ')).flatMap(l=>l.slice(9).split(' ').map(Number))
      .filter(id=>Number.isSafeInteger(id)&&id>last_uid).sort((a,b)=>a-b)
    more=ids.length>10
    for(const [n,uid] of ids.slice(0,10).entries()){
      const page=await command(io,'M'+n,'UID FETCH '+uid+' (UID INTERNALDATE BODY.PEEK[]<0.196608>)')
      const meta=page.lines.join(' ')
      const when=/INTERNALDATE "([^"]+)"/i.exec(meta)?.[1]
      if(!page.raw||!when||Number(/\bUID (\d+)/i.exec(meta)?.[1])!==uid)throw Error('Inbox changed')
      const received=new Date(when.replace(/(\d+)-(\w+)-(\d+)/,'$1 $2 $3'))
      if(!Number.isFinite(received.getTime()))throw Error('Invalid message date')
      if(received.getTime()>=since){
        const item=await parseReply(page.raw,info,received)
        if(item)messages.push(item)
      }
      last_uid=uid
    }
  })
  return {peer:info.recipient,validity,last_uid,more,messages}
}
