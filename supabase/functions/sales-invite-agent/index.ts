import { rejectOAuthClients } from '../_shared/oauthBoundary.ts'
import { invitationRedirect } from '../_shared/invitationRedirect.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.112.4'

const org = '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, message: string) => Response.json({ message }, { status, headers })

export async function inviteAgent(req: Request) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  if (req.method !== 'POST') return reply(405, 'POST required.')
  const authorization = req.headers.get('Authorization') || ''
  if (!/^Bearer \S+$/i.test(authorization)) return reply(401, 'Sign in again.')
  try {
    const body = await req.json().catch(() => null)
    const address = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (!address || address.length > 254 || Object.keys(body).some(k => k !== 'email')) {
      return reply(400, 'Provide only a Sales agent email.')
    }
    const url = Deno.env.get('SUPABASE_URL')!
    const redirectTo = invitationRedirect(Deno.env.get('ANKA_APP_URL'), url)
    const client = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: { user }, error } = await client.auth.getUser(authorization.slice(7))
    if (error || !user || user.app_metadata.workspace_scope !== 'sales') return reply(403, 'Sales manager required.')
    const actor = user.id
    const reservation = await client.rpc('sales_prepare_agent', { org, actor, address })
    if (reservation.error?.message === 'Sales manager required') return reply(403, 'Sales manager required.')
    if (reservation.error || typeof reservation.data !== 'string') {
      return reply(409, 'Check the email and whether an invitation or account already exists.')
    }
    const nonce = reservation.data
    const result = await client.auth.admin.inviteUserByEmail(address, {
      redirectTo, data: { sales_invitation: nonce, department: 'sales', full_name: address.split('@')[0] },
    })
    if (result.error || !result.data.user) {
      await client.rpc('sales_release_agent_reservation', { org, actor, nonce })
      if (result.error?.status === 429 || result.error?.code === 'over_email_send_rate_limit') {
        return reply(429, 'Invitation email limit reached. Wait up to an hour, then try again.')
      }
      return reply(502, 'Invitation was not confirmed. Refresh Team before trying again.')
    }
    return reply(200, 'Sales agent invitation sent.')
  } catch {
    return reply(503, 'Invitation status unknown. Refresh Team before trying again.')
  }
}

if (import.meta.main) Deno.serve(rejectOAuthClients(inviteAgent))
