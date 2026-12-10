"""Execute immutable provider-imported Figma versions through the existing draft pipeline."""
import base64
import hashlib
import html
import json
import re
from uuid import UUID
from wordpress_drafts import DraftPipeline
from website_design_blocks import group
from native_website_drafts import STYLE_SIGNATURE, media_blocks

RENDERER = 'anka-figma-blocks-v1'
STYLE_KEYS = {'boxSizing','minWidth','maxWidth','backgroundColor','color','opacity','borderRadius','borderStyle','borderColor','borderWidth','fontSize','fontWeight','fontFamily','lineHeight','letterSpacing','textAlign','whiteSpace','margin','width','height','display','flexDirection','gap','flexWrap','alignItems','justifyContent','padding','minHeight','flexGrow'}

def layer_block(attributes,inner):
    # Match WordPress serialize_block_attributes, including entity/quote escaping.
    encoded=json.dumps(attributes,sort_keys=True,separators=(',',':'),ensure_ascii=False)
    for old,new in [('--','\\u002d\\u002d'),('<','\\u003c'),('>','\\u003e'),('&','\\u0026'),('\\"','\\u0022')]:encoded=encoded.replace(old,new)
    return '<!-- wp:anka/figma-layer '+encoded+' -->\n'+inner+'\n<!-- /wp:anka/figma-layer -->\n'


def render_build(build, images=None):
    if (build.get('schema') != 'anka.figma-website-build.v1' or build.get('renderer') != RENDERER
            or build.get('executable') is not True or any(i['severity']=='blocked' for i in build['issues'])):
        raise ValueError('Resolve unsupported source layers')
    images = images or {}
    count = 0
    def node(n, depth=0):
        nonlocal count
        count += 1
        if depth>30 or count>1600 or not re.fullmatch(r'\d+:\d+', n['id']):
            raise ValueError('Bounded Figma node required')
        style=n['style']
        if not isinstance(style,dict) or set(style)-STYLE_KEYS or any(not re.fullmatch(r'[\w #.,%+-]{0,120}',str(v)) for v in style.values()):
            raise ValueError('Unsupported source style')
        kind=n['kind']
        if kind not in ('group','paragraph','heading','image'):
            raise ValueError('Unsupported source node')
        attrs=dict(nodeId=n['id'],kind=kind)
        if style:attrs['style']=style
        inner=''
        if kind in ('paragraph','heading'):
            # WordPress applies KSES to string attributes as well as markup.
            # Store literal copy as entities; the typed block decodes then escapes it.
            attrs['text']=html.escape(n['text'],quote=True).replace(':','&#58;').replace('=','&#61;')
            if kind=='heading':
                if n['level'] not in range(1,7):raise ValueError('Known heading level required')
                attrs['level']=n['level']
            if n.get('href'):
                if not re.fullmatch(r'(?:https://[^\s<>"\'\\]+|/(?!/)[^\s<>"\'\\]*|#[a-zA-Z][\w-]*)',n['href']):raise ValueError('Safe source link required')
                attrs['href']=n['href']
        elif kind=='image':
            image=images.get(n['asset_id'])
            if not image:raise ValueError('Original image import required')
            inner=media_blocks({},dict(image,alt_text=n['alt']))
        else:
            inner=''.join(node(child,depth+1) for child in n['children'])
        # Dynamic editable layers retain typed layout and text; no arbitrary HTML/CSS block.
        return layer_block(attrs,inner)
    frames=''.join(group('anka-figma-'+mode,node(build['frames'][mode])) for mode in ('desktop','mobile'))
    return group('anka-native-page anka-figma-page',frames)


class FigmaWebsiteDrafts:
    def __init__(self,rpc,receiver,origin,site_id,binding):
        self.rpc,self.binding=rpc,binding
        async def scoped_rpc(name,args):
            if name=='hybrid_wordpress_draft_scope':
                return (await self.source())['grant']
            if name!='save_hybrid_work_draft':raise PermissionError('Unsupported RPC')
            return await rpc(name,args)
        self.pipeline=DraftPipeline(scoped_rpc,receiver,origin,site_id,execution_surface='work_chat')

    async def source(self):
        return await self.rpc('website_figma_execution_source',self.binding)

    async def render(self,scope,transfer=False,expected_version=None):
        await self.pipeline.authorize(scope)
        source=await self.source()
        row=source['source'];e=row['evidence'];build=e['build']
        if (row['id']!=self.binding['p_version'] or row['organization_id']!=scope['organization_id'] or row['project_id']!=scope['project_id']
                or e['page_id']!=self.binding['p_page'] or e['work_item_id']!=scope['card_id']
                or source['approval']['id']!=self.binding['p_approval'] or source['approval']['evidence']['checksum']!=e['checksum']):
            raise PermissionError('Exact saved Figma version required')
        draft=await self.pipeline.read(scope)
        if draft.get('figma_renderer')!=RENDERER or draft.get('native_style_signature')!=STYLE_SIGNATURE:
            raise ValueError('Install the reviewed Figma draft renderer on this destination')
        images={};pending=[]
        for asset in build['assets']:
            raw=base64.b64decode(asset['bytes_base64'],validate=True)
            if len(raw)!=asset['byte_length'] or len(raw)>350000 or hashlib.sha256(raw).hexdigest()!=asset['checksum']:
                raise ValueError('Retained Figma asset changed')
            found=await self.pipeline.receiver('read_media',dict(scope=scope,checksum=asset['checksum']))
            item=next((i for i in found.get('items',[]) if i.get('checksum')==asset['checksum']),None)
            if item is None and transfer:
                if draft['version']!=expected_version:raise ValueError('Draft changed before image transfer')
                await self.pipeline.authorize(scope)
                uploaded=await self.pipeline.receiver('import_media',dict(scope=scope,**{k:asset[k] for k in ('bytes_base64','checksum','byte_length','mime_type')}))
                item=uploaded.get('item');found=uploaded
            if any(found.get(k)!=v for k,v in {'scope':scope,'post_id':draft['post_id'],'site_id':draft['site_id'],'origin':draft['origin']}.items()):
                raise ValueError('Asset destination mismatch')
            if item:
                if item['checksum']!=asset['checksum'] or item['byte_length']!=len(raw) or not item['url'].startswith(draft['origin']+'/') or type(item['attachment_id']) is not int:
                    raise ValueError('Asset receipt mismatch')
                images[asset['id']]=item
            else:pending.append(asset['id'])
        blocks=None if pending else render_build(build,images)
        return dict(title=e.get('page_title') or build['frames']['desktop']['name'],blocks=blocks,draft=draft,pending_media=pending,published=False,
                    render_contract=dict(template=RENDERER,version_id=row['id'],payload_checksum=e['checksum'],blocks_sha256=hashlib.sha256(blocks.encode()).hexdigest() if blocks else None))

    async def prepare(self,scope):return await self.render(scope)

    async def save(self,scope,request_id,expected_version):
        UUID(request_id)
        if not expected_version:raise ValueError('Read the draft before execution')
        rendered=await self.render(scope,True,expected_version)
        if rendered['pending_media']:raise ValueError('Original images unavailable')
        summary='Figma version '+self.binding['p_version']+'; approval '+self.binding['p_approval']+'; source '+rendered['render_contract']['payload_checksum']+'; draft only'
        result=await self.pipeline.save(scope,request_id,expected_version,rendered['title'],rendered['blocks'],summary,
           expected_layout=dict(post_id=rendered['draft']['post_id'],style_signature=STYLE_SIGNATURE,figma_renderer=RENDERER))
        return dict(result,render_contract=rendered['render_contract'])
