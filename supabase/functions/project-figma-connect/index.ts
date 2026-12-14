import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createProjectFigmaConnect} from './handler.ts'

Deno.serve(rejectOAuthClients(createProjectFigmaConnect({createClient,env:key=>Deno.env.get(key)})))
