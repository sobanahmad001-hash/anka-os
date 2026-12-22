// Select the view from the issued session. Authorization always stays on the server.
export function sessionUser(session){
 const user=session?.user
 if(!user?.app_metadata?.sphere_sales_switch||!user.app_metadata.marketing_manager)return user??null
 try{
  const encoded=session.access_token.split('.')[1].replaceAll('-','+').replaceAll('_','/')
  const claims=JSON.parse(atob(encoded))
  const scope=claims.app_metadata?.workspace_scope
  if(claims.sub===user.id&&['sales','design'].includes(scope)&&claims.role==='anka_'+scope+'_only'){
   return {...user,app_metadata:{...user.app_metadata,workspace_scope:scope}}
  }
 }catch{ /* A missing or expired session must still pass the service permission checks. */ }
 return user
}
