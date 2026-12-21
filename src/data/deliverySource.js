// PostgreSQL may serialize an unmatched delivery_sources row as an object
// containing null fields. Never match or approve frames from a partial scan.
export function deliverySource(source) {
  if (!source?.pins || typeof source.pins !== 'object' || Array.isArray(source.pins)) return null
  return ['frames', 'colors', 'fonts', 'notes'].every(key => Array.isArray(source.catalog?.[key]))
    ? source : null
}
