import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createDialHandler} from './handler.js'

export const handler = createDialHandler({env: (key: string) => Deno.env.get(key), createClient})
if (import.meta.main) Deno.serve(rejectOAuthClients(handler))
