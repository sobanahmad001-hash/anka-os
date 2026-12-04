import { homepageFile, homepageProject, homepageCard } from './homepageFigmaExports.js'

const page = '974cc88a-f8a6-4b57-9989-9ca544e9fb87'
const organization = '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'

export async function readHomepageJob(client, project) {
  if (project.id !== homepageProject || project.organization_id !== organization) {
    throw Error('Open the Raahbaan Homepage card to render its Website design.')
  }
  const { data, error } = await client.rpc('read_website_page_design', {
    p_org: organization, p_project: homepageProject, p_page: page,
  })
  if (error) throw error
  const row = data?.[0]
  const design = row?.evidence?.design
  const scope = design?.scope
  const board = design?.sources?.moodboard
  const research = design?.sources?.research
  if (design?.schema !== 'website_page_design_proposal' || design.schema_version !== 1 ||
      design.status !== 'pending_review' || !design.proposal || !row.evidence.ai_run_id ||
      !row.evidence.request_id || !design.payload_checksum || scope?.organization_id !== organization ||
      scope.project_id !== homepageProject || scope.page_id !== page || scope.work_item_id !== homepageCard ||
      board?.figma_file_key !== homepageFile || board.figma_node_id !== '223:4' ||
      board.version_id !== 'a471f60e-25ed-4c99-be5b-6ead037e092a' ||
      board.approval_id !== '62fe802e-525a-4ffb-8068-f2c3ea5b207d' ||
      research?.reply_id !== '8077d2d5-dc01-4eda-a988-8494cc5e6c92' ||
      research.run_id !== '7b385713-a5ac-4700-bdad-cdb1f6e07156') {
    throw Error('A saved Website design using the selected Homepage research and approved Mood board v4 is required.')
  }
  return { versionId: row.id, ownerId: project.owner_id, proposal: design.proposal }
}
