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
            if action not in ('prepare','preview','read','save') or set(body)!=keys:raise ValueError('Exact saved-version operation required')
            for key in ('page_id','version_id','approval_id'):UUID(body[key])
            scope=body['scope'];route=select_route(settings.wordpress_routes,scope)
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
                async def workshop_photo(version):
                    async with client.stream('POST',settings.supabase_url+'/functions/v1/project-figma',headers=api,
                        json=dict(action='workshop-photo',org=scope['organization_id'],project=scope['project_id'],page_id=body['page_id'],version_id=version)) as media:
                        if media.status_code!=200 or media.headers.get('content-type','').split(';')[0]!='application/octet-stream':
                            raise PermissionError('Approved Workshop original unavailable')
                        data=bytearray()
                        async for chunk in media.aiter_bytes():
                            if len(data)+len(chunk)>10*1024*1024:raise ValueError('Workshop photo exceeds supported size')
                            data.extend(chunk)
                        return bytes(data)
                binding=dict(p_org=scope['organization_id'],p_project=scope['project_id'],p_page=body['page_id'],p_version=body['version_id'],p_approval=body['approval_id'])
                grant=(await rpc('website_figma_execution_source',binding))['grant']
                if any(grant.get(key)!=value for key,value in scope.items()):raise PermissionError('Different Work card')
                paired=grant.get('paired_target')
                relay_key=getattr(settings,'paired_draft_relay_key','')
                if paired:
                    UUID(paired)
                    if not relay_key:raise PermissionError('Private draft relay unavailable')
                    route={'origin':grant['base_url'],'site_id':grant['site_id']}
                if not route:raise PermissionError('No project destination')
                async def scoped_receiver(operation,command):
                    if not paired:return await receiver(route,operation,command)
                    if operation not in ('read','read_media','import_media','save','figma_preview') or command['scope']!=scope:
                        raise PermissionError('Unsupported private draft action')
                    payload={'action':'relay','operation':operation,'command':command,'org':binding['p_org'],'project':binding['p_project'],
                             'page':binding['p_page'],'version':binding['p_version'],'approval':binding['p_approval'],'target':paired}
                    async with client.stream('POST',settings.supabase_url+'/functions/v1/website-private-draft',
                            headers={**api,'X-Anka-Draft-Relay':relay_key},json=payload) as response:
                        if response.status_code!=200:raise PermissionError('Private draft unavailable')
                        data=bytearray()
                        async for chunk in response.aiter_bytes():
                            if len(data)+len(chunk)>650000:raise ValueError('Private draft response too large')
                            data.extend(chunk)
                        return json.loads(data)
                adapter=FigmaWebsiteDrafts(rpc,scoped_receiver,route['origin'],route['site_id'],binding,workshop_photo)
                if action=='save':result=await adapter.save(scope,body['request_id'],body['expected_version'])
                elif action=='prepare':result=await adapter.prepare(scope)
                elif action=='preview':result=await adapter.preview(scope)
                else:
                    await adapter.render(scope)
                    result=await adapter.pipeline.read(scope)
                return JSONResponse(result,headers=headers)
        except Exception:
            return JSONResponse({'error':'Figma draft action unavailable. Check the exact owner approval, page destination and installed Figma renderer. Retain the original request for retry.'},status_code=403,headers=headers)
