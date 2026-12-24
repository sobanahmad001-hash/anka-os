import {rejectOAuthClients} from "../_shared/oauthBoundary.ts"
// A reservation is authorized by the live owner session, never by request metadata.
const headers = {
  'cache-control': 'no-store',
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
}
export async function invite(
  req: Request,
  env: (name: string) => string | undefined,
  send: typeof fetch,
) {
  const reply = (status: number, message: string) =>
    Response.json({ message }, { status, headers })
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  const bearer = req.headers.get('authorization'),
    url = env('SUPABASE_URL'),
    key = env('SUPABASE_ANON_KEY'),
    service = env('SUPABASE_SERVICE_ROLE_KEY')
  if (
    req.method !== 'POST' ||
    !bearer?.startsWith('Bearer ') ||
    !url ||
    !key ||
    !service
  )
    return reply(403, 'Denied')
  try {
    const { address } = await req.json()
    if (typeof address !== 'string' || !address.trim())
      return reply(400, 'Invalid address')
    const email = address.trim().toLowerCase()
    const reserve = await send(url + '/rest/v1/rpc/finance_v1', {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        apikey: key,
        Authorization: bearer,
      },
      body: JSON.stringify({
        op: 'reserve',
        month_key: new Date().toISOString().slice(0, 7),
        expected: 0,
        payload: { address: email },
      }),
    })
    if (!reserve.ok)
      return reply(
        403,
        'Check owner access and use a dedicated email without an existing login.',
      )
    const { ticket } = await reserve.json()
    if (!ticket) return reply(403, 'No reservation')
    const result = await send(
      url +
        '/auth/v1/invite?redirect_to=' +
        encodeURIComponent('https://anka-os.vercel.app/auth/callback'),
      {
        method: 'POST',
        redirect: 'error',
        headers: {
          apikey: service,
          Authorization: 'Bearer ' + service,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, data: { finance_ticket: ticket } }),
      },
    )
    if (!result.ok)
      return reply(
        409,
        'Invitation not confirmed. Refresh access before retrying.',
      )
    const account = await result.json()
    if (account.app_metadata?.workspace_scope !== 'finance')
      return reply(409, 'Check the account scope before continuing.')
    return reply(200, 'Invitation accepted for delivery.')
  } catch {
    return reply(502, 'Delivery unconfirmed. Refresh before retrying.')
  }
}
if (import.meta.main)
  Deno.serve(rejectOAuthClients((req) => invite(req, (k) => Deno.env.get(k), fetch)))
