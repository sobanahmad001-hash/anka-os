"""Operator-only read-only inspection using configured credentials in place.

No OAuth tokens, database credentials, writes or tool endpoint. Prints only
validated, secret-free identity; a reviewed administrator binds that identity.
"""
import argparse
import json
import os
import urllib.request
import base64
from wordpress_drafts import validate_routes, select_route, validate_scope


def verify_identity(identity, route, scope):
    expected = dict(protocol='anka-drafts-v1', scope=scope, origin=route['origin'],
                    site_id=route['site_id'], draft_only=True,
                    can_publish=False, can_edit_pages=False)
    if (identity != expected or any(type(identity.get(k)) is not bool
                                   for k in ('draft_only', 'can_publish', 'can_edit_pages'))):
        raise ValueError('Exact draft-only receiver identity required')
    return expected


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def inspect(route, scope):
    validate_scope(scope)
    validate_routes([route])
    if select_route([route], scope) is None:
        raise ValueError('Configured project route required')
    auth = base64.b64encode((route['user'] + ':' + route['password']).encode()).decode()
    request = urllib.request.Request(route['origin'] + '/wp-json/anka-drafts/v1/inspect',
        data=json.dumps(dict(scope=scope)).encode(),
        headers={'Authorization': 'Basic ' + auth, 'Content-Type': 'application/json'})
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=20) as response:
        if response.status != 200:
            raise ValueError('Receiver inspection failed')
        data = response.read(8193)
        if len(data) > 8192:
            raise ValueError('Unbounded identity rejected')
        return verify_identity(json.loads(data), route, scope)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    for field in ('organization_id', 'project_id', 'card_kind', 'card_id'):
        parser.add_argument('--' + field.replace('_', '-'), required=True)
    scope = vars(parser.parse_args())
    try:
        routes = validate_routes(json.loads(os.environ['BROKER_WORDPRESS_ROUTES']))
        route = select_route(routes, scope)
        if route is None:
            raise ValueError('Missing route')
        print(json.dumps(inspect(route, scope), sort_keys=True))
    except Exception:
        # Never print exception payloads or provider responses containing secrets.
        raise SystemExit('Draft receiver inspection failed; no binding or page was changed.')
