"""Read the connected site's eligible image library with a current owner/card target."""
import base64
import hashlib
import json
import re
from uuid import UUID
from urllib.parse import urlsplit
import httpx2 as httpx
from starlette.responses import JSONResponse, Response
from wordpress_drafts import select_route

LIMIT = 12 * 1024 * 1024


def verified_item(item, origin):
    if not isinstance(item, dict):
        raise ValueError('Missing attachment')
    uri = urlsplit(item['url'])
    if (uri.scheme + '://' + uri.netloc != origin or not uri.path.startswith('/') or uri.fragment
            or uri.query or uri.username or uri.password or type(item['attachment_id']) is not int
            or item['attachment_id'] <= 0 or not re.fullmatch('[0-9a-f]{64}', item['checksum'])
            or item['mime_type'] not in ('image/png','image/jpeg') or type(item['byte_length']) is not int
            or not 0 < item['byte_length'] <= LIMIT):
        raise ValueError('Invalid local image receipt')
    return {key:item[key] for key in ('attachment_id','url','checksum','mime_type','byte_length','title','alt')}


def register_website_media_http(server, settings, receiver, transport=None):
    if not settings.work_chat_origins:
        return

    @server.custom_route('/website-chat/media-library', methods=['POST','OPTIONS'])
    async def media_library(request):
        origin = request.headers.get('origin')
        if origin not in settings.work_chat_origins:
            return JSONResponse({'error':'Origin denied'},status_code=403)
        headers = {'Access-Control-Allow-Origin':origin,'Vary':'Origin','Cache-Control':'no-store'}
        if request.method == 'OPTIONS':
            return Response(status_code=204,headers={**headers,'Access-Control-Allow-Methods':'POST',
                'Access-Control-Allow-Headers':'Authorization, Content-Type'})
        try:
            token = request.headers.get('authorization','')
            if not token.startswith('Bearer ') or len(token)>12000:
                raise PermissionError()
            raw = bytearray()
            async for part in request.stream():
                raw.extend(part)
                if len(raw)>8000:
                    raise ValueError()
            data = json.loads(raw)
            action = data['action']
            common={'scope','page_id','reply_id','checksum','action'}
            extras={'list':{'search','offset'},'preview':{'attachment_id','image_checksum'},
                    'select':{'attachment_id','image_checksum','media_key','alt_text','previous'}}
            if action not in extras or set(data)!=common|extras[action]:
                raise ValueError()
            scope = data['scope']
            route = select_route(settings.wordpress_routes,scope)
            if not route or not re.fullmatch('[0-9a-f]{64}',data['checksum']):
                raise PermissionError()
            for key in ['page_id','reply_id']:
                UUID(data[key])
            args=dict(p_org=scope['organization_id'],p_project=scope['project_id'],p_page=data['page_id'],
                      p_reply=data['reply_id'],p_checksum=data['checksum'])
            async with httpx.AsyncClient(transport=transport,timeout=30,follow_redirects=False) as client:
                rpc_headers={'Authorization':token,'apikey':settings.publishable_key}
                async def rpc(name,values):
                    response=await client.post(settings.supabase_url+'/rest/v1/rpc/'+name,headers=rpc_headers,json=values)
                    if response.status_code!=200 or len(response.content)>650000:
                        raise PermissionError()
                    return response.json()
                def check_binding(binding):
                    if (binding.get('origin')!=route['origin'] or binding.get('site_id')!=route['site_id']
                            or binding.get('card_id')!=scope['card_id'] or scope['card_kind']!='engagement_work_item'):
                        raise PermissionError()
                check_binding(await rpc('website_design_media_library_scope',args))
                if action=='list':
                    if not isinstance(data['search'],str) or len(data['search'])>120 or type(data['offset']) is not int or not 0<=data['offset']<=50000:
                        raise ValueError()
                    command=dict(scope=scope,search=data['search'],offset=data['offset'])
                else:
                    if type(data['attachment_id']) is not int or data['attachment_id']<1 or not re.fullmatch('[0-9a-f]{64}',data['image_checksum']):
                        raise ValueError()
                    command=dict(scope=scope,attachment_id=data['attachment_id'])
                response=await receiver(route,'read_media',command)
                if (response.get('scope')!=scope or response.get('origin')!=route['origin'] or response.get('site_id')!=route['site_id']
                        or type(response.get('post_id')) is not int or response['post_id']<1 or len(response['items'])>12):
                    raise ValueError()
                items=[verified_item(v,route['origin']) for v in response['items']]
                if action=='list':
                    return JSONResponse({'items':items,'has_more':response.get('has_more') is True},headers=headers)
                if len(items)!=1 or items[0]['checksum']!=data['image_checksum'] or items[0]['attachment_id']!=data['attachment_id']:
                    raise ValueError()
                item=items[0]
                if action=='preview':
                    # Public delivery can strip metadata or negotiate another image format.
                    # Read the inspected original from the same authenticated draft receiver.
                    source=await receiver(route,'read_media_original',dict(scope=scope,attachment_id=item['attachment_id'],
                                        checksum=item['checksum']))
                    if (source.get('scope')!=scope or any(source.get(k)!=response[k] for k in ('origin','site_id','post_id'))
                            or verified_item(source['item'],route['origin'])!=item):
                        raise ValueError('Original media binding changed')
                    encoded=source.get('bytes_base64')
                    if not isinstance(encoded,str) or len(encoded)!=4*((item['byte_length']+2)//3):
                        raise ValueError('Invalid original size')
                    image=base64.b64decode(encoded,validate=True)
                    if len(image)!=item['byte_length'] or hashlib.sha256(image).hexdigest()!=item['checksum']:
                        raise ValueError('Original verification failed')
                    check_binding(await rpc('website_design_media_library_scope',args))
                    return Response(image,media_type=item['mime_type'],headers={**headers,'X-Content-Type-Options':'nosniff'})

                check_binding(await rpc('website_design_media_library_scope',args))
                proof={key:item[key] for key in ('attachment_id','url','checksum','mime_type','byte_length')}
                proof.update(site_id=route['site_id'],origin=route['origin'])
                result=await rpc('save_website_design_site_image',{**args,'p_media_key':data['media_key'],'p_image':proof,
                    'p_alt':data['alt_text'],'p_previous':data['previous']})
                return JSONResponse(result,headers=headers)
        except (KeyError,TypeError,ValueError):
            return JSONResponse({'error':'Image selection changed; reopen the Website media library.'},status_code=400,headers=headers)
        except Exception:
            return JSONResponse({'error':'Website media library unavailable for this signed-in owner and page.'},status_code=403,headers=headers)
