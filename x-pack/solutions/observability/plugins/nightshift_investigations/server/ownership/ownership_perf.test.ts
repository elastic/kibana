/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { splitServices, type Team, type WikiLinks } from '../../common/ownership';
import { createOwnershipClient } from './ownership_client';
import { toLegacyTeam } from './legacy';
import { mergeSeenInData } from './seen_in_data';
import {
  computeWikiLinks,
  type LinkTargets,
  type WikiLinkCounts,
  type WikiPageLike,
} from './wiki_links';

/**
 * Micro benchmark at the size of a real space (about 100 teams, 600 services, 600 wiki pages), and
 * a property test that the single-pass wiki links equal the original per-pattern scan.
 * The timings print with `console.info` so a run can be compared before and after a change.
 */

/** The original implementation, kept as the reference the fast one must equal. */
const MIN_MENTION_LENGTH = 4;
const MAX_MENTIONS = 6;
const MAX_WIKI_EVIDENCE = 5;
const words = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
export const referenceWikiLinks = (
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

/** A small deterministic generator, so a failure is reproducible. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const SYLLABLES = [
  'pay',
  'cart',
  'auth',
  'ship',
  'ledger',
  'search',
  'media',
  'notif',
  'user',
  'geo',
];
const VERBS = ['restart', 'rotate', 'debug', 'scale', 'rollback', 'drain', 'inspect', 'fix'];
const FILLER =
  'the service is slow after a deploy and errors rise until the owning team restarts pods then checks latency and queue depth again'.split(
    ' '
  );

const makeData = (seed: number, teamCount: number, serviceCount: number, pageCount: number) => {
  const next = rng(seed);
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)];
  const serviceNames = Array.from(
    { length: serviceCount },
    (_, i) => `${pick(SYLLABLES)}-${pick(SYLLABLES)}-${i}`
  );
  const teams: Team[] = Array.from({ length: teamCount }, (_, i) => {
    const name = `${pick(SYLLABLES)} ${pick(SYLLABLES)} team ${i}`;
    return {
      slug: name.replace(/ /g, '-'),
      name,
      aliases: [`PagerDuty: ${name}`, `${pick(SYLLABLES)}-squad-${i}`],
      status: 'accepted',
      history: [],
      services: serviceNames
        .filter((_n, j) => j % teamCount === i)
        .map((n, k) => ({ name: n, status: k % 11 === 0 ? 'dismissed' : 'accepted' })),
    } as unknown as Team;
  });
  const services = serviceNames.map((name, i) => ({
    name,
    telemetry_names: i % 3 === 0 ? [name.replace(/-/g, '_') + '_v2'] : undefined,
  }));
  const pages: WikiPageLike[] = Array.from({ length: pageCount }, (_, i) => {
    const mentions = Array.from({ length: Math.floor(next() * 4) }, () =>
      next() < 0.5 ? pick(serviceNames) : pick(teams).name
    );
    const filler = Array.from({ length: 25 + Math.floor(next() * 40) }, () => pick(FILLER));
    return {
      id: `page-${i}`,
      entity_type: i % 50 === 0 ? 'service' : pick(['runbook', 'postmortem', 'alert', 'team']),
      title: `${pick(VERBS)} ${mentions[0] ?? pick(SYLLABLES)}`,
      description: [...filler, ...mentions.slice(1)].sort(() => next() - 0.5).join(' '),
      evidence:
        i % 4 === 0 ? [{ source: 'import', label: `Source ${i}`, url: `https://x/${i}` }] : [],
    };
  });
  return { teams, services, pages };
};

const time = <T>(label: string, runs: number, run: () => T) => {
  const durations: number[] = [];
  let result!: T;
  for (let i = 0; i < runs; i++) {
    const start = process.hrtime.bigint();
    result = run();
    durations.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  durations.sort((a, b) => a - b);
  const median = durations[Math.floor(durations.length / 2)];
  // eslint-disable-next-line no-console
  console.info(`BENCH ${label}: median ${median.toFixed(1)} ms over ${runs} runs`);
  return { result, median };
};

describe('benchmark at the size of a real space', () => {
  const { teams, services, pages } = makeData(7, 110, 600, 600);

  it('computeWikiLinks (700+ labels, 600 pages)', () => {
    const labels = teams.length * 3 + services.length;
    expect(labels).toBeGreaterThan(700);
    time('computeWikiLinks', 5, () => computeWikiLinks(pages, { teams, services }));
    time('referenceWikiLinks (original)', 5, () => referenceWikiLinks(pages, { teams, services }));
  });

  it('legacy teams route work: read state, normalise, sort, convert', async () => {
    const attributes = {
      teams: teams.map((team) => ({
        ...team,
        // A page of history per team, as the UI keeps.
        history: Array.from({ length: 50 }, (_, i) => ({
          at: '2026-12-01T00:00:00Z',
          by: 'Ana',
          change: `changed field ${i}`,
        })),
      })),
    };
    const client = createOwnershipClient({
      // Without the short read cache, to time the work of one uncached call.
      stateCacheMs: 0,
      getDeps: () =>
        ({
          savedObjects: {
            getScopedClient: () => ({
              asScopedToNamespace: () => ({
                get: async () => ({ attributes: structuredClone(attributes), version: '1' }),
              }),
            }),
          },
        }) as never,
    });
    const request = {} as never;
    const start = process.hrtime.bigint();
    const runs = 20;
    for (let i = 0; i < runs; i++) {
      (await client.listTeams(request)).filter((t) => t.status !== 'dismissed').map(toLegacyTeam);
    }
    // eslint-disable-next-line no-console
    console.info(
      `BENCH legacy listTeams (incl. structuredClone standing in for the saved object read): mean ${(Number(process.hrtime.bigint() - start) / 1e6 / runs).toFixed(1)} ms over ${runs} runs`
    );
    const startServices = process.hrtime.bigint();
    for (let i = 0; i < runs; i++) {
      await client.listServices(request);
    }
    // eslint-disable-next-line no-console
    console.info(
      `BENCH listServices (state read + toServiceRecord per name): mean ${(Number(process.hrtime.bigint() - startServices) / 1e6 / runs).toFixed(1)} ms over ${runs} runs`
    );
    const records = await client.listServices(request);
    time('mergeSeenInData', 5, () => mergeSeenInData(records, []));
  });
});

describe('computeWikiLinks equals the original scan', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('on random data, seed %s', (seed) => {
    const data = makeData(seed, 12, 60, 80);
    // Make names clash and overlap: shared labels, short labels, punctuation, more than six
    // mentions in one page.
    data.services.push(
      { name: 'ab' } as never,
      { name: 'Cart.Gateway', telemetry_names: ['cart gateway', 'cart-gateway-v2'] } as never
    );
    data.teams[0].aliases.push('cart gateway', 'x');
    data.pages.push(
      {
        id: 'many',
        entity_type: 'runbook',
        title:
          'Cart-Gateway and ' +
          data.services
            .slice(0, 20)
            .map((s) => s.name)
            .join(' '),
      },
      { id: 'dots', entity_type: 'alert', title: 'CART.GATEWAY!!', description: '' }
    );
    const expected = referenceWikiLinks(data.pages, data);
    const actual = computeWikiLinks(data.pages, data);
    expect(actual.services).toEqual(expected.services);
    expect(actual.teams).toEqual(expected.teams);
  });
});
