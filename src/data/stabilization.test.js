import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')

test('old task links remain usable without loading alternate editors',()=>{
 const app=source('App.jsx')
 assert.match(app,/path="sphere\/planning" element={<Navigate to="\/sphere\/events" replace/)
 assert.match(app,/path="sphere\/quick-tasks" element={<Navigate to="\/sphere\/portfolio" replace/)
 assert.doesNotMatch(app,/import\('.+\/(PlanningWorkspace|QuickTasksWorkspace)/)
 const project=source('apps/ProjectEngagementWorkspace.jsx')
 assert.match(project,/<SharedProjectWork /)
 assert.doesNotMatch(project,/legacyWorkEnabled|<ProjectPlanningPanel/)
 const department=source('apps/DepartmentWorkshop.jsx')
 assert.doesNotMatch(department,/delivery\.(createTask|transitionTask)/)
 assert.match(department,/workRecordPath\(kind,item.id\)/)
 assert.match(department,/projectWorkPath\(props.projectId\)/)
})
test('the main Sales desk does not request hidden advanced records or closed deal lists',()=>{
 assert.match(source('apps/SalesWorkspace.jsx'),/if\(!readRecords\)return[\s\S]*const query=buildQuery/)
 assert.match(source('apps/SalesOnlyWorkspace.jsx'),/legacyOpen&&<DealList/)
})
