import unittest
from uuid import uuid4
from wordpress_drafts import validate_routes, select_route, DraftPipeline


class ProjectRoutes(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.org = str(uuid4())
        self.routes = [dict(organization_id=self.org, project_id=str(uuid4()),
                            origin='https://' + name + '.example.test', site_id=str(uuid4()),
                            user=name, password='synthetic-only') for name in ('anka', 'raahban')]
        self.scope = dict(organization_id=self.org, project_id=self.routes[1]['project_id'],
                          card_kind='engagement_work_item', card_id=str(uuid4()))

    def test_exact_project_and_organization_routing(self):
        validate_routes(self.routes)
        self.assertIs(select_route(self.routes, self.scope), self.routes[1])
        self.assertIsNone(select_route(self.routes, dict(self.scope, organization_id=str(uuid4()))))
        self.assertIsNone(select_route(self.routes, dict(self.scope, project_id=str(uuid4()))))

    def test_ambiguous_or_unsafe_routes_rejected(self):
        with self.assertRaises(ValueError): validate_routes(self.routes + [self.routes[0]])
        for origin in ('http://example.test', 'https://user:secret@example.test', 'https://example.test/path', 'https://example.test?x=1'):
            with self.assertRaises(ValueError): validate_routes([dict(self.routes[0], origin=origin)])

    async def test_grant_for_other_destination_never_sends_credentials(self):
        calls = []
        async def rpc(*args):
            return dict(self.scope, base_url=self.routes[0]['origin'], site_id=self.routes[0]['site_id'], draft_only=True)
        async def receiver(*args): calls.append(args)
        pipeline = DraftPipeline(rpc, receiver, self.routes[1]['origin'], self.routes[1]['site_id'])
        with self.assertRaises(ValueError): await pipeline.read(self.scope)
        self.assertEqual(calls, [])
