"""Explicitly authenticated browser route; MCP authentication does not cover it."""
import json
from urllib.parse import urlsplit
import httpx2 as httpx
from starlette.responses import JSONResponse, Response
from wordpress_drafts import select_route
from work_chat_drafts import WorkChatDrafts


def register_work_chat_http(server, settings, receiver, transport=None, *, local_fixture=False):
    origins = tuple(settings.work_chat_origins)
    if not origins:
        return
    for origin in origins:
        parsed = urlsplit(origin)
        loopback = local_fixture and parsed.scheme == 'http' and parsed.hostname in ('127.0.0.1','localhost') and not parsed.username and not parsed.password
        if not loopback and (parsed.scheme != 'https' or not parsed.hostname or parsed.netloc != parsed.hostname or parsed.path or parsed.query or parsed.fragment):
            raise ValueError('Exact HTTPS browser origins required')
        if parsed.path or parsed.query or parsed.fragment:
            raise ValueError('Exact browser origin required')

    @server.custom_route('/work-chat/draft', methods=['POST', 'OPTIONS'])
    async def work_chat_draft(request):
        origin = request.headers.get('origin')
        if origin not in origins:
            return JSONResponse({'error': 'Origin denied'}, status_code=403)
        headers = {'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Cache-Control': 'no-store'}
        if request.method == 'OPTIONS':
            return Response(status_code=204, headers={**headers,
                'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type'})
        try:
            authorization = request.headers.get('authorization', '')
            if not authorization.startswith('Bearer ') or len(authorization) > 12000:
                raise PermissionError('Sign-in required')
            async with httpx.AsyncClient(transport=transport, timeout=20, follow_redirects=False) as client:
                api_headers = {'Authorization': authorization, 'apikey': settings.publishable_key}
                user = await client.get(settings.supabase_url + '/auth/v1/user', headers=api_headers)
                if user.status_code != 200 or not user.json().get('id'):
                    raise PermissionError('Sign-in required')
                raw = bytearray()
                async for chunk in request.stream():
                    raw.extend(chunk)
                    if len(raw) > 100000:
                        raise ValueError('Bounded request required')
                body = json.loads(raw)
                action = body.get('action')
                expected = {'action','scope'} if action in ('authorize','read') else {'action','scope','command','approved_command_sha256'}
                if action not in ('authorize','read','save') or set(body) != expected:
                    raise ValueError('Exact operation required')
                scope = body['scope']
                route = select_route(settings.wordpress_routes, scope)
                if route is None:
                    raise PermissionError('No project route')

                async def rpc(name, arguments):
                    if name not in ('work_chat_wordpress_draft_scope','save_hybrid_work_draft'):
                        raise PermissionError('Unsupported RPC')
                    response = await client.post(settings.supabase_url + '/rest/v1/rpc/' + name,
                                                 headers=api_headers, json=arguments)
                    if response.status_code != 200 or len(response.content) > 650000:
                        raise PermissionError('Current project grant required')
                    result = response.json()
                    if not isinstance(result, dict):
                        raise ValueError('Invalid receipt')
                    return result

                async def scoped_receiver(operation, command):
                    return await receiver(route, operation, command)

                adapter = WorkChatDrafts(rpc, scoped_receiver, route['origin'], route['site_id'])
                if action == 'authorize':
                    await adapter.pipeline.authorize(scope)
                    result = dict(scope=scope, can_read=True, can_save=True, target_environment='disposable')
                elif action == 'read':
                    result = await adapter.read(scope)
                else:
                    result = await adapter.save(scope, body['command'], body['approved_command_sha256'])
                return JSONResponse(result, headers=headers)
        except Exception:
            # Never echo credentials, provider response bodies or draft text.
            return JSONResponse({'error': 'Draft action unavailable. Check access and retain the original request for retry.'},
                                status_code=403, headers=headers)
