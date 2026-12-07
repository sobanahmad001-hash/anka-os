"""Resolve precisely the signed-in owner's saved original, never arbitrary fetch URLs."""
import base64
import hashlib
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit


MAX_BYTES = 12 * 1024 * 1024


async def approved_original(client, settings, api_headers, rpc, actor, scope, placement):
    org = scope['organization_id']
    rows = await rpc('moodboard_image_command',dict(p_org=org,p_project=scope['project_id'],
                     p_card=placement['source_card_id'],p_action='read'))
    saved = next((row for row in rows if row['output_id']==placement['output_id']
                  and row['checksum']==placement['checksum'] and row.get('approved_at')),None)
    if not saved:
        raise ValueError('Original approval unavailable')
    job = saved['job']
    response = await client.post(settings.supabase_url+'/functions/v1/design-workshop',headers=api_headers,
        json=dict(organization_id=org,action='sign_media_generation',operation_key=job['operation_key']))
    if response.status_code!=200 or len(response.content)>650000:
        raise ValueError('Original signer unavailable')
    signed = response.json()['data']
    if (signed.get('id')!=job['id'] or signed.get('operation_key')!=job['operation_key']
            or signed.get('status')!='ready' or signed.get('request')!=job['request']
            or signed['request'].get('organization_id')!=org):
        raise ValueError('Original request changed')
    output = next((r for r in signed['outputs'] if r['id']==placement['output_id']
                   and r['checksum']==placement['checksum']),None)
    if not output or output['mime_type'] not in ('image/jpeg','image/png'):
        raise ValueError('Original image required')
    size = output['byte_length']
    ext = output['extension']
    if (type(size) is not int or not 1<=size<=MAX_BYTES or ext not in
            ({'jpg','jpeg'} if output['mime_type']=='image/jpeg' else {'png'})):
        raise ValueError('Original format or size unavailable')
    output_ref = re.fullmatch(re.escape(job['id']) + r':([0-9])',output['id'])
    if not output_ref or datetime.fromisoformat(output['expires_at'].replace('Z','+00:00'))<=datetime.now(timezone.utc):
        raise ValueError('Expired or unrecognized original')
    filename = output_ref.group(1)+'.'+ext
    url = urlsplit(output['signed_url'])
    host = urlsplit(settings.supabase_url)
    path = f'/storage/v1/object/sign/design-generated-media/{org}/private/{actor}/media/{job["id"]}/{filename}'
    if (url.scheme!='https' or url.netloc!=host.netloc or url.path!=path or url.username
            or url.password or url.fragment or not url.query):
        raise ValueError('Original must use scoped project storage')
    raw = bytearray()
    async with client.stream('GET',url.geturl(),follow_redirects=False) as download:
        if download.status_code!=200:
            raise ValueError('Original unavailable')
        async for chunk in download.aiter_bytes():
            if len(raw)+len(chunk)>size:
                raise ValueError('Original exceeded expected size')
            raw.extend(chunk)
    if len(raw)!=size or hashlib.sha256(raw).hexdigest()!=placement['checksum']:
        raise ValueError('Original bytes changed')
    return dict(checksum=placement['checksum'],mime_type=output['mime_type'],byte_length=size,
                bytes_base64=base64.b64encode(raw).decode('ascii'))


def checked_item(result, scope, draft, placement, generated):
    if (result.get('scope')!=scope or any(result.get(k)!=draft[k] for k in ('site_id','origin','post_id'))):
        raise ValueError('Receiver media scope changed')
    if 'item' in result:
        items=[result['item']]
    else:
        items=result['items']
    if not items and generated:
        return None
    if len(items)!=1:
        raise ValueError('Exact original attachment required')
    item=items[0]
    url = urlsplit(item['url'])
    if (item.get('checksum')!=placement['checksum'] or type(item.get('attachment_id')) is not int
            or item['attachment_id']<1 or item.get('mime_type') not in ('image/png','image/jpeg')
            or type(item.get('byte_length')) is not int or not 1<=item['byte_length']<=MAX_BYTES
            or url.scheme!='https' or url.netloc!=urlsplit(draft['origin']).netloc or url.username or url.password
            or url.query or url.fragment or not url.path.startswith('/') or not url.path.strip('/')):
        raise ValueError('Receiver returned another image')
    if not generated and (placement['origin']!=draft['origin'] or placement['site_id']!=draft['site_id']
            or any(placement[k]!=item[k] for k in ('attachment_id','url','mime_type','byte_length'))):
        raise ValueError('Selected WordPress original changed')
    return dict(attachment_id=item['attachment_id'],url=item['url'],alt_text=placement['alt_text'],checksum=placement['checksum'])
