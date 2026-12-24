import { invite } from './index.ts'
const env = (key: string) =>
  key === 'SUPABASE_URL'
    ? 'https://example.invalid'
    : key === 'SUPABASE_SERVICE_ROLE_KEY'
      ? 'mock-admin'
      : 'mock-publishable'
const request = () =>
  new Request('https://test.invalid', {
    method: 'POST',
    headers: { authorization: 'Bearer mock-user' },
    body: JSON.stringify({ address: 'EXAMPLE@example.invalid' }),
  })
Deno.test('denied reservation never sends an invitation', async () => {
  let count = 0
  const result = await invite(request(), env, async (_url, init) => {
    count++
    if (new Headers(init?.headers).get('Authorization') !== 'Bearer mock-user')
      throw Error('caller')
    return new Response(null, { status: 403 })
  })
  if (result.status !== 403 || count !== 1)
    throw Error('Denied reservation must stop before sending')
})
Deno.test(
  'reserved invitation uses fixed return path and hides the ticket',
  async () => {
    let count = 0
    const result = await invite(request(), env, async (url, init) => {
      count++
      if (count === 1) return Response.json({ ticket: 'private-ticket' })
      const data = JSON.parse(String(init?.body))
      if (
        data.email !== 'example@example.invalid' ||
        data.data.finance_ticket !== 'private-ticket' ||
        new URL(String(url)).searchParams.get('redirect_to') !==
          'https://anka-os.vercel.app/auth/callback'
      )
        throw Error('bad invitation')
      return Response.json({ app_metadata: { workspace_scope: 'finance' } })
    })
    if (
      result.status !== 200 ||
      count !== 2 ||
      (await result.text()).includes('private-ticket')
    )
      throw Error('Bad receipt')
  },
)
