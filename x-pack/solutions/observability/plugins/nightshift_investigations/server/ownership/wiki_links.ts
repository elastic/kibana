/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { splitServices, type Team, type WikiLinks } from '../../common/ownership';

/**
 * How many wiki entries are linked to each team and service, worked out the way the wiki links
 * them: an entry is about a team or service when its title or description names it (any case, any
 * punctuation), with the same limits the wiki uses. A team also counts the entries linked to the
 * services it owns, as the wiki's team filter does. The team's or service's own page is not an entry.
 */

/** Shorter names ("api", "db") would match half the wiki. */
const MIN_MENTION_LENGTH = 4;
/** An entry naming dozens of services is about none of them in particular. */
const MAX_MENTIONS = 6;
/** Evidence links returned per record: enough to show where it comes from. */
const MAX_WIKI_EVIDENCE = 5;

/** "Ingress-Proxy", "ingress proxy" and "ingress_proxy" all become "ingress proxy". */
const words = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export interface WikiPageLike {
  id: string;
  title: string;
  entity_type: string;
  description?: string;
  evidence?: Array<{ source: string; label?: string; url?: string }>;
}

export interface LinkTargets {
  teams: ReadonlyArray<Pick<Team, 'slug' | 'name' | 'aliases' | 'services'>>;
  /** Every service name there is: owned by a team, standalone, or seen in the data. */
  services: ReadonlyArray<{ name: string; telemetry_names?: string[] }>;
}

export interface WikiLinkCounts {
  teams: Map<string, WikiLinks>;
  services: Map<string, WikiLinks>;
}

const toLinks = (pages: WikiPageLike[]): WikiLinks => {
  const by_type: Record<string, number> = {};
  for (const page of pages) {
    by_type[page.entity_type] = (by_type[page.entity_type] ?? 0) + 1;
  }
  const wiki_evidence = pages
    .flatMap((page) =>
      (page.evidence ?? [])
        .filter(({ label, url }) => label || url)
        .map(({ source, label, url }) => ({
          page_id: page.id,
          page_title: page.title,
          source,
          ...(label ? { label } : {}),
          ...(url ? { url } : {}),
        }))
    )
    .slice(0, MAX_WIKI_EVIDENCE);
  return {
    wiki_count: pages.length,
    wiki_by_type: by_type,
    ...(wiki_evidence.length > 0 ? { wiki_evidence } : {}),
  };
};

/**
 * One pass over the pages: every label is looked up as a run of whole words in the page's text,
 * through a map from normalised label to the targets that carry it. The result is what scanning
 * every label with its own pattern gives (the longest label first, at most MAX_MENTIONS targets
 * per page), without testing hundreds of patterns against every page.
 */
export const computeWikiLinks = (
  pages: readonly WikiPageLike[],
  { teams, services }: LinkTargets
): WikiLinkCounts => {
  const targets: Array<{ id: string; label: string }> = [
    ...teams.flatMap((team) =>
      [team.name, ...team.aliases].map((label) => ({ id: `team:${team.slug}`, label }))
    ),
    ...services.flatMap((service) =>
      [service.name, ...(service.telemetry_names ?? [])].map((label) => ({
        id: `service:${splitServices(service.name)[0] ?? service.name}`,
        label,
      }))
    ),
  ];
  // The order the labels are tried in: longest first, then as listed.
  const ranked = targets
    .map((target, index) => ({ ...target, text: words(target.label), index }))
    .filter(({ text }) => text.length >= MIN_MENTION_LENGTH)
    .sort((a, b) => b.label.length - a.label.length || a.index - b.index);
  const byLabel = new Map<string, Array<{ id: string; rank: number }>>();
  const wordCounts = new Set<number>();
  ranked.forEach(({ id, text }, rank) => {
    const have = byLabel.get(text);
    if (have) {
      have.push({ id, rank });
    } else {
      byLabel.set(text, [{ id, rank }]);
    }
    wordCounts.add(text.split(' ').length);
  });
  const lengths = [...wordCounts].sort((a, b) => a - b);

  const linked = new Map<string, WikiPageLike[]>();
  for (const page of pages) {
    // The team's and service's own pages are the entries' subject, not entries about them.
    if (page.entity_type === 'team' || page.entity_type === 'service') {
      continue;
    }
    const tokens = words(`${page.title} ${page.description ?? ''}`).split(' ');
    // The best (lowest) rank at which each target is named.
    const best = new Map<string, number>();
    for (const size of lengths) {
      for (let at = 0; at + size <= tokens.length; at++) {
        const found = byLabel.get(size === 1 ? tokens[at] : tokens.slice(at, at + size).join(' '));
        for (const { id, rank } of found ?? []) {
          if (rank < (best.get(id) ?? Infinity)) {
            best.set(id, rank);
          }
        }
      }
    }
    const hits = [...best]
      .sort((a, b) => a[1] - b[1])
      .slice(0, MAX_MENTIONS)
      .map(([id]) => id);
    for (const id of hits) {
      const list = linked.get(id);
      if (list) {
        list.push(page);
      } else {
        linked.set(id, [page]);
      }
    }
  }

  const serviceMap = new Map<string, WikiLinks>();
  for (const service of services) {
    const name = splitServices(service.name)[0] ?? service.name;
    serviceMap.set(service.name, toLinks(linked.get(`service:${name}`) ?? []));
  }
  const teamMap = new Map<string, WikiLinks>();
  for (const team of teams) {
    const mine = new Map<string, WikiPageLike>();
    for (const id of [
      `team:${team.slug}`,
      ...team.services
        .filter(({ status }) => status !== 'dismissed')
        .map(({ name }) => `service:${splitServices(name)[0] ?? name}`),
    ]) {
      (linked.get(id) ?? []).forEach((page) => mine.set(page.id, page));
    }
    teamMap.set(team.slug, toLinks([...mine.values()]));
  }
  return { teams: teamMap, services: serviceMap };
};

// ---------------------------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------------------------

const CACHE_TTL_MS = 60 * 1000;
const cache = new Map<string, { at: number; fingerprint: string; links: WikiLinkCounts }>();

/** Cheap: counts, the newest page time, and every name the links depend on. */
const fingerprintOf = (pages: readonly WikiPageLike[], { teams, services }: LinkTargets) => {
  let latest = '';
  for (const page of pages) {
    const at = (page as { updated_at?: string }).updated_at ?? '';
    if (at > latest) {
      latest = at;
    }
  }
  return [
    pages.length,
    latest,
    teams.length,
    services.length,
    teams
      .map(
        (t) =>
          `${t.slug}|${t.name}|${t.aliases.join(',')}|${t.services.map((s) => `${s.name}:${s.status}`).join(',')}`
      )
      .join(';'),
    services.map((s) => `${s.name}|${(s.telemetry_names ?? []).join(',')}`).join(';'),
  ].join('#');
};

/**
 * `computeWikiLinks`, kept for a minute per space. The key also carries a fingerprint of the
 * inputs, so a changed page or record is seen at once; `invalidateWikiLinks` drops it on a write.
 */
export const getWikiLinks = (
  spaceId: string,
  pages: readonly WikiPageLike[],
  targets: LinkTargets,
  now: () => number = Date.now
): WikiLinkCounts => {
  const fingerprint = fingerprintOf(pages, targets);
  const cached = cache.get(spaceId);
  if (cached && cached.fingerprint === fingerprint && now() - cached.at < CACHE_TTL_MS) {
    return cached.links;
  }
  const links = computeWikiLinks(pages, targets);
  cache.set(spaceId, { at: now(), fingerprint, links });
  return links;
};

/** Called on every ownership write. No space drops them all. */
export const invalidateWikiLinks = (spaceId?: string) => {
  if (spaceId === undefined) {
    cache.clear();
  } else {
    cache.delete(spaceId);
  }
};
