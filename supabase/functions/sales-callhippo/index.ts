import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'

export async function handler(request: Request) {
  if (request.method !== 'POST') return new Response(null,{status:405})
  const token = new URL(request.url).pathname.split('/').pop() || ''
  if (!/^[a-f0-9]{64}$/.test(token)) return new Response(null,{status:404})
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))
  const tokenDigest = Array.from(digest,b => b.toString(16).padStart(2,'0')).join('')
  const reader = request.body?.getReader()
  if (!reader) return new Response(null,{status:400})
  const decoder = new TextDecoder()
  let text = '', length = 0
  for (;;) {
    const {done,value} = await reader.read()
    if (done) break
    length += value.length
    if (length > 65536) { await reader.cancel(); return new Response(null,{status:413}) }
    text += decoder.decode(value,{stream:true})
  }
  let event
  try { event = JSON.parse(text+decoder.decode()) } catch { return new Response(null,{status:400}) }
  if (!event || typeof event !== 'object' || Array.isArray(event)) return new Response(null,{status:400})
  const admin = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
  const {data,error} = await admin.rpc('sales_receive_callhippo',{token_digest:tokenDigest,event})
  return new Response(null,{status:error ? 503 : data ? 200 : 404})
}

if (import.meta.main) Deno.serve(rejectOAuthClients(handler))
