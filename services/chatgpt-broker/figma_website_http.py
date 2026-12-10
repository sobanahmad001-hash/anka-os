import json
from uuid import UUID
import httpx2 as httpx
from starlette.responses import JSONResponse, Response
from wordpress_drafts import select_route
from figma_website_drafts import FigmaWebsiteDrafts


def register_figma_website_http(server,settings,receiver,transport=None):
    origins=tuple(settings.work_chat_origins)
    if not origins:return
    @server.custom_route('/website-chat/figma-draft',methods=['POST','OPTIONS'])
    async def figma_draft(request):
        origin=request.headers.get('origin')
        if origin not in origins:return JSONResponse({'error':'Origin denied'},status_code=403)
        headers={'Access-Control-Allow-Origin':origin,'Vary':'Origin','Cache-Control':'no-store'}
        if request.method=='OPTIONS':return Response(status_code=204,headers={**headers,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization, Content-Type'})
        try:
            token=request.headers.get('authorization','')
            if not token.startswith('Bearer ') or len(token)>12000:raise PermissionError('Sign in required')
            raw=bytearray()
            async for chunk in request.stream():
                raw.extend(chunk)
                if len(raw)>8000:raise ValueError('Bounded request required')
            body=json.loads(raw);action=body.get('action');keys={'action','scope','page_id','version_id','approval_id'}
            if action=='save':keys|={'request_id','expected_version'}
            if action not in ('prepare','read','save') or set(body)!=keys:raise ValueError('Exact saved-version operation required')
            for key in ('page_id','version_id','approval_id'):UUID(body[key])
            scope=body['scope'];route=select_route(settings.wordpress_routes,scope)
            if not route:raise PermissionError('No project destination')
            async with httpx.AsyncClient(transport=transport,timeout=40,follow_redirects=False) as client:
                api={'Authorization':token,'apikey':settings.publishable_key}
                user=await client.get(settings.supabase_url+'/auth/v1/user',headers=api)
                if user.status_code!=200 or not user.json().get('id'):raise PermissionError('Sign in required')
                async def rpc(name,args):
                    if name not in ('website_figma_execution_source','save_hybrid_work_draft'):raise PermissionError('Unsupported RPC')
                    result=await client.post(settings.supabase_url+'/rest/v1/rpc/'+name,headers=api,json=args)
                    if result.status_code!=200 or len(result.content)>3000000:raise PermissionError('Current source, approval and target required')
                    value=result.json()
                    if not isinstance(value,dict):raise ValueError('Invalid source or receipt')
                    return value
                async def scoped_receiver(operation,command):return await receiver(route,operation,command)
                binding=dict(p_org=scope['organization_id'],p_project=scope['project_id'],p_page=body['page_id'],p_version=body['version_id'],p_approval=body['approval_id'])
                adapter=FigmaWebsiteDrafts(rpc,scoped_receiver,route['origin'],route['site_id'],binding)
                if action=='save':result=await adapter.save(scope,body['request_id'],body['expected_version'])
                elif action=='prepare':result=await adapter.prepare(scope)
                else:
                    await adapter.render(scope)
                    result=await adapter.pipeline.read(scope)
                return JSONResponse(result,headers=headers)
        except Exception:
            return JSONResponse({'error':'Figma draft action unavailable. Check the exact owner approval, page destination and installed Figma renderer. Retain the original request for retry.'},status_code=403,headers=headers)
