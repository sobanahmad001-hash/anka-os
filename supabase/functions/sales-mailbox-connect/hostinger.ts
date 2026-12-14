// This module authenticates only. It never submits or retrieves a message.
type Socket = Pick<Deno.TlsConn, 'read' | 'write' | 'close'>
type Dial = (options: Deno.ConnectTlsOptions) => Promise<Socket>

function close(socket?: Socket) {
  try { socket?.close() } catch { /* Connection closed during timeout. */ }
}

class Lines {
  private pending = ''
  private readonly decoder = new TextDecoder()
  private readonly bytes = new Uint8Array(2048)
  private totalRead = 0

  constructor(private readonly socket: Socket) {}

  async read(): Promise<string> {
    let end = this.pending.indexOf('\r\n')
    while (end < 0) {
      const n = await this.socket.read(this.bytes)
      if (n === null) throw new Error('Disconnected')
      this.totalRead += n
      if (this.totalRead > 32768) throw new Error('Response too large')
      this.pending += this.decoder.decode(this.bytes.subarray(0,n), {stream:true})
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
      if (line.slice(0,3)!==code || ![' ','-'].includes(line[3])) throw new Error('Unexpected mail response')
      lines.push(line.slice(4))
      if(line[3]===' ')return lines
    }
    throw new Error('Too many response lines')
  }
}

async function withTLS(hostname:string,port:number,connection:Dial,check:(io:Lines)=>Promise<void>) {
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

function quoted(value:string) {
  return '"'+value.replace(/["\\]/g, '\\$&')+'"'
}

async function imapOK(io:Lines,tag:string) {
  for(let i=0;i<48;i++){
    const line=await io.read()
    if(line.startsWith('* '))continue
    if(!line.toUpperCase().startsWith(tag+' OK '))throw new Error('Mailbox rejected')
    return
  }
  throw new Error('Too many response lines')
}

export async function verifyHostinger(address:string,password:string,dial:Dial=options=>Deno.connectTls(options)) {
  await withTLS('smtp.hostinger.com',465,dial,async io=>{
    await io.smtp('220')
    await io.write('EHLO ankasphere.com')
    const capabilities=await io.smtp('250')
    const auth=capabilities.filter(c=>/^AUTH[ =]/i.test(c)).flatMap(c=>c.slice(5).toUpperCase().split(/\s+/))
    if(auth.includes('PLAIN')){
      await io.write('AUTH PLAIN '+encoded('\0'+address+'\0'+password))
    } else if (auth.includes('LOGIN')) {
      await io.write('AUTH LOGIN')
      await io.smtp('334');await io.write(encoded(address))
      await io.smtp('334');await io.write(encoded(password))
    } else throw new Error('Mailbox authentication unavailable')
    await io.smtp('235')
  })
  await withTLS('imap.hostinger.com',993,dial,async io=>{
    if(!/^\* OK /i.test(await io.read()))throw new Error('Inbox unavailable')
    await io.write('A1 LOGIN '+quoted(address)+' '+quoted(password))
    await imapOK(io,'A1')
    await io.write('A2 EXAMINE INBOX')
    await imapOK(io,'A2')
  })
}
