import unittest
from uuid import uuid4
from test_wordpress_drafts import DraftRecovery
from work_chat_drafts import WorkChatDrafts
from wordpress_drafts import digest


class BrowserDraftAdapter(DraftRecovery):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        original = self.pipeline
        self.disposable = True
        async def rpc(name, args):
            if name == 'work_chat_wordpress_draft_scope':
                result = await original.rpc('hybrid_wordpress_draft_scope', args)
                return dict(result, target_environment='disposable' if self.disposable else 'production')
            return await original.rpc(name, args)
        self.adapter = WorkChatDrafts(rpc, original.receiver, self.origin, self.site)
        self.command = dict(zip(('request_id','expected_version','title','blocks','change_summary'), self.args[1:]))
        self.approval = digest(dict(scope=self.scope, **self.command))

    async def test_browser_approval_reopen_retry_provenance(self):
        await self.adapter.read(self.scope)
        first = await self.adapter.save(self.scope, self.command, self.approval)
        second = await self.adapter.save(self.scope, self.command, self.approval)
        self.assertEqual(first, second)
        self.assertEqual(self.writes, 1)
        reopened = await self.adapter.read(self.scope)
        self.assertEqual(reopened['version'], first['wordpress']['version'])
        audit = self.work[self.command['request_id']][0]['p_body']
        self.assertIn('signed-in Work Chat', audit)
        self.assertNotIn('scoped GPT staging tool', audit)

    async def test_wrong_approval_and_project_never_write(self):
        with self.assertRaises(PermissionError):
            await self.adapter.save(self.scope, dict(self.command, blocks='Different'), self.approval)
        with self.assertRaises(PermissionError):
            await self.adapter.save(dict(self.scope, project_id=str(uuid4())), self.command, self.approval)
        self.assertEqual(self.writes, 0)

    async def test_production_target_and_revoked_receipt_recovery_denied(self):
        self.disposable = False
        with self.assertRaises(PermissionError):
            await self.adapter.save(self.scope, self.command, self.approval)
        self.assertEqual(self.writes, 0)
        self.disposable = True
        await self.adapter.save(self.scope, self.command, self.approval)
        self.granted = False
        with self.assertRaises(PermissionError):
            await self.adapter.save(self.scope, self.command, self.approval)
        self.assertEqual(self.writes, 1)


if __name__ == '__main__':
    unittest.main()
