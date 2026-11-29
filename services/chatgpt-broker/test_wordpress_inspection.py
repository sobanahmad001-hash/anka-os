import unittest
from unittest.mock import patch
import test_wordpress_routes
from inspect_wordpress_route import inspect, verify_identity, NoRedirect


class Inspection(unittest.TestCase):
    def setUp(self):
        fixture = test_wordpress_routes.ProjectRoutes()
        fixture.setUp()
        self.route, self.scope = fixture.routes[1], fixture.scope
        self.identity = dict(protocol='anka-drafts-v1', scope=self.scope,
            origin=self.route['origin'], site_id=self.route['site_id'],
            draft_only=True, can_publish=False, can_edit_pages=False)

    def test_exact_identity(self):
        self.assertEqual(verify_identity(self.identity, self.route, self.scope), self.identity)

    def test_other_identity_or_broad_account_rejected(self):
        for key, value in [('origin','https://wrong.test'), ('site_id', self.scope['card_id']),
                           ('scope',dict(self.scope,card_id=self.scope['project_id'])),
                           ('protocol','anka-stage-v1'), ('draft_only',False),
                           ('can_publish',True), ('can_edit_pages',True), ('draft_only',1), ('extra','unexpected')]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                verify_identity(dict(self.identity, **{key:value}), self.route, self.scope)

    def test_wrong_route_never_sends_credential(self):
        with patch('urllib.request.build_opener') as transport:
            with self.assertRaises(ValueError):
                inspect(self.route,dict(self.scope,project_id=self.scope['card_id']))
            transport.assert_not_called()

    def test_redirect_denied(self):
        self.assertIsNone(NoRedirect().redirect_request(None,None,302,'',{},'https://wrong.test'))
