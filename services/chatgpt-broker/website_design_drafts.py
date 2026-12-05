"""Execute a saved, owner-approved Website design through the existing receiver."""
from wordpress_drafts import DraftPipeline, validate_scope
from website_design_blocks import render_saved_design


class WebsiteDesignDrafts:
    def __init__(self, rpc, receiver, origin, site_id, binding):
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

    async def render(self, scope):
        validate_scope(scope)
        await self.pipeline.authorize(scope)
        args = {k:v for k,v in self.binding.items() if k != 'p_approval'}
        source = await self.rpc('read_website_design_draft',args)
        design_scope = source['design']['scope']
        if any(scope[k] != design_scope[k] for k in ('organization_id','project_id')) or scope['card_kind'] != 'engagement_work_item' or scope['card_id'] != design_scope['work_item_id']:
            raise PermissionError('Canonical page card required')
        return render_saved_design(source,self.binding['p_approval'])

    async def prepare(self, scope):
        rendered = await self.render(scope)
        draft = await self.pipeline.read(scope)
        return dict(rendered,draft=draft,published=False)

    async def save(self, scope, request_id, expected_version):
        if not expected_version:
            raise ValueError('Read the bound draft before saving')
        rendered = await self.render(scope)
        summary = ('Apply approved Website design '+self.binding['p_reply']+
                   '; approval '+self.binding['p_approval']+'; payload '+rendered['render_contract']['payload_checksum']+
                   '; template ra-design-225; draft only')
        receipt = await self.pipeline.save(scope,request_id,expected_version,rendered['title'],rendered['blocks'],summary)
        return dict(receipt,render_contract=rendered['render_contract'])
