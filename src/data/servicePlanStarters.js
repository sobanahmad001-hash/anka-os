// Local form defaults only. Use the active catalogue ID and existing publication flow.
const services = [
  ['design', 'Brand guidelines', 'brand_guidelines', 'Record the governing frames, typography, palette, voice and asset rights'],
  ['design', 'Design handoff', 'design_handoff', 'Document approved copy, responsive frames, interaction states and asset exports'],
  ['content', 'Structure and page inventory', 'page_inventory', 'Reconcile URLs, hierarchy, redirects, navigation and restricted pages'],
  ['content', 'Keyword research', 'keyword_research', 'Document sources, intent, market, demand and overlap with existing pages'],
  ['content', 'Page keyword mapping', 'page_keyword_mapping', 'Map search intent and supporting links to canonical pages and flag exclusions'],
  ['content', 'Blog article', 'blog_article', 'Draft the article with sources, metadata, internal links and call to action'],
  ['content', 'Email copy', 'email_copy', 'Draft subject, preview, body and links for the intended audience without sending'],
  ['content', 'Social post copy', 'social_post_copy', 'Draft channel variants and creative instructions linked to the source card'],
  ['marketing', 'Social calendar', 'social_calendar', 'Reconcile dates, channels and dependencies against existing calendar cards'],
  ['development', 'Functional QA', 'functional_qa', 'Record staging checks for navigation, forms, keyboard access and privacy'],
  ['development', 'Responsive QA', 'responsive_qa', 'Compare staging with approved layouts and record viewport evidence and defects'],
]

export function serviceStarter(service) {
  if (!service?.id || !service.is_active) return null
  const row = services.find(([department, name]) => department === service.department_id && name === service.name)
  if (!row) return null
  const [department_id, name, key, output] = row
  const shared = {department_id, service_id: service.id}
  return {
    preset: {slug: 'sphere_' + key, name, description: output, changeSummary: 'Initial service and review stages', serviceIds: [service.id]},
    steps: [
      {...shared, key, label: output, kind: 'human', depends_on: [], stage_contract: {
        optional: false, output_label: output, reuse_allowed: false,
        required_inputs: [{key:'source', label:'Project Work brief and approved references', kind:'manual'}],
      }},
      {...shared, key: 'review', label: 'Review ' + name.toLowerCase(), kind: 'approval_gate', depends_on: [key],
        stage_contract: {optional:false, output_label:'Record the decision and any revisions. Publication requires separate permission.', reuse_allowed:false, required_inputs:[]}},
    ],
  }
}
