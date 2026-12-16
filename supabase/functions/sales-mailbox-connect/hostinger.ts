// Shared TLS sessions for verification and individual agent mail.
type Socket = Pick<Deno.TlsConn, 'read' | 'write' | 'close'>
export type Dial = (options: Deno.ConnectTlsOptions) => Promise<Socket>

// Allowlist response categories only. Provider text may contain account data.
const notices = {
  smtp_connect: 'Anka could not establish a secure connection to Hostinger outgoing mail. Try later.',
  smtp_greeting: 'Hostinger outgoing mail did not complete its initial handshake. Try later.',
  smtp_login: 'Hostinger did not confirm outgoing sign-in. Check SMTP access or try later.',
  smtp_rejected: 'Hostinger declined outgoing sign-in. Check the work address and mailbox or app password.',
  imap_connect: 'Outgoing sign-in passed. Anka could not connect securely to Hostinger incoming mail.',
  imap_greeting: 'Outgoing sign-in passed. Hostinger incoming mail did not complete its initial handshake.',
  imap_login: 'Outgoing sign-in passed. Hostinger did not confirm incoming sign-in. Check IMAP access.',
  imap_rejected: 'Outgoing sign-in passed. Hostinger declined incoming sign-in. Check IMAP access and the app password.',
  inbox: 'Both sign-ins passed. Hostinger did not allow Anka to open the inbox for reading.'
} as const
type Stage = keyof typeof notices
export class MailCheckError extends Error {
  constructor(readonly stage:Stage){super(notices[stage])}
}

function close(socket?: Socket) {
  try { socket?.close() } catch { /* Connection closed during timeout. */ }
}

export class Lines {
  private pending = ''
  private readonly bytes = new Uint8Array(2048)
  private totalRead = 0

  constructor(private readonly socket: Socket) {}

  private async more(){
    const n = await this.socket.read(this.bytes)
    if (!n) throw new Error('Disconnected')
    this.totalRead += n
    if (this.totalRead > 2300000) throw new Error('Response too large')
    // IMAP literals are byte-counted, so do not decode across a MIME boundary.
    this.pending += String.fromCharCode(...this.bytes.subarray(0,n))
  }

  async literal(size:number) {
    if(!Number.isSafeInteger(size)||size<0||size>196608)throw Error('Message part too large')
    while(this.pending.length<size)await this.more()
    const raw=Uint8Array.from(this.pending.slice(0,size),v=>v.charCodeAt(0))
    this.pending=this.pending.slice(size)
    return raw
  }

  async read(): Promise<string> {
    let end = this.pending.indexOf('\r\n')
    while (end < 0) {
      if(this.pending.length>65536)throw new Error('Line too large')
      await this.more()
      end = this.pending.indexOf('\r\n')
    }
    const line = this.pending.slice(0,end)
    this.pending = this.pending.slice(end+2)
    return line
  }

  async write(line: string) {
    const bytes = new TextEncoder().encode(line+'\r\n')
    let offset=0
    while (offset<bytes.length) {
      const n=await this.socket.write(bytes.subarray(offset))
      if (!n) throw new Error('Disconnected')
      offset+=n
    }
  }

  async smtp(code: string) {
    const lines:string[]=[]
    for (let i=0;i<48;i++) {
      const line=await this.read()
      if(code==='235' && /^535[ -]/.test(line))throw new MailCheckError('smtp_rejected')
      if (line.slice(0,3)!==code || ![' ','-'].includes(line[3])) throw new Error('Unexpected mail response')
      lines.push(line.slice(4))
      if(line[3]===' ')return lines
    }
    throw new Error('Too many response lines')
  }
}

export async function withTLS(hostname:string,port:number,connection:Dial,check:(io:Lines)=>Promise<void>) {
  let expired=false
  let socket:Socket|undefined
  let timer:ReturnType<typeof setTimeout>|undefined
  try {
    await Promise.race([
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>{
        expired=true;close(socket);reject(new Error('Connection timed out'))
      },10000)}),
      (async()=>{
        socket=await connection({hostname,port})
        if(expired){close(socket);return}
        await check(new Lines(socket))
      })()
    ])
  } finally {
    clearTimeout(timer)
    close(socket)
  }
}

function encoded(value:string) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)))
}

export function quoted(value:string) {
  return '"'+value.replace(/["\\]/g, '\\$&')+'"'
}

export async function imapOK(io:Lines,tag:string) {
  for(let i=0;i<48;i++){
    const line=await io.read()
    if(line.startsWith('* '))continue
    if(tag==='A1'&&/^A1 NO \[AUTHENTICATIONFAILED\]/i.test(line))throw new MailCheckError('imap_rejected')
    if(!line.toUpperCase().startsWith(tag+' OK '))throw new Error('Mailbox rejected')
    return
  }
  throw new Error('Too many response lines')
}

export async function authenticate(io:Lines,address:string,password:string,mark:(s:Stage)=>void=()=>{}){
  mark('smtp_greeting')
  await io.smtp('220')
  await io.write('EHLO ankasphere.com')
  const capabilities=await io.smtp('250')
  const auth=capabilities.filter(c=>/^AUTH[ =]/i.test(c)).flatMap(c=>c.slice(5).toUpperCase().split(/\s+/))
  mark('smtp_login')
  if(auth.includes('PLAIN')){
    await io.write('AUTH PLAIN '+encoded('\0'+address+'\0'+password))
  } else if (auth.includes('LOGIN')) {
    await io.write('AUTH LOGIN')
    await io.smtp('334');await io.write(encoded(address))
    await io.smtp('334');await io.write(encoded(password))
  } else throw new Error('Mailbox authentication unavailable')
  await io.smtp('235')
}

export async function verifyHostinger(address:string,password:string,dial:Dial=options=>Deno.connectTls(options)) {
  let stage:Stage='smtp_connect'
  try {
    await withTLS('smtp.hostinger.com',465,dial,async io=>{
      await authenticate(io,address,password,value=>{stage=value})
    })
    stage='imap_connect'
    await withTLS('imap.hostinger.com',993,dial,async io=>{
      stage='imap_greeting'
      if(!/^\* OK /i.test(await io.read()))throw new Error('Inbox unavailable')
      stage='imap_login'
      await io.write('A1 LOGIN '+quoted(address)+' '+quoted(password))
      await imapOK(io,'A1')
      stage='inbox'
      await io.write('A2 EXAMINE INBOX')
      await imapOK(io,'A2')
    })
  } catch (error) {
    throw error instanceof MailCheckError ? error : new MailCheckError(stage)
  }
}
