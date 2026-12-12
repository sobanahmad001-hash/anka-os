export function landingPageAvailability(page, health, now = Date.now()) {
  const pending = { label: 'Waiting for live URL verification', url: null };
  if (!page || !health || health.id !== page.id || health.url !== page.url) return pending;
  const source = health.source;
  if (!source || source.url !== page.url || source.meta?.url !== page.url) return pending;
  let url;
  try { url = new URL(page.url); } catch { return pending; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return pending;
  const time = Date.parse(source.observedAt);
  if (!Number.isFinite(time) || time > now) return pending;
  const laterFailure = [[health.audit, 'checkedAt'], [health.observation, 'checkedAt']].some(([check, field]) =>
    check?.state && check.state !== 'observed' && Date.parse(check[field]) >= time);
  if (laterFailure || Date.parse(health.observation?.changedAt) > time || source.meta.status !== 200) return pending;
  if (now - time > 2 * 86400000) return { label: 'Refresh the live URL check', url: null, observedAt: source.observedAt };
  return { label: 'Live URL verified', url: page.url, observedAt: source.observedAt };
}
