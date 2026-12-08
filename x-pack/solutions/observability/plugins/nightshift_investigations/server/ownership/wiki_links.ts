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

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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
  const patterns = targets
    .filter(({ label }) => words(label).length >= MIN_MENTION_LENGTH)
    .sort((a, b) => b.label.length - a.label.length)
    .map(({ id, label }) => ({
      id,
      pattern: new RegExp(`(^| )${escapeRegExp(words(label))}($| )`),
    }));

  const linked = new Map<string, WikiPageLike[]>();
  for (const page of pages) {
    // The team's and service's own pages are the entries' subject, not entries about them.
    if (page.entity_type === 'team' || page.entity_type === 'service') {
      continue;
    }
    const text = words(`${page.title} ${page.description ?? ''}`);
    const hits = new Set<string>();
    for (const { id, pattern } of patterns) {
      if (hits.size >= MAX_MENTIONS) {
        break;
      }
      if (!hits.has(id) && pattern.test(text)) {
        hits.add(id);
      }
    }
    for (const id of hits) {
      linked.set(id, [...(linked.get(id) ?? []), page]);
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
