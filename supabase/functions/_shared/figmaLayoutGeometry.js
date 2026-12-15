// Measurements are relative to the selected source frame at each breakpoint.
const containerTypes = new Set(['FRAME', 'GROUP', 'COMPONENT', 'INSTANCE', 'RECTANGLE'])
const autoLayout = node => ['HORIZONTAL', 'VERTICAL'].includes(node?.layoutMode)
const free = node => node?.layoutMode == null || node.layoutMode === 'NONE'
const px = value => Math.round(value * 100) / 100 + 'px'

function box(node) {
  const bounds = node?.absoluteBoundingBox
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return null
  if (bounds.width < 0 || bounds.height < 0 || Math.max(bounds.width, bounds.height) > 32768) return null
  return bounds
}

function offset(node, parent) {
  const child = box(node), origin = box(parent)
  if (!child || !origin || node.rotation || parent.rotation) return null
  const x = child.x - origin.x, y = child.y - origin.y
  if (Math.abs(x) > 32768 || Math.abs(y) > 32768) return null
  // CSS positions children from the inside border edge. The Figma measurements
  // are relative to the outside edge of the frame.
  const stroke = parent.strokes?.find(s => s.visible !== false)
  const border = stroke?.type === 'SOLID' ? (parent.strokeWeight ?? 1) : 0
  if (!Number.isFinite(border) || border < 0 || border > 4096) return null
  if (Math.abs(x-border)>32768 || Math.abs(y-border)>32768) return null
  return {position:'absolute',left:px(x-border),top:px(y-border),width:px(child.width),height:px(child.height),maxWidth:'none'}
}

export function figmaLayoutGeometry(node, parent) {
  const children = (node.children || []).filter(child => child.visible !== false)
  const container = containerTypes.has(node.type), bounds = box(node)
  const freeLayout = Boolean(container && free(node) && children.length && bounds && children.every(child => offset(child,node)))
  const style = {}
  if (container && autoLayout(node) && bounds && node.layoutSizingVertical === 'FIXED') {
    style.height = px(bounds.height)
    // A nested flex item can otherwise surrender its fixed source height to its siblings.
    style.minHeight = style.height
  }
  if (freeLayout || (container && children.some(child => child.layoutPositioning === 'ABSOLUTE' && offset(child,node)))) {
    style.position = 'relative'
    if (freeLayout || node.layoutSizingVertical === 'FIXED') style.height = px(bounds.height)
    if (freeLayout && parent && node.layoutSizingHorizontal !== 'FILL') style.width = px(bounds.width)
  }
  if (container && node.clipsContent === true) style.overflow = 'hidden'
  const placement = parent && (free(parent) || (autoLayout(parent) && node.layoutPositioning === 'ABSOLUTE')) ? offset(node,parent) : null
  if (placement) Object.assign(style, placement)
  return {freeLayout, positioned: Boolean(placement), style}
}
