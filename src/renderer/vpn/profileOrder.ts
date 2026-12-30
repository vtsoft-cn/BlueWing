// A presentation preference only. The original profile array is also used
// to break ties between routing rules and must never be reordered in place.
const key = 'bluewing.vpn.displayOrder';

export function readProfileOrder(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) return [...new Set(saved.filter((id): id is string => typeof id === 'string'))];
  } catch { /* The list is still usable when storage is disabled. */ }
  return [];
}

export function saveProfileOrder(order: string[]) {
  if (order.length) localStorage.setItem(key, JSON.stringify(order));
  else localStorage.removeItem(key);
}

export function displayProfiles<T extends {id:string}>(profiles: T[], order: string[]): T[] {
  if (!order.length) return profiles;
  const byId = new Map(profiles.map(p=>[p.id,p]));
  const result: T[] = [];
  for (const id of order) {
    const profile = byId.get(id);
    if (profile) {
      result.push(profile);
      byId.delete(id);
    }
  }
  return result.concat([...byId.values()]);
}

// Filtered moves exchange only visible slots. A hidden company keeps its place.
export function moveVisibleProfile(all: string[], visible: string[], from: number, to: number) {
  if (from === to || !visible[from] || !visible[to]) return all;
  const slots = new Set(visible);
  const moved = visible.slice();
  moved.splice(to,0,...moved.splice(from,1));
  let index = 0;
  return all.map(id=>slots.has(id) ? moved[index++] : id);
}
