import { createClient } from 'npm:@supabase/supabase-js@2.112.4'
import { invitationRedirect } from '../_shared/invitationRedirect.ts'
import { rejectOAuthClients } from '../_shared/oauthBoundary.ts'
import { resend } from './resend.js'

const org = '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const reply = (status: number, message: string) => Response.json({ message }, { status, headers })

export async function resendLink(req: Request) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  if (req.method !== 'POST') return reply(405, 'POST required.')
  const authorization = req.headers.get('Authorization') || ''
  if (!/^Bearer \S+$/i.test(authorization)) return reply(401, 'Sign in again.')
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const keys = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')
    const key = (keys && JSON.parse(keys).default) || Deno.env.get('SUPABASE_ANON_KEY')!
    const auth = { persistSession: false, autoRefreshToken: false }
    const caller = createClient(url, key, { global: { headers: { Authorization: authorization } }, auth })
    const mail = createClient(url, key, { auth })
    const redirectTo = invitationRedirect(Deno.env.get('ANKA_APP_URL'), url)
    const pending = async (member: string) => {
      const result = await caller.rpc('sales_pending_invitations', { org }).eq('member_id', member).maybeSingle()
      if (result.error) return null
      return result.data
    }
    const [status, message] = await resend(await req.json().catch(() => null), pending,
      (email: string) => mail.auth.resetPasswordForEmail(email, { redirectTo }))
    return reply(Number(status), String(message))
  } catch {
    return reply(503, 'Could not confirm sending. Refresh and check the inbox before retrying.')
  }
}
if (import.meta.main) Deno.serve(rejectOAuthClients(resendLink))
