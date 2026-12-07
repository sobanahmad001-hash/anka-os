import json
from uuid import UUID
import httpx2 as httpx
from starlette.responses import JSONResponse, Response
from wordpress_drafts import select_route
from website_draft_media import approved_original
from website_design_drafts import WebsiteDesignDrafts


def register_website_design_http(server, settings, receiver, transport=None):
    # The caller has validated the same exact browser origins for Work Chat.
    origins = tuple(settings.work_chat_origins)
    if not origins:
        return

    @server.custom_route('/website-chat/design-draft',methods=['POST','OPTIONS'])
    async def design_draft(request):
        origin = request.headers.get('origin')
        if origin not in origins:
            return JSONResponse({'error':'Origin denied'},status_code=403)
        headers = {'Access-Control-Allow-Origin':origin,'Vary':'Origin','Cache-Control':'no-store'}
        if request.method == 'OPTIONS':
            return Response(status_code=204,headers={**headers,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization, Content-Type'})
        try:
            token = request.headers.get('authorization','')
            if not token.startswith('Bearer ') or len(token)>12000:
                raise PermissionError('Sign-in required')
            raw = bytearray()
            async for chunk in request.stream():
                raw.extend(chunk)
                if len(raw)>8000:
                    raise ValueError('Bounded request required')
            body=json.loads(raw)
            action=body.get('action')
            expected={'action','scope','page_id','reply_id','approval_id'}
            if action=='save':
                expected|={'request_id','expected_version'}
            if action not in ('prepare','read','save') or set(body)!=expected:
                raise ValueError('Exact saved-design operation required')
            for k in ('page_id','reply_id','approval_id'):
                UUID(body[k])
            scope=body['scope']
            route=select_route(settings.wordpress_routes,scope)
            if not route:
                raise PermissionError('No project route')
            async with httpx.AsyncClient(transport=transport,timeout=30,follow_redirects=False) as client:
                api_headers={'Authorization':token,'apikey':settings.publishable_key}
                user=await client.get(settings.supabase_url+'/auth/v1/user',headers=api_headers)
                if user.status_code!=200 or not user.json().get('id'):
                    raise PermissionError('Sign-in required')
                async def rpc(name,args):
                    if name not in ('website_design_wordpress_scope','read_website_design_draft','website_design_image_placements','moodboard_image_command','save_hybrid_work_draft'):
                        raise PermissionError('Unsupported RPC')
                    response=await client.post(settings.supabase_url+'/rest/v1/rpc/'+name,headers=api_headers,json=args)
                    if response.status_code!=200 or len(response.content)>650000:
                        raise PermissionError('Current design approval and target required')
                    result=response.json()
                    if not isinstance(result,list if name=='moodboard_image_command' else dict):
                        raise ValueError('Invalid receipt')
                    return result
                async def scoped_receiver(operation,command):
                    return await receiver(route,operation,command)
                async def read_original(scope,placement):
                    return await approved_original(client,settings,api_headers,rpc,user.json()['id'],scope,placement)
                binding=dict(p_org=scope['organization_id'],p_project=scope['project_id'],p_page=body['page_id'],p_reply=body['reply_id'],p_approval=body['approval_id'])
                adapter=WebsiteDesignDrafts(rpc,scoped_receiver,route['origin'],route['site_id'],binding,original=read_original)
                if action=='prepare':
                    result=await adapter.prepare(scope)
                elif action=='read':
                    await adapter.render(scope)
                    result=await adapter.pipeline.read(scope)
                else:
                    result=await adapter.save(scope,body['request_id'],body['expected_version'])
                return JSONResponse(result,headers=headers)
        except Exception:
            return JSONResponse({'error':'Saved design draft action unavailable. Check approval, renderer and target access; retain the original request for retry.'},status_code=403,headers=headers)
