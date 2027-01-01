export const MAX_PINNED = 5;
export const MAX_RECENT = 10;

export function normalizeLinks(value) {
  const seen = new Set();
  const pinned = [];
  const recent = [];
  for (const link of Array.isArray(value) ? value : []) {
    if (!link || typeof link.shortCode !== 'string' || !link.shortCode ||
        typeof link.short_url !== 'string' || typeof link.originalUrl !== 'string' ||
        seen.has(link.shortCode)) continue;
    seen.add(link.shortCode);
    if (link.pinned === true && pinned.length < MAX_PINNED) pinned.push(link);
    else if (recent.length < MAX_RECENT) recent.push({ ...link, pinned: false });
  }
  return [...pinned, ...recent];
}

export function readLinks() {
  try { return normalizeLinks(JSON.parse(localStorage.getItem('links'))); }
  catch { return []; }
}

export function addLink(links, link) {
  const previous = links.find(item => item.shortCode === link.shortCode);
  return normalizeLinks([{ ...link, pinned: previous?.pinned === true },
    ...links.filter(item => item.shortCode !== link.shortCode)]);
}

export function togglePin(links, code) {
  const link = links.find(item => item.shortCode === code);
  if (!link) return links;
  if (!link.pinned && links.filter(item => item.pinned).length >= MAX_PINNED) {
    throw new Error('You can pin up to 5 links. Unpin one to save another.');
  }
  // Unpinned favorites return to the front of recent history, not straight out of it.
  return normalizeLinks([{ ...link, pinned: !link.pinned },
    ...links.filter(item => item.shortCode !== code)]);
}
