"""Browser execution adapter. Normal user JWT RPCs, never connector consent reuse.

Transport must supply a verified user's RPC client and a server-configured receiver.
No URL, credential, actor ID, grant or publication flag is accepted from a proposal.
"""
from wordpress_drafts import DraftPipeline, validate_scope, digest


class WorkChatDrafts:
    def __init__(self, rpc, receiver, origin, site_id):
        self.rpc = rpc

        async def scoped_rpc(name, args):
            if name == 'hybrid_wordpress_draft_scope':
                result = await rpc('work_chat_wordpress_draft_scope', args)
                if result.get('target_environment') != 'disposable':
                    raise PermissionError('Disposable Work Chat target required')
                return result
            if name != 'save_hybrid_work_draft':
                raise PermissionError('Unsupported Work Chat operation')
            return await rpc(name, args)

        self.pipeline = DraftPipeline(scoped_rpc, receiver, origin, site_id,
                                      execution_surface='work_chat')

    async def read(self, scope):
        validate_scope(scope)
        return await self.pipeline.read(scope)

    async def save(self, scope, command, approved_command_sha256):
        validate_scope(scope)
        if set(command) != {'request_id', 'expected_version', 'title', 'blocks', 'change_summary'}:
            raise ValueError('Exact supplied edit required')
        if not command['expected_version']:
            raise ValueError('Read the bound disposable page before editing')
        # Approval refers to the complete immutable scope and content, not just
        # a title or an instruction to make arbitrary later changes.
        if approved_command_sha256 != digest(dict(scope=scope, **command)):
            raise PermissionError('Approval does not match the exact edit')
        return await self.pipeline.save(scope, **command)
