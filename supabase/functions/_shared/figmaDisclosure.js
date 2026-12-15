const visibleChildren = node => (node?.children || []).filter(child => child.visible !== false)
export const interactionList = node => node.interactions?.length ? node.interactions : (node.reactions || [])

function parts(node) {
  const roots = visibleChildren(node)
  if (roots.length !== 1 || roots[0].type !== 'FRAME') return null
  const children = visibleChildren(roots[0])
  const questions = children.filter(child => child.type==='FRAME' && child.name==='Question')
  const answers = children.filter(child => child.type==='FRAME' && child.name==='Answer')
  if (questions.length!==1 || answers.length>1) return null
  if (children.some(child=>child!==questions[0] && child!==answers[0] &&
    !(child.type==='RECTANGLE' && !visibleChildren(child).length && !interactionList(child).length && child.absoluteBoundingBox?.height<=2))) return null
  const pieces = visibleChildren(questions[0])
  if (pieces.length!==2 || pieces.some(p=>p.type!=='TEXT'||p.style?.hyperlink||interactionList(p).length)) return null
  if (!['+','−','-'].includes(pieces[1].characters) || !pieces[0].characters?.trim() || pieces[0].characters.length>16000) return null
  if (interactionList(node).length || interactionList(roots[0]).length || interactionList(answers[0]||{}).length) return null
  const actions = interactionList(questions[0])
  const steps = actions[0]?.actions || []
  if (actions.length!==1 || actions[0].trigger?.type!=='ON_CLICK' || steps.length!==1) return null
  const action = steps[0]
  if (action.type!=='NODE' || action.navigation!=='CHANGE_TO' || !action.destinationId) return null
  return {summary:pieces[0].characters,answer:answers[0],destination:action.destinationId,
    label:pieces[0],marker:pieces[1],row:questions[0],body:roots[0],divider:children.find(child=>child.type==='RECTANGLE')}
}

/** Only paired variants in the same component set can supply expanded answer copy. */
export function figmaDisclosure(instance, components) {
  if (instance.type!=='INSTANCE' || !components?.size) return null
  const current = components.get(instance.componentId)
  if (!current || !/^Expanded=(True|False)$/i.test(current.node.name)) return null
  const live = parts(instance), state = parts(current.node)
  if (!live || !state || live.destination!==state.destination) return null
  const target = components.get(live.destination)
  const open = /^Expanded=True$/i.test(current.node.name)
  if (!target || target.setId!==current.setId || target.node.name.toLowerCase()!==(open?'expanded=false':'expanded=true')) return null
  const other = parts(target.node)
  if (!other || other.destination!==instance.componentId || live.summary!==other.summary ||
    Boolean(live.answer)!==open || Boolean(other.answer)===open) return null
  const answer = open ? live.answer : other.answer
  const paragraphs = visibleChildren(answer)
  if (!paragraphs.length || paragraphs.some(n=>n.type!=='TEXT') || !paragraphs.some(n=>n.characters?.trim())) return null
  return {...live,open,answer,sourceComponent:open?instance.componentId:live.destination}
}
