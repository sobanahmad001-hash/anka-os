"""Render the exact approved 225 design into editable blocks for its fixed template.
No model calls, CSS, Custom HTML, receiver requests or WordPress writes.
"""
import hashlib
import html
import json
import re

REPLY = '715b6f81-115c-4494-a919-778a59663751'
CHECKSUM = '2574d1d3916e0b8f29159ee859779d221a6eb30b892865c16a7ad58f8b8ec746'
FILE = 'uiZQzLFrbzCC4CLIAWFUKz'
FRAMES = [f'https://www.figma.com/design/{FILE}/?node-id={n}' for n in ('225-4','225-119')]


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()


def block(kind, attrs, markup):
    encoded = json.dumps(attrs, sort_keys=True, separators=(',', ':'), ensure_ascii=False).replace('--', '\\u002d\\u002d').replace('<', '\\u003c').replace('>', '\\u003e')
    attributes = ' ' + encoded if attrs else ''
    return f'<!-- wp:{kind}{attributes} -->\n{markup}\n<!-- /wp:{kind} -->\n'


def group(classname, inner, anchor=None):
    attrs = {'className': classname}
    if anchor:
        attrs['anchor'] = anchor
    identity = f' id="{html.escape(anchor,quote=True)}"' if anchor else ''
    return block('group', attrs, f'<div{identity} class="wp-block-group {classname}">{inner}</div>')


def paragraph(value, classname=''):
    attrs = {'className': classname} if classname else {}
    css = f' class="{classname}"' if classname else ''
    return block('paragraph', attrs, f'<p{css}>{html.escape(value,quote=True)}</p>')


def heading(value, level):
    return block('heading', {'level': level}, f'<h{level} class="wp-block-heading">{html.escape(value,quote=True)}</h{level}>')


def link(action, classname=''):
    attrs = {'className':classname} if classname else {}
    css = f' class="{classname}"' if classname else ''
    return block('paragraph', attrs, f'<p{css}><a href="{html.escape(action["path"],quote=True)}">{html.escape(action["label"],quote=True)}</a></p>')


def render_saved_design(source, approval_id):
    design = source['design']
    proposal = design['proposal']
    checksum = design['payload_checksum']
    if (source['reply_id'] != REPLY or design.get('schema') != 'website_page_design_proposal'
            or design.get('schema_version') != 1 or design.get('status') != 'pending_review'
            or checksum != CHECKSUM or digest(proposal) != checksum):
        raise ValueError('No installed renderer for this exact saved design')
    approvals = [a for a in source['approvals'] if a['id'] == approval_id
                 and a['reply_id'] == source['reply_id'] and a['payload_checksum'] == checksum
                 and all(a[k] == design['scope'][k] for k in ('page_id','project_id','organization_id'))
                 and [a['desktop_url'],a['mobile_url']] == FRAMES]
    if len(approvals) != 1:
        raise ValueError('Exact saved owner approval and rendered frames required')
    content = group('ra225-nav', paragraph(proposal['site']['title'],'ra225-wordmark') +
                    group('ra225-nav-links',''.join(link(a) for a in proposal['site']['navigation'])))
    classes = ['hero','representation','engagement','markets','questions','closing']
    sections = proposal['content']['sections']
    for index, (section, name) in enumerate(zip(sections,classes,strict=True)):
        body = paragraph(section['eyebrow'],'ra225-eyebrow') if section['eyebrow'] else ''
        body += heading(section['heading'], 1 if index == 0 else 2)
        body += ''.join(paragraph(p) for p in section['paragraphs'])
        items = ''.join(group('ra225-item',heading(i['title'],3)+paragraph(i['body'])) for i in section['items'])
        body += group('ra225-grid',items) if name in ('representation','engagement') else items
        actions = ''.join(link(a,'ra225-action ra225-primary' if primary else 'ra225-action')
                          for a,primary in [(section['action'],True),(section['secondary_action'],False)] if a)
        if actions:
            body += group('ra225-actions',actions)
        if index == 0:
            body = group('ra225-hero-copy',body) + group('ra225-architecture','')
        content += group('ra225-section ra225-'+name,body,section['key'])
    content += paragraph(proposal['site']['footer'],'ra225-footer')
    blocks = group('ra-design-225',content)
    return {'title':proposal['content']['title'],'blocks':blocks,
            'render_contract':{'schema':'anka_website_design_blocks','schema_version':1,
                'template':'ra-design-225','reply_id':source['reply_id'],'approval_id':approval_id,
                'payload_checksum':checksum,'scope':design['scope'],
                'blocks_sha256':hashlib.sha256(blocks.encode()).hexdigest(),
                'desktop_url':FRAMES[0],'mobile_url':FRAMES[1],'draft_only':True}}
