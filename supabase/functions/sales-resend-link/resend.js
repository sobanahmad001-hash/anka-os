// The caller's JWT is used for both reads. Never trust a client-supplied
// destination, role, or redirect. A resend cannot create or alter an account.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function resend(body, pending, send, now = Date.now()) {
  if (!uuid.test(body?.member || '') || typeof body.member !== 'string' ||
      typeof body.last_sent !== 'string' || Object.keys(body).some(k => !['member', 'last_sent'].includes(k))) {
    return [400, 'Choose a pending Sales invitation.']
  }
  const member = await pending(body.member)
  if (!member) return [403, 'This invitation is no longer available. Refresh the list.']
  if (!member.email || !Number.isFinite(Date.parse(member.last_sent)) || member.last_sent !== body.last_sent) {
    return [409, 'This invitation changed. Refresh the list before resending.']
  }
  if (now - Date.parse(member.last_sent) < 60000) return [429, 'Wait a minute after the last email before resending.']
  const { error } = await send(member.email)
  if (error?.status === 429 || error?.code === 'over_email_send_rate_limit') {
    return [429, 'Email limit reached. Wait up to an hour before trying again.']
  }
  if (!error) {
    const refreshed = await pending(body.member)
    if (refreshed?.email === member.email && Date.parse(refreshed.last_sent) > Date.parse(member.last_sent)) {
      return [200, 'Setup link sent to ' + member.email + '. Use the newest password recovery email.']
    }
  }
  return [502, 'Sending could not be confirmed. Refresh and check the inbox before retrying.']
}
