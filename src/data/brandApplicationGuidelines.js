export const brandApplications = {
  website: {
    title: 'Website brand guidelines',
    description: 'How the shared brand appears and behaves across website pages.',
    fields: [
      ['Layout and navigation', 'Page hierarchy, section spacing, navigation and mobile layout.'],
      ['Type and color on screen', 'Heading scale, body text, surface colors and accessible contrast.'],
      ['Imagery and components', 'Hero photographs, image crops, icons, cards and forms.'],
      ['Voice and actions', 'Headlines, button wording and the action visitors should take.'],
      ['Interaction and accessibility', 'Hover, keyboard focus, motion and reduced-motion behavior.'],
    ],
  },
  marketing: {
    title: 'Marketing brand guidelines',
    description: 'How the shared brand appears in campaigns and individual pieces of content.',
    fields: [
      ['Channel and audience', 'Who each channel serves and how the message changes.'],
      ['Voice and messaging', 'Campaign themes, caption style, email subjects and calls to action.'],
      ['Creative formats', 'Layouts for stills, carousels, reels and email.'],
      ['Imagery and motion', 'Photography, crops, graphic treatments, motion and sound.'],
      ['Production and review', 'Logo placement, safe areas, captions, format and export checks.'],
    ],
  },
}

function projectScope(project) {
  return {p_org: project.organization_id, p_project: project.id}
}

function cardScope(project, cardKey) {
  const [p_card_kind, p_card_id] = cardKey.split(':')
  return {...projectScope(project), p_card_kind, p_card_id}
}

function contentVersion(label, title) {
  const prefix = title + ' · draft v'
  if (!label?.startsWith(prefix)) return 0
  const suffix = label.slice(prefix.length)
  return /^[1-9]\d*$/.test(suffix) ? Number(suffix) : 0
}

async function rpc(client, name, args, signal) {
  const query = client.rpc(name, args)
  const result = await (signal ? query.abortSignal(signal) : query)
  if (result.error) throw result.error
  return result.data
}

function latest(assets, title) {
  const versions = assets.filter(asset => asset.kind === 'content')
    .map(asset => ({id:asset.id, number:contentVersion(asset.label, title)}))
    .filter(version => version.number > 0).sort((a, b) => b.number - a.number)
  if (versions.length > 1 && versions[0].number === versions[1].number) {
    throw Error('Several saved documents share this title. Review the versions on the source Work card.')
  }
  return versions[0] || null
}

export async function loadBrandApplication(client, {project, cardKey, kind, signal}) {
  const {title, fields} = brandApplications[kind]
  const list = await rpc(client, 'list_work_card_assets', {
    ...cardScope(project, cardKey), p_offset:0, p_search:'',
  }, signal)
  if (!Array.isArray(list?.attached)) throw Error('The source Work card could not be read.')
  const version = latest(list.attached, title)
  if (!version) return {fields:{}, version:null}
  const record = await rpc(client, 'work_content_version', {...projectScope(project), p_id:version.id}, signal)
  if (record?.id !== version.id || record.title !== title || record.version !== version.number) {
    throw Error('The saved guideline version could not be confirmed.')
  }
  const body = JSON.parse(record.body)
  if (!body || !fields.every(([name]) => typeof body[name] === 'string')) {
    throw Error('This document uses a different format. Open it on the source Work card.')
  }
  return {fields:body, version}
}

// Simultaneous first edits of the same guide must compete for one document.
// Later revisions use a fresh request ID and the server's previous-version check.
async function firstRequestId(project, cardKey, kind) {
  const input = JSON.stringify(['anka.brand-application.v1', project.organization_id, project.id, cardKey, kind])
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)))
  hash[6] = (hash[6] & 0x0f) | 0x80
  hash[8] = (hash[8] & 0x3f) | 0x80
  const hex = Array.from(hash.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-')
}

export async function brandApplicationRequest({project, cardKey, kind, fields, version}) {
  return {
    ...cardScope(project, cardKey), p_title:brandApplications[kind].title,
    p_previous:version?.id || null, p_request:version ? crypto.randomUUID() : await firstRequestId(project, cardKey, kind),
    p_body:JSON.stringify(Object.fromEntries(brandApplications[kind].fields.map(([key]) => [key, fields[key] || '']))),
  }
}

export async function saveBrandApplication(client, request) {
  const receipt = await rpc(client, 'save_hybrid_work_draft', request)
  if (receipt?.version_id !== request.p_request || receipt.project_id !== request.p_project
    || receipt.organization_id !== request.p_org || receipt.card_kind !== request.p_card_kind
    || receipt.card_id !== request.p_card_id) throw Error('The save could not be confirmed. Retry to check the same version.')
  const record = await rpc(client, 'work_content_version', {
    p_org:request.p_org, p_project:request.p_project, p_id:receipt.version_id,
  })
  if (record?.id !== receipt.version_id || record.body !== request.p_body || record.title !== request.p_title
    || record.version !== receipt.version_number) throw Error('The saved version could not be reopened. Retry to check it.')
  return {id:record.id, number:record.version}
}
