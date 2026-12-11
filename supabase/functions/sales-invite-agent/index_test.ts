import { inviteAgent } from './index.ts'

Deno.test('Only a verified manager can send a fixed-role Sales invitation', async () => {
  const savedFetch = globalThis.fetch
  const keys = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'ANKA_APP_URL']
  const previous = keys.map(key => Deno.env.get(key))
  try {
    Deno.env.set(keys[0], 'https://example.invalid')
    Deno.env.set(keys[1], 'test-only')
    Deno.env.set(keys[2], 'https://anka-os.vercel.app')
    let invites = 0, manager = false, released = false
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init)
      const url = new URL(request.url)
      if (url.pathname === '/auth/v1/user') {
        if (request.headers.get('authorization') !== 'Bearer user-token') throw Error('Wrong identity')
        return Response.json({id:'verified', app_metadata:{workspace_scope:'sales'}})
      }
      const payload = await request.json()
      if (url.pathname.endsWith('/sales_prepare_agent')) {
        if (payload.actor !== 'verified' || payload.address !== 'agent@example.invalid') throw Error('Identity mismatch')
        return manager ? Response.json('reserved') : Response.json({message:'Sales manager required'}, {status:403})
      }
      if (url.pathname.endsWith('/sales_release_agent_reservation')) {
        released = payload.nonce === 'reserved'
        return new Response(null, {status:204})
      }
      if (url.pathname === '/auth/v1/invite') {
        if (payload.data.sales_invitation !== 'reserved' || payload.email !== 'agent@example.invalid'
          || url.searchParams.get('redirect_to') !== 'https://anka-os.vercel.app/auth/callback') throw Error('Unsafe invitation')
        invites++
        return invites === 1 ? Response.json({id:'agent'}) : Response.json({msg:'rejected'}, {status:422})
      }
      throw Error('Unexpected request')
    }
    async function submit(status: number, extra = {}) {
      const response = await inviteAgent(new Request('https://example.invalid', {
        method:'POST', headers:{Authorization:'Bearer user-token'},
        body: JSON.stringify({email:'Agent@example.invalid', ...extra}),
      }))
      if (response.status !== status) throw Error('Expected ' + status + ', got ' + response.status)
    }
    await submit(403)
    manager = true
    await submit(400,{level:'manager'})
    await submit(400,{organization_id:'other'})
    await submit(200)
    await submit(502)
    if (invites !== 2 || !released) throw Error('Invalid delivery or recovery')
  } finally {
    globalThis.fetch = savedFetch
    keys.forEach((key,i) => previous[i] === undefined ? Deno.env.delete(key) : Deno.env.set(key, previous[i]!))
  }
})
