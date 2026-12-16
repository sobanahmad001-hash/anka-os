import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {assignmentRows,assignmentSource,assignmentTab,legacyWorkEnabled,projectWorkPath,projectWorkTab} from '../config/sphereWork.js'
import {workRecordPath} from './workItemExperience.js'

test('retired paths converge without changing specialist views',()=>{
  assert.equal(legacyWorkEnabled,false)
  for(const tab of ['planning','project-tasks','engagement-work'])assert.equal(projectWorkTab(tab),'work')
  for(const tab of ['tasks','engagement-work'])assert.equal(assignmentTab(tab),'assignments')
  for(const tab of ['website-work','marketing-work','reviews','journey'])assert.equal(projectWorkTab(tab),tab)
  assert.equal(projectWorkPath('a/b'),'/sphere/workspace/projects/a%2Fb?tab=work&workView=list')
  assert.equal(projectWorkPath(null),'/sphere/portfolio')
})
test('same ID across sources retains both links and prioritizes deadlines',()=>{
  const a={id:'same'},b={id:'same',due_date:'2026-12-16'}
  const rows=assignmentRows([a],[b])
  assert.deepEqual(rows.map(r=>r.item),[b,a])
  assert.equal(new Set(rows.map(r=>workRecordPath(r.kind,r.item.id))).size,2)
})
test('assignment editor requires current project, organization, engagement and version',()=>{
  const row={id:'a',organization_id:'o',project_id:'p',engagement_id:'e',row_version:3}
  const workspace={project:{organization_id:'o',id:'p'},engagement:{id:'e'},projectTasks:[row],engagementWorkItems:[row]}
  assert.equal(assignmentSource(workspace,'project_task:a').source,row)
  assert.equal(assignmentSource(workspace,'engagement_work_item:a').source,row)
  for(const key of ['page:a','project_task:a:b','project_task:b'])assert.equal(assignmentSource(workspace,key),null)
  for(const change of [{project_id:'other'},{organization_id:'other'},{engagement_id:'other'},{deleted_at:'today'},{row_version:null}])
    assert.equal(assignmentSource({...workspace,engagementWorkItems:[{...row,...change}]},'engagement_work_item:a'),null)
})
test('old Quick Tasks clients are stopped before writes or generation',()=>{
  const server=readFileSync(new URL('../../supabase/functions/quick-tasks/index.ts',import.meta.url),'utf8')
  assert.match(server,/function quickTasksPaused\(\) \{\s*return true/)
  assert.match(server,/await requireContext\(request\)[^]*?if \(quickTasksPaused\(\)\) return response\(.*410\)[^]*?if \(action === 'copy_general'/)
})

test('retired Quick Tasks rejects authenticated requests before any database or model effect', async () => {
  const {transformSync} = await import('esbuild')
  const code = transformSync(readFileSync(new URL('../../supabase/functions/quick-tasks/index.ts',import.meta.url),'utf8'),
    {loader:'ts',format:'cjs',define:{'import.meta.main':'false'}}).code
  const module={exports:{}}
  const mock = () => ({
    namedKey: ()=>'fixture',
    createClient: () => ({auth:{getUser:async()=>({data:{user:{id:'fixture'}}})}}),
  })
  new Function('module','exports','require','Deno',code)(module,module.exports,mock,{env:{get:()=> 'fixture'}})
  const {handleRequest} = module.exports
  for(const action of ['create','copy_general','append','chat','chat_model','promote','fork','discard','purge']) {
    const response=await handleRequest(new Request('https://example.test',{method:'POST',
      headers:{Authorization:'Bearer fixture'},body:JSON.stringify({action})}))
    assert.equal(response.status,410,action)
  }
  assert.equal((await handleRequest(new Request('https://example.test',{method:'POST',body:'{}'}))).status,401)
})
