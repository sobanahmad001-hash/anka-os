import {PROJECT_CHAT_CHANNELS} from './projectChatChannels.js'

// Each underlying read enforces the original project and channel access.
export function workshopConversation(repository) {
  return {
    ...repository,
    async read(scope, options = {}) {
      const pages = await Promise.all(PROJECT_CHAT_CHANNELS.map(({id}) =>
        repository.read({...scope, channel:id}, options)))
      const messages = pages.flatMap(page => page.messages)
        .sort((a,b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
      // Only expose the interval covered by every source. The next read uses
      // the same exclusive timestamp/ID boundary for all four sources.
      const starts = pages.filter(page => page.has_older && page.messages.length)
        .map(page => page.messages[0])
      const start = Math.max(0,...starts.map(first => messages.indexOf(first)))
      const visible = messages.slice(start)
      return {...pages[0], messages:visible, has_older:starts.length>0,
        cursor:visible.length?{created_at:visible[0].created_at,id:visible[0].id}:null}
    },
    recoverReply(scope, original, options) {
      return repository.recoverReply({...scope,channel:original.channel}, original, options)
    },
  }
}

export function brandingRequest(message) {
  return /\b(branding|brand (?:foundation|guidelines?|identity|voice|statement)|vision statement|logo(?:s| suite)?|mood ?boards?|colo[u]?r palette|typography)\b/i.test(message)
}
