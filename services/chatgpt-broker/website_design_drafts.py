"""Execute a saved, owner-approved Website design through the existing receiver."""
from uuid import UUID
from native_website_drafts import RENDERER, STYLE_SIGNATURE, render_native
from website_draft_media import checked_item
from wordpress_drafts import DraftPipeline, validate_scope
from website_design_blocks import render_saved_design


class WebsiteDesignDrafts:
    def __init__(self, rpc, receiver, origin, site_id, binding, original=None):
        self.original = original
        self.rpc, self.binding = rpc, binding

        async def scoped_rpc(name, args):
            if name == 'hybrid_wordpress_draft_scope':
                result = await rpc('website_design_wordpress_scope', binding)
                if result.get('target_environment') != 'approved_design':
                    raise PermissionError('Approved design target required')
                return result
            if name != 'save_hybrid_work_draft':
                raise PermissionError('Unsupported design operation')
            return await rpc(name,args)
        self.pipeline = DraftPipeline(scoped_rpc,receiver,origin,site_id,execution_surface='work_chat')

    async def render(self, scope, transfer=False, expected_version=None):
        validate_scope(scope)
        await self.pipeline.authorize(scope)
        args = {k:v for k,v in self.binding.items() if k != 'p_approval'}
        source = await self.rpc('read_website_design_draft',args)
        design_scope = source['design']['scope']
        if any(scope[k] != design_scope[k] for k in ('organization_id','project_id')) or scope['card_kind'] != 'engagement_work_item' or scope['card_id'] != design_scope['work_item_id']:
            raise PermissionError('Canonical page card required')
        if source['design']['sources']['moodboard'].get('source_mode') != 'native':
            return render_saved_design(source,self.binding['p_approval'])
        approval=next((a for a in source['approvals'] if a['id']==self.binding['p_approval']),None)
        if not approval:
            raise ValueError('Exact owner approval required')
        placements=[]
        if any(m['kind']=='photo_placement' for m in source['design']['proposal']['media']):
            binding=await self.rpc('website_design_image_placements',dict(**args,p_checksum=source['design']['payload_checksum']))
            placements=binding['placements']
        if placements!=approval.get('image_manifest'):
            raise ValueError('The selected imagery changed after owner review')
        # Validate the full design, scope and approval before any media copy.
        rendered=render_native(source,self.binding['p_approval'])
        if not placements:
            return rendered
        draft=await self.pipeline.read(scope)
        self.check_layout(rendered,draft)
        images={}
        missing=[]
        for placement in placements:
            generated=placement.get('source_kind','generated')!='wordpress'
            lookup={'checksum':placement['checksum']} if generated else {'attachment_id':placement['attachment_id']}
            found=await self.pipeline.receiver('read_media',dict(scope=scope,**lookup))
            image=checked_item(found,scope,draft,placement,generated)
            if image is None and transfer:
                if draft['version']!=expected_version:
                    raise ValueError('Draft changed before image transfer')
                if self.original is None:
                    raise ValueError('Original image access unavailable')
                payload=await self.original(scope,placement)
                await self.pipeline.authorize(scope)
                imported=await self.pipeline.receiver('import_media',dict(scope=scope,**payload))
                image=checked_item(imported,scope,draft,placement,True)
                if image is None:
                    raise ValueError('Original image was not imported')
            if image is None:
                missing.append(placement['media_key'])
            else:
                images[placement['media_key']]=image
        rendered=render_native(source,self.binding['p_approval'],images)
        rendered['pending_media']=missing
        return rendered


    @staticmethod
    def check_layout(rendered, draft):
        contract = rendered['render_contract']
        if contract['template'] == RENDERER and draft.get('native_style_signature') != STYLE_SIGNATURE:
            raise ValueError('The bound draft requires the native responsive renderer')
        if any(c in rendered['blocks'] for c in ('an-sticky','an-hover-lift','an-reveal','an-hero-centered','an-hero-immersive')) and draft.get('workspace_interactions') != 'anka-native-interactions-v1':
            raise ValueError('Install the reviewed native interactions receiver before executing this version')

    async def prepare(self, scope):
        rendered = await self.render(scope)
        draft = await self.pipeline.read(scope)
        self.check_layout(rendered,draft)
        return dict(rendered,draft=draft,published=False)

    async def save(self, scope, request_id, expected_version):
        UUID(request_id)
        if not expected_version:
            raise ValueError('Read the bound draft before saving')
        rendered = await self.render(scope,transfer=True,expected_version=expected_version)
        expected_layout = None
        if rendered['render_contract']['template'] == RENDERER:
            draft = await self.pipeline.read(scope)
            self.check_layout(rendered,draft)
            expected_layout = dict(post_id=draft['post_id'], style_signature=STYLE_SIGNATURE)
        summary = ('Apply approved Website design '+self.binding['p_reply']+
                   '; approval '+self.binding['p_approval']+'; payload '+rendered['render_contract']['payload_checksum']+
                   '; template '+rendered['render_contract']['template']+'; draft only')
        receipt = await self.pipeline.save(scope,request_id,expected_version,rendered['title'],rendered['blocks'],summary,expected_layout=expected_layout)
        return dict(receipt,render_contract=rendered['render_contract'])
