import { openAiTextOptions } from '../_shared/openaiModelPolicy.js'

export function salesRequestBody(model, input, instructions) {
  return {
    model,
    ...openAiTextOptions(model, 'routine'),
    input: 'Return one JSON object using the format in the instructions.\n' + input,
    instructions,
    store: false,
    max_output_tokens: 900,
    tools: [],
  }
}

export async function salesProviderError(response) {
  const payload = await response.json().catch(() => null)
  const safe = value => typeof value === 'string' && /^[a-zA-Z0-9_.:[\]-]{1,120}$/.test(value) ? value : ''
  const fields = [payload?.error?.code, payload?.error?.param, response.headers.get('x-request-id')].map(safe).filter(Boolean)
  return 'Provider returned HTTP ' + response.status + (fields.length ? ' (' + fields.join(', ') + ')' : '')
}
