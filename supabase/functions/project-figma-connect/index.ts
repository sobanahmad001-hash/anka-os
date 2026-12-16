import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createProjectFigmaConnect} from './handler.ts'

const handle = createProjectFigmaConnect({createClient,env:key=>Deno.env.get(key)})
Deno.serve(rejectOAuthClients(handle,handle))
