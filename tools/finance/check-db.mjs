import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const db = new PGlite()
const uuid = (n) => '00000000-1111-2222-3333-00000000000' + n
try {
  await db.exec(
    'create schema private; create schema auth;' +
      [
        'authenticator',
        'authenticated',
        'anon',
        'supabase_auth_admin',
        'anka_sales_only',
        'anka_design_only',
      ]
        .map((r) => 'create role ' + r + ';')
        .join('') +
      "create function auth.jwt() returns jsonb language sql as $$select current_setting('request.jwt.claims')::jsonb$$;create function auth.uid() returns uuid language sql as $$select (auth.jwt()->>'sub')::uuid$$;create function public.hybrid_oauth_token_hook(event jsonb) returns jsonb language sql as $$select event$$; create function private.people_org() returns int language sql as $$select 1$$;" +
      "create table auth.users(id uuid,email text,role text,invited_at timestamptz,raw_app_meta_data jsonb default '{}',raw_user_meta_data jsonb default '{}',email_confirmed_at timestamptz default now(),deleted_at timestamptz,banned_until timestamptz);create table auth.sessions(id uuid,user_id uuid,not_after timestamptz); create table public.organization_memberships(user_id uuid,organization_id int,member_kind text,status text,role text);",
  )
  await db.exec(
    readFileSync('supabase/migrations/20261224201000_finance_v1.sql', 'utf8'),
  )
  await db.exec(
    "insert into private.finance_company(label,owner_id,enabled)values('Synthetic','" +
      uuid(1) +
      "',true);insert into public.organization_memberships values('" +
      uuid(1) +
      "',1,'team','active','system_owner');insert into auth.users(id,email) values('" +
      uuid(1) +
      "','example@example.invalid'),('" +
      uuid(3) +
      "','other@example.invalid');" +
      [1, 2, 3]
        .map(
          (n) =>
            "insert into auth.sessions values('" +
            uuid(5 + n) +
            "','" +
            uuid(n) +
            "',null);",
        )
        .join(''),
  )
  const login = async (n) =>
    db.exec(
      'reset role;set role ' +
        (n === 2 ? 'anka_finance_only' : 'authenticated') +
        ";set request.jwt.claims='" +
        JSON.stringify({
          sub: uuid(n),
          session_id: uuid(5 + n),
          role: n === 2 ? 'anka_finance_only' : 'authenticated',
        }) +
        "'",
    )
  const rpc = async (op = 'read', expected = 0, payload = {}) =>
    (
      await db.query("select public.finance_v1($1,'2026-09',$2,$3) x", [
        op,
        expected,
        JSON.stringify(payload),
      ])
    ).rows[0].x
  await login(3)
  await assert.rejects(rpc(), /permission denied|insufficient_privilege/i)
  await login(1)
  assert.equal((await rpc()).owner, true)
  const address = 'staff@example.invalid'
  const { ticket } = await rpc('reserve', 0, { address })
  await db.query('reset role')
  await db.query(
    'insert into auth.users(id,email,invited_at,raw_user_meta_data) values($1,$2,now(),$3)',
    [uuid(2), address, JSON.stringify({ finance_ticket: ticket })],
  )
  await login(2)
  assert.equal((await rpc()).owner, false)
  await assert.rejects(
    rpc('reserve', 0, { address }),
    /permission denied|insufficient_privilege/i,
  )
  const group = {
    source: 'synthetic',
    account: 'One',
    kind: 'Bank',
    open: 0,
    close: 1000,
    hash: 'c'.repeat(64),
    rows: [
      {
        date: '2026-09-01',
        label: 'Client',
        cents: 1000,
        category: 'Receipts',
      },
    ],
  }
  await assert.rejects(
    rpc('import', 0, { ...group, close: 10 }),
    /balance differs/,
  )
  assert.equal(
    (await rpc('import', 0, group)).files[0].rows[0].category,
    undefined,
  )
  await assert.rejects(rpc('import', 1, group), /already imported/)
  await assert.rejects(rpc('submit', 0), /Month changed/)
  await assert.rejects(rpc('submit', 1), /Resolve all/)
  const review = {
    file: 0,
    row: 0,
    category: 'Receipts',
    payer: 'Client',
    portion: 1000,
    note: 'invoice',
  }
  await rpc('review', 1, review)
  await rpc('submit', 2)
  await assert.rejects(
    rpc('approve', 3),
    /permission denied|insufficient_privilege/i,
  )
  await assert.rejects(rpc('remove', 3, { file: 0, note: 'Test' }), /locked/)
  await login(1)
  await rpc('return', 3, { note: 'revise' })
  await login(2)
  await rpc('import', 4, {
    ...group,
    kind: 'Card',
    hash: 'e'.repeat(64),
    close: -100,
    rows: [{ date: '2026-09-01', label: 'Sample', cents: -100 }],
  })
  const learned = await rpc('review', 5, {
    file: 1,
    row: 0,
    category: 'Parts',
    portion: 100,
    learn: true,
  })
  assert.equal(learned.rules[0].merchant, 'sample')
  await rpc('submit', 6)
  await login(1)
  assert.equal((await rpc('approve', 7)).stage, 'Approved')
  await assert.rejects(rpc('review', 8, review), /locked/)
  await rpc('disable', 8, { address })
  await login(2)
  await assert.rejects(rpc(), /permission denied|insufficient_privilege/i)
  console.log('Database lifecycle and isolation passed')
} catch (e) {
  console.error(e.message, e.where, e.position)
  process.exitCode = 1
}
await db.close()
