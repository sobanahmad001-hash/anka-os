type HttpHandler = (request: Request) => Response | Promise<Response>

/** Decoded claims only restrict routing. Both handlers must authenticate the
 * user and check current grants. Ordinary endpoints have no restricted route. */
export function rejectOAuthClients(handler: HttpHandler, restrictedPost?: HttpHandler) {
  return (request: Request) => {
    const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
    let restricted = false
    try {
      if (token) {
        const segment = token.split('.')[1]
        const claims = JSON.parse(atob(segment.replace(/-/g, '+').replace(/_/g, '/')))
        if (Object.hasOwn(claims, 'client_id') || claims.role === 'hybrid_mcp') {
          return Response.json({error:'Use the project-scoped ChatGPT connection.'}, {status:403})
        }
        restricted = claims.role === 'anka_design_only'
        if (!restricted && claims.app_metadata?.workspace_scope === 'design') {
          return Response.json({error:'Sign in again to your workspace.'}, {status:403})
        }
      }
    } catch { /* Existing handler validates malformed credentials. */ }
    if (restricted) {
      if (restrictedPost && request.method === 'POST') return restrictedPost(request)
      return Response.json({error:'Use your design workspace.'}, {status:403})
    }
    return handler(request)
  }
}
