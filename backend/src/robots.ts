interface Group { agents: string[]; rules: { allow: boolean; pattern: string }[]; delay: number }
export function parseRobots(text: string, userAgent: string) {
  const groups: Group[] = []; let group: Group | null = null; let directives = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); const colon = line.indexOf(':'); if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase(), value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!group || directives) { group = { agents: [], rules: [], delay: 0 }; groups.push(group); directives = false; }
      group.agents.push(value.toLowerCase());
    } else if (group) {
      directives = true;
      if ((key === 'allow' || key === 'disallow') && value) group.rules.push({ allow: key === 'allow', pattern: value });
      if (key === 'crawl-delay' && Number.isFinite(Number(value))) group.delay = Math.max(0, Math.min(Number(value) * 1000, 3600000));
    }
  }
  const agent = userAgent.toLowerCase();
  const specificity = (g: Group) => Math.max(-1, ...g.agents.map(a => a === '*' ? 0 : agent.includes(a) ? a.length : -1));
  const maximum = Math.max(-1, ...groups.map(specificity));
  const selected = groups.filter(g => specificity(g) === maximum && maximum >= 0);
  const sitemaps = [...text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(match => match[1]!);
  return { rules: selected.flatMap(g => g.rules), delay: Math.max(0, ...selected.map(g => g.delay)), sitemaps };
}
export function robotsAllows(policy: ReturnType<typeof parseRobots>, url: URL): boolean {
  const target = url.pathname + url.search;
  let best = -1, allowed = true;
  for (const rule of policy.rules) {
    const end = rule.pattern.endsWith('$');
    const source = (end ? rule.pattern.slice(0, -1) : rule.pattern).split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    if (new RegExp(`^${source}${end ? '$' : ''}`).test(target)) {
      const length = rule.pattern.replace(/[*$]/g, '').length;
      if (length > best || length === best && rule.allow) { best = length; allowed = rule.allow; }
    }
  }
  return allowed;
}
