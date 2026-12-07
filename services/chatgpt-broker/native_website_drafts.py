"""Compile a saved, owner-approved native page proposal to editable Gutenberg blocks."""
import hashlib
import html
import re
from uuid import UUID

from website_design_blocks import block, digest, group, heading, link, paragraph

RENDERER = 'anka-native-desktop-mobile-v1'
STYLE_SIGNATURE = hashlib.sha256(RENDERER.encode()).hexdigest()
FONT_NAMES = {'Georgia':'georgia','Arial':'arial','Inter':'inter',
              'Libre Baskerville':'libre','DM Sans':'dm'}


def number(value, maximum=2048):
    if type(value) is not int or not 0 <= value <= maximum:
        raise ValueError('Unsupported layout value')
    return str(value)


def colour(value):
    if not isinstance(value, str) or not re.fullmatch(r'#[a-fA-F0-9]{6}', value):
        raise ValueError('A six-digit design colour is required')
    return value[1:].lower()


def safe_link(action, css):
    # Anka's design schema accepts exact same-site paths and section anchors.
    path = action['path']
    if not re.fullmatch(r'(?:https://[a-z0-9]+(?:[.-][a-z0-9]+)*/|/(?!/)|#)[a-zA-Z0-9/_#.-]*', path):
        raise ValueError('A reviewed destination is required')
    return link(action, css)


def media_blocks(media, image):
    if image:
        attachment = image['attachment_id']
        signature = 'anka-image-sha-' + image['checksum']
        attrs = {'id':attachment,'className':signature}
        markup = '<figure class="wp-block-image ' + signature + '"><img src="' + html.escape(image['url'],quote=True)
        markup += '" alt="' + html.escape(image['alt_text'],quote=True) + '" class="wp-image-'+str(attachment)+'" /></figure>'
        return block('image',attrs,markup)

    if media['kind'] == 'photo_placement':
        return group('an-photo', paragraph('Photo placement') + paragraph(media['description'])
                     + paragraph('Image pending approval'))
    if media['kind'] != 'threshold_vector':
        raise ValueError('Unsupported saved media')
    art = 'an-vector an-bg-' + colour(media['background']) + ' an-fg-' + colour(media['foreground'])
    return group(art + ' an-stroke-' + number(media['stroke_width'], 20), paragraph(media['description'],'screen-reader-text'))


def responsive_classes(plan):
    classes = []
    for mode in ('desktop','mobile'):
        spec = plan[mode]
        prefix = 'an-' + mode[0] + '-'
        for key, alias in [('heading_size','h'),('body_size','b'),('columns','col'),
                           ('padding_top','pt'),('padding_bottom','pb')]:
            classes.append(prefix + alias + '-' + number(spec[key]))
        if spec['alignment'] not in ('left','center'):
            raise ValueError('Unsupported text alignment')
        classes.append(prefix + 'align-' + spec['alignment'])
    return ' '.join(classes)


def render_blocks(proposal,images):
    tokens, layout, site = proposal['tokens'], proposal['layout'], proposal['site']
    palette = tokens['palette']
    root_class = ['anka-native-page']
    for key in ('background','surface','ink','accent','border','muted'):
        root_class.append('an-' + key + '-' + colour(palette[key]))
    for role in ('body','heading'):
        typ = tokens['typography']
        root_class += ['an-' + role + '-' + FONT_NAMES[typ[role+'_family']],
                       'an-' + role + 'w-' + number(typ[role+'_weight'], 900)]
    root_class += ['an-unit-' + number(tokens['spacing_unit']), 'an-radius-' + number(tokens['radius'])]
    for mode in ('desktop','mobile'):
        vp = layout[mode]
        root_class += ['an-' + mode[0] + '-gutter-' + number(vp['gutter']),
                       'an-' + mode[0] + '-width-' + number(vp.get('max_content_width',vp['width']))]
    nav = ''.join(safe_link(a,'an-nav-link') for a in site['navigation'])
    output = group('an-header', group('an-inner',paragraph(site['title'],'an-wordmark') + group('an-nav',nav)))
    content = {s['key']:s for s in proposal['content']['sections']}
    media = {m['key']:m for m in proposal['media']}
    order = [s['source_key'] for s in layout['sections']]
    if len(order) != len(content) or set(order) != content.keys():
        raise ValueError('Every approved section must render exactly once')
    for index, plan in enumerate(layout['sections']):
        section = content[plan['source_key']]
        anchor = section['key']
        if not re.fullmatch('[a-z][a-z0-9_-]{0,63}',anchor):
            raise ValueError('Invalid section anchor')
        body = paragraph(section['eyebrow'],'an-eyebrow') if section['eyebrow'] else ''
        body += heading(section['heading'], 1 if index == 0 else 2)
        body += ''.join(paragraph(p) for p in section['paragraphs'])
        items = ''
        for i in section['items']:
            if plan['component'] == 'faq':
                # Native Gutenberg details are editable and keyboard accessible.
                items += block('details', {}, '<details class="wp-block-details"><summary>' +
                               html.escape(i['title']) + '</summary>' + paragraph(i['body']) + '</details>')
            else:
                items += group('an-item',heading(i['title'],3) + paragraph(i['body']))
        if items:
            body += group('an-items',items)
        actions = ''.join(safe_link(section[k], css) for k,css in [('action','an-primary'),('secondary_action','an-secondary')] if section[k])
        if actions:
            body += group('an-actions',actions)
        visual = media_blocks(media[plan['media_key']],images.get(plan['media_key'])) if plan.get('media_key') else ''
        surface = plan['surface']
        if surface not in palette:
            raise ValueError('Unknown section surface')
        inner = 'an-inner an-split' if visual and plan['desktop']['columns'] > 1 else 'an-inner'
        effects = plan.get('effects', {})
        if effects and (set(effects) != {'hero','sticky','hover','reveal'} or effects['hero'] not in ('split','centered','immersive') or effects['hover'] not in ('none','lift') or type(effects['sticky']) is not bool or type(effects['reveal']) is not bool):
            raise ValueError('Unsupported section interactions')
        treatments = ((' an-hero-' + effects['hero'] + (' an-sticky' if effects['sticky'] else '')
                      + (' an-hover-lift' if effects['hover'] == 'lift' else '') + (' an-reveal' if effects['reveal'] else '')) if effects else '')
        output += group('an-section an-surface-'+surface+' '+responsive_classes(plan)+treatments,
                        group(inner,group('an-content',body)+visual),anchor)
    output += group('an-footer',group('an-inner',paragraph(site['footer'])))
    return group(' '.join(root_class),output)


def render_native(source, approval_id, images=None):
    design = source['design']
    scope, proposal = design['scope'], design['proposal']
    checksum = design['payload_checksum']
    reply = str(UUID(source['reply_id']))
    if (design['schema'] != 'website_page_design_proposal' or design['schema_version'] != 1
            or design['status'] != 'pending_review' or design['sources']['moodboard'].get('source_mode') != 'native'
            or digest(proposal) != checksum):
        raise ValueError('Native preview source changed')
    approvals = [a for a in source['approvals'] if a['id']==approval_id and a['reply_id']==reply
                 and a['payload_checksum']==checksum and a.get('review_mode')=='native'
                 and a.get('renderer_version')==RENDERER
                 and all(a[k]==scope[k] for k in ('organization_id','project_id','page_id'))]
    if len(approvals)!=1:
        raise ValueError('Exact native desktop and mobile approval required')
    blocks = render_blocks(proposal,images or {})
    if len(blocks.encode()) > 80000:
        raise ValueError('Design exceeds the editable draft limit')
    return dict(title=proposal['content']['title'],blocks=blocks,render_contract=dict(
        schema='anka_website_design_blocks',schema_version=1,template=RENDERER,
        reply_id=reply,approval_id=approval_id,payload_checksum=checksum,scope=scope,
        blocks_sha256=hashlib.sha256(blocks.encode()).hexdigest(), draft_only=True))

