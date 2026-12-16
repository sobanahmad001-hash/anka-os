"""Execute immutable provider-imported Figma versions through the existing draft pipeline."""
import asyncio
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
PLACEMENT_KEYS={'position','left','top','overflow'}
FIGMA_LAYER_ID = re.compile(r'(?:[0-9]+:[0-9]+|I[0-9]+:[0-9]+(?:;[0-9]+:[0-9]+)+)')
STYLE_KEYS = {'boxSizing','minWidth','maxWidth','backgroundColor','color','opacity','borderRadius','borderStyle','borderColor','borderWidth','fontSize','fontWeight','fontFamily','lineHeight','letterSpacing','textAlign','whiteSpace','margin','width','height','display','flexDirection','gap','flexWrap','alignItems','justifyContent','padding','minHeight','flexGrow'}

def layer_block(attributes,inner):
    # Match WordPress serialize_block_attributes, including entity/quote escaping.
    encoded=json.dumps(attributes,sort_keys=True,separators=(',',':'),ensure_ascii=False)
    for old,new in [('--','\\u002d\\u002d'),('<','\\u003c'),('>','\\u003e'),('&','\\u0026'),('\\"','\\u0022')]:encoded=encoded.replace(old,new)
    return '<!-- wp:anka/figma-layer '+encoded+' -->\n'+inner+'\n<!-- /wp:anka/figma-layer -->\n'


def require_executable_build(build):
    if (build.get('schema') != 'anka.figma-website-build.v1' or build.get('renderer') != RENDERER
            or build.get('executable') is not True or any(i['severity']=='blocked' for i in build['issues'])):
        raise ValueError('Resolve unsupported source layers')

def figma_text_attribute(text):
    # WordPress KSES canonicalizes decimal entities to at least three digits.
    return html.escape(text,quote=True).replace(':','&#058;').replace('=','&#061;')

def render_build(build, images=None):
    require_executable_build(build)
    images = images or {}
    count = 0
    def node(n, depth=0):
        nonlocal count
        count += 1
        if (depth>30 or count>1600 or not isinstance(n.get('id'),str)
                or len(n['id'])>512 or not FIGMA_LAYER_ID.fullmatch(n['id'])):
            raise ValueError('Bounded Figma node required')
        style=n['style']
        if not isinstance(style,dict) or set(style)-STYLE_KEYS-PLACEMENT_KEYS-{'backdropFilter'} or any(
                not re.fullmatch(r'[\w #.,%+-]{0,120}',str(v)) for k,v in style.items() if k!='backdropFilter'):
            raise ValueError('Unsupported source style')
        if 'backdropFilter' in style:
            blur=re.fullmatch(r'blur\((\d{1,3}(?:\.\d{1,2})?)px\)',str(style['backdropFilter']))
            if not blur or float(blur.group(1))>128:raise ValueError('Bounded background blur required')
        if ('position' in style and style['position'] not in ('absolute','relative')
                or 'overflow' in style and style['overflow'] not in ('hidden','visible')):
            raise ValueError('Unsupported source positioning')
        for key in ('left','top'):
            if key in style and (not isinstance(style[key],str) or not re.fullmatch(r'-?\d{1,5}(?:\.\d{1,8})?px',style[key])
                    or abs(float(style[key][:-2]))>32768):
                raise ValueError('Bounded Figma pixel offset required')
        kind=n['kind']
        if kind not in ('group','paragraph','heading','image','paint','video','disclosure'):
            raise ValueError('Unsupported source node')
        attrs=dict(nodeId=n['id'],kind='image' if kind=='video' else kind)
        if style:attrs['style']=style
        inner=''
        if kind in ('paragraph','heading'):
            # WordPress applies KSES to string attributes as well as markup.
            # Store literal copy as entities; the typed block decodes then escapes it.
            attrs['text']=figma_text_attribute(n['text'])
            if kind=='heading':
                if n['level'] not in range(1,7):raise ValueError('Known heading level required')
                attrs['level']=n['level']
            if n.get('href'):
                if not re.fullmatch(r'(?:https://[^\s<>"\'\\]+|/(?!/)[^\s<>"\'\\]*|#[a-zA-Z][\w-]*)',n['href']):raise ValueError('Safe source link required')
                attrs['href']=n['href']
        elif kind=='disclosure':
            summary=n.get('summary')
            if (not isinstance(summary,str) or not summary.strip() or len(summary)>1000
                    or not isinstance(n.get('open'),bool) or not n.get('children')):
                raise ValueError('A reviewed FAQ question, answer and initial state are required')
            attrs['summary']=figma_text_attribute(summary)
            attrs['open']=n['open']
            if 'markerColor' in n:
                if not re.fullmatch(r'#[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?',n['markerColor'] or ''):
                    raise ValueError('A source FAQ marker colour is required')
                attrs['markerColor']=n['markerColor']
            if n.get('menu') is True:
                attrs['menu']=True
            inner=''.join(node(child,depth+1) for child in n['children'])
        elif kind=='video':
            clip,poster=(images.get(n.get(key)) for key in ('asset_id','poster_id'))
            if not clip or not poster or clip.get('mime_type')!='video/mp4' or poster.get('mime_type')!='image/png':
                raise ValueError('Exact local MP4 and poster required')
            classes='anka-video-sha-'+clip['checksum']+'-poster-'+str(poster['attachment_id'])+'-'+poster['checksum']
            attributes={'id':clip['attachment_id'],'className':classes}
            inner='<!-- wp:video '+json.dumps(attributes,separators=(',',':'))+' -->\n'
            inner+='<figure class="wp-block-video '+classes+'"><video controls="controls" preload="metadata" src="'+html.escape(clip['url'],quote=True)+'" poster="'+html.escape(poster['url'],quote=True)+'"></video></figure>\n<!-- /wp:video -->\n'
        elif kind in ('image','paint'):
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
    def __init__(self,rpc,receiver,origin,site_id,binding,workshop_photo=None):
        self.workshop_photo=workshop_photo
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
        require_executable_build(build)
        draft=await self.pipeline.read(scope)
        if draft.get('figma_renderer')!=RENDERER or draft.get('native_style_signature')!=STYLE_SIGNATURE:
            raise ValueError('Install the reviewed Figma draft renderer on this destination')
        if any(a.get('render_role')=='paint' for a in build['assets']) and draft.get('figma_paint_layers') is not True:
            raise ValueError('Update the WordPress connector to render editable content over Figma paint layers.')
        retained=[asset for asset in build['assets'] if not asset.get('workshop')]
        decorative=sum(a.get('render_role')=='artwork' or a.get('render_role')=='paint' and not a.get('image_ref') for a in retained)
        if (len(retained)-decorative>24 or decorative>24 or any(type(a.get('byte_length')) is not int or not 0<a['byte_length']<=350000 for a in retained)
                or sum(a['byte_length'] for a in retained)>1100000):
            raise ValueError('Retained Figma image budget exceeded')
        originals={}
        media=[]
        for asset in build['assets']:
            workshop=asset.get('workshop')
            if workshop:
                version=str(UUID(workshop['version_id']))
                if (not self.workshop_photo or workshop.get('checksum')!=asset['checksum'] or
                        asset.get('mime_type') not in ('image/png','video/mp4')):
                    raise ValueError('Reopen the approved Workshop original')
                if version not in originals:
                    originals[version]=await self.workshop_photo(version)
                raw=originals[version]
                if not 24<=len(raw)<=10*1024*1024:raise ValueError('Unsupported Workshop media size')
                if asset['mime_type']=='video/mp4':
                    if (raw[4:8]!=b'ftyp' or raw[8:12] not in (b'isom',b'iso2',b'mp41',b'mp42',b'avc1',b'M4V ',b'dash')
                            or workshop.get('page_id')!=self.binding['p_page'] or workshop.get('byte_length')!=len(raw)):
                        raise ValueError('Invalid Workshop clip for this page')
                elif not raw.startswith(b'\x89PNG\r\n\x1a\n'):raise ValueError('Invalid Workshop image')
            else:
                raw=base64.b64decode(asset['bytes_base64'],validate=True)
                if len(raw)!=asset['byte_length'] or len(raw)>350000:
                    raise ValueError('Retained Figma asset size changed')
            if hashlib.sha256(raw).hexdigest()!=asset['checksum']:
                raise ValueError('The selected image changed')
            media.append((asset,raw))

        # Only read requests overlap. Each call goes through the existing
        # scoped relay. Results live for this one render of this exact draft.
        destination={'scope':scope,'post_id':draft['post_id'],'site_id':draft['site_id'],'origin':draft['origin']}
        def check_destination(result):
            if any(result.get(key)!=value for key,value in destination.items()):
                raise ValueError('Asset destination mismatch')
            return result
        checks={}
        if not transfer:
            checksums=list(dict.fromkeys(asset['checksum'] for asset,_ in media))
            for offset in range(0,len(checksums),3):
                group=checksums[offset:offset+3]
                responses=await asyncio.gather(*(self.pipeline.receiver('read_media',dict(scope=scope,checksum=sha))
                    for sha in group),return_exceptions=True)
                for sha,result in zip(group,responses):
                    if isinstance(result,BaseException):raise result
                    checks[sha]=check_destination(result)

        images={};pending=[]
        for asset,raw in media:
            sha=asset['checksum']
            if sha not in checks:
                checks[sha]=check_destination(await self.pipeline.receiver('read_media',dict(scope=scope,checksum=sha)))
            found=checks[sha]
            item=next((i for i in found.get('items',[]) if i.get('checksum')==asset['checksum']),None)
            if item is None and transfer:
                if draft['version']!=expected_version:raise ValueError('Draft changed before image transfer')
                await self.pipeline.authorize(scope)
                uploaded=await self.pipeline.receiver('import_media',dict(scope=scope,bytes_base64=base64.b64encode(raw).decode('ascii'),
                    checksum=asset['checksum'],byte_length=len(raw),mime_type=asset['mime_type']))
                found=check_destination(uploaded)
                item=found.get('item')
            if item:
                if item['checksum']!=asset['checksum'] or item['byte_length']!=len(raw) or not item['url'].startswith(draft['origin']+'/') or type(item['attachment_id']) is not int:
                    raise ValueError('Asset receipt mismatch')
                if item.get('mime_type',asset['mime_type'])!=asset['mime_type']:raise ValueError('Asset receipt type mismatch')
                images[asset['id']]=dict(item,mime_type=asset['mime_type'])
                if transfer:checks[sha]=dict(found,items=[item])
            else:pending.append(asset['id'])
        blocks=None if pending else render_build(build,images)
        return dict(title=e.get('page_title') or build['frames']['desktop']['name'],blocks=blocks,draft=draft,pending_media=pending,published=False,
                    render_contract=dict(template=RENDERER,version_id=row['id'],payload_checksum=e['checksum'],blocks_sha256=hashlib.sha256(blocks.encode()).hexdigest() if blocks else None))

    async def prepare(self,scope):return await self.render(scope)

    async def preview(self,scope):
        prepared=await self.render(scope)
        draft=prepared['draft'];checksum=prepared['render_contract']['blocks_sha256']
        if not checksum or prepared['blocks']!=draft['blocks'] or prepared['title']!=draft['title']:
            raise ValueError('Save the exact reviewed page before opening its WordPress preview')
        preview=await self.pipeline.receiver('figma_preview',dict(scope=scope,
            expected_version=draft['version'],blocks_sha256=checksum))
        for field in ('scope','origin','site_id','post_id','version'):
            if preview.get(field)!=draft[field]:
                raise ValueError('Scoped WordPress preview mismatch')
        document=preview.get('html')
        if (preview.get('blocks_sha256')!=checksum or not isinstance(document,str)
                or not document.startswith('<!doctype html>') or len(document.encode())>320000):
            raise ValueError('Exact rendered WordPress preview unavailable')
        return preview

    async def save(self,scope,request_id,expected_version):
        UUID(request_id)
        if not expected_version:raise ValueError('Read the draft before execution')
        rendered=await self.render(scope,True,expected_version)
        if rendered['pending_media']:raise ValueError('Original images unavailable')
        summary='Figma version '+self.binding['p_version']+'; approval '+self.binding['p_approval']+'; source '+rendered['render_contract']['payload_checksum']+'; draft only'
        result=await self.pipeline.save(scope,request_id,expected_version,rendered['title'],rendered['blocks'],summary,
           expected_layout=dict(post_id=rendered['draft']['post_id'],style_signature=STYLE_SIGNATURE,figma_renderer=RENDERER))
        return dict(result,render_contract=rendered['render_contract'])
