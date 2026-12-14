type Token = {access_token:string; expires_in:number; refresh_token?:string; user_id_string?:string}

export function projectFigmaFileKey(value:unknown) {
  if(typeof value!=='string' || value.length>3000) throw Error('Enter a Figma design file link.')
  const url=new URL(value)
  const match=/^\/(?:design|file|proto)\/([A-Za-z0-9]{1,160})(?:\/|$)/.exec(url.pathname)
  if(url.protocol!=='https:'||url.username||url.password||url.port||!['figma.com','www.figma.com'].includes(url.hostname)||!match)
    throw Error('Enter a Figma design file link.')
  return match[1]
}

export function oauthSettings(env:(key:string)=>string|undefined){
  const id=env('FIGMA_OAUTH_CLIENT_ID'), secret=env('FIGMA_OAUTH_CLIENT_SECRET')
  const redirect=(env('SUPABASE_URL')||'')+'/functions/v1/project-figma-connect'
  if(!id||!secret||!redirect.startsWith('https://'))throw Error('Figma sign-in needs an OAuth app configured by your Anka administrator.')
  return {id,secret,redirect}
}

export async function exchangeFigmaToken(config:ReturnType<typeof oauthSettings>, input:Record<string,string>, fetcher=fetch):Promise<Token> {
  const refresh=Object.hasOwn(input,'refresh_token')
  const response=await fetcher('https://api.figma.com/v1/oauth/'+(refresh?'refresh':'token'),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Basic '+btoa(config.id+':'+config.secret),'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams(input),
  })
  if(!response.ok)throw Error('Figma authorization expired. Connect the file again.')
  const token=await response.json()
  if(typeof token.access_token!=='string'||!token.access_token||!Number.isSafeInteger(token.expires_in)||token.expires_in<=0||
    token.expires_in>31536000 || (token.token_type && token.token_type.toLowerCase()!=='bearer') ||
    (!refresh && (typeof token.refresh_token!=='string'||!token.refresh_token||typeof token.user_id_string!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(token.user_id_string))))throw Error('Figma returned an incomplete grant.')
  return token
}

// Only the two authenticated Figma metadata/export routes receive OAuth.
// Signed image URLs from Figma's CDN are fetched without account credentials.
export function figmaProjectFetch(file:string, fetcher:typeof fetch, getToken:(stale?:number)=>Promise<{access_token:string;revision:number}>):typeof fetch {
  return async (input,init)=>{
    const url=new URL(input instanceof Request?input.url:input.toString())
    const headers=new Headers(init?.headers??(input instanceof Request?input.headers:undefined))
    const method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase()
    if(!headers.has('X-Figma-Token')){
      if(headers.has('Authorization'))throw Error('Unexpected Figma credentials.')
      return fetcher(input,{...init,headers,redirect:'error'})
    }
    if(method!=='GET'||url.username||url.password||url.origin!=='https://api.figma.com'||![`/v1/files/${file}`,`/v1/images/${file}`].includes(url.pathname))throw Error('Unexpected Figma file destination.')
    headers.delete('X-Figma-Token')
    const grant=await getToken()
    headers.set('Authorization','Bearer '+grant.access_token)
    const response=await fetcher(input,{...init,headers,redirect:'error'})
    if(response.status!==401)return response
    await response.body?.cancel()
    const renewed=await getToken(grant.revision)
    headers.set('Authorization','Bearer '+renewed.access_token)
    return fetcher(input,{...init,headers,redirect:'error'})
  }
}

export async function projectAccessToken(admin:any,args:Record<string,unknown>,env:(k:string)=>string|undefined,stale?:number) {
  for(let attempt=0;attempt<8;attempt++){
    const {data,error}=await admin.rpc('project_figma_token',{...args,p_force_revision:stale??null})
    if(error||!data)throw Error('The project Figma connection is unavailable.')
    if(data.access_token)return data as {access_token:string;revision:number}
    if(data.pending){await new Promise(r=>setTimeout(r,350));continue}
    let token:Token
    try{token=await exchangeFigmaToken(oauthSettings(env),{refresh_token:data.refresh_token})}
    catch{
      // Release only this lease. A later successful connection must not be changed.
      await admin.rpc('release_project_figma_refresh',{p_user:data.provider_user,p_revision:data.revision})
      throw Error('Figma authorization expired. Connect the file again.')
    }
    const updated=await admin.rpc('replace_project_figma_token',{p_user:data.provider_user,p_revision:data.revision,p_token:token.access_token,
      p_expires:new Date(Date.now()+token.expires_in*1000).toISOString()})
    if(!updated.error)return {access_token:token.access_token,revision:data.revision as number}
  }
  throw Error('Figma is reconnecting. Try opening the design again.')
}
