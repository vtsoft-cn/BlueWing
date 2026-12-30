export function subscriptionUrl(text: string): URL | undefined {
  if (!/^https?:\/\/[^\s]+$/i.test(text)) return;
  try {
    const url = new URL(text);
    if (!url.username && !url.password && url.hostname) return url;
  } catch {}
}

// A bare host:port is a proxy in quick import. Both the input preview and
// the main-process importer must agree before offering to fetch a feed.
export function quickSubscriptionUrl(text: string): URL | undefined {
  const url = subscriptionUrl(text.trim());
  if (!url || (url.port && url.pathname === '/' && !url.search)) return;
  return url;
}
