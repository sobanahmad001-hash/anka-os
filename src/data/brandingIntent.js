export function brandingIntent(message, projectName) {
  const urls = message.match(/https?:\/\/[^\s<>"']+/gi) || []
  const research = /\b(research|review|analy[sz]e|inspect|audit|explore|visit)\b/i.test(message)
  if (urls.length && (research || message.trim() === urls[0])) {
    if (urls.length > 1) throw Error('Choose one website to research.')
    return {mode: 'research', address: urls[0].replace(/[.,;)]+$/, '')}
  }
  const create = /\b(create|generate|design|prepare|propose|draw|make|give|show|draft|develop|options|concepts|directions)\b/i.test(message)
  if (create && /\blogos?\b/i.test(message)) {
    const named = message.match(/\b(?:named|called|for)\s+["“]([^"”\r\n]{1,80})["”]/i)
    const name = named?.[1] || projectName
    if (!name || name.length > 80 || /[\r\n]/.test(name)) throw Error('Put the public logo name in quotation marks after “for”.')
    return {mode: 'logos', name}
  }
  if (create && /\bmood[ -]?boards?\b/i.test(message)) return {mode: 'directions'}
  return {mode: 'chat'}
}
