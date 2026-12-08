/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  computeWikiLinks,
  getWikiLinks,
  invalidateWikiLinks,
  type WikiPageLike,
} from './wiki_links';

const page = (
  id: string,
  entity_type: string,
  title: string,
  description?: string
): WikiPageLike => ({
  id,
  entity_type,
  title,
  description,
});

const teams = [
  {
    slug: 'checkout',
    name: 'Checkout',
    aliases: ['Checkout Squad'],
    services: [
      { name: 'payments-api', status: 'accepted' as const },
      { name: 'old-thing', status: 'dismissed' as const },
    ],
  },
  { slug: 'calm', name: 'Calm', aliases: [], services: [] },
];
const services = [
  { name: 'payments-api', telemetry_names: ['payments_api_v2'] },
  { name: 'cart' },
  { name: 'old-thing' },
];

const pages = [
  page('wiki_service_payments-api', 'service', 'payments-api'),
  page('wiki_team_checkout', 'team', 'Checkout'),
  {
    ...page('r1', 'runbook', 'Restart Payments API'),
    evidence: [
      {
        source: 'pagerduty-import',
        label: 'PagerDuty service: payments-api',
        url: 'https://pd.example/s/1',
      },
    ],
  },
  page('r2', 'runbook', 'Rotate keys', 'for the payments-api service'),
  page('p1', 'postmortem', 'Outage', 'The Checkout Squad saw errors in payments_api_v2'),
  page('p2', 'postmortem', 'Cart slowdown', 'cart latency'),
  page('x', 'alert', 'Old-Thing down'),
];

describe('computeWikiLinks', () => {
  const links = computeWikiLinks(pages, { teams, services });

  it('counts the entries that name a service, any case or punctuation, with its own page left out', () => {
    expect(links.services.get('payments-api')).toMatchObject({
      wiki_count: 3,
      wiki_by_type: { runbook: 2, postmortem: 1 },
    });
    expect(links.services.get('cart')).toEqual({ wiki_count: 1, wiki_by_type: { postmortem: 1 } });
  });

  it('carries the evidence links stored on the linked entries', () => {
    expect(links.services.get('payments-api')?.wiki_evidence).toEqual([
      {
        page_id: 'r1',
        page_title: 'Restart Payments API',
        source: 'pagerduty-import',
        label: 'PagerDuty service: payments-api',
        url: 'https://pd.example/s/1',
      },
    ]);
    expect(links.services.get('cart')?.wiki_evidence).toBeUndefined();
  });

  it('shows 0 for a service nothing is linked to', () => {
    expect(computeWikiLinks([], { teams, services }).services.get('cart')).toEqual({
      wiki_count: 0,
      wiki_by_type: {},
    });
  });

  it('a team counts entries naming it or its alias, plus those of its live services', () => {
    // p1 names the alias and the telemetry name once each: one entry.
    expect(links.teams.get('checkout')).toMatchObject({
      wiki_count: 3,
      wiki_by_type: { runbook: 2, postmortem: 1 },
    });
    expect(links.teams.get('calm')).toEqual({ wiki_count: 0, wiki_by_type: {} });
  });

  it('a dismissed service does not add its entries to the team', () => {
    expect(links.teams.get('checkout')?.wiki_by_type?.alert).toBeUndefined();
    expect(links.services.get('old-thing')?.wiki_count).toBe(1);
  });

  it('ignores names shorter than four characters', () => {
    const short = computeWikiLinks([page('a', 'runbook', 'The db is slow')], {
      teams: [],
      services: [{ name: 'db' }],
    });
    expect(short.services.get('db')?.wiki_count).toBe(0);
  });
});

describe('getWikiLinks', () => {
  beforeEach(() => invalidateWikiLinks());

  it('keeps the links for a minute per space, until the inputs or a write change them', () => {
    let time = 0;
    const now = () => time;
    const first = getWikiLinks('default', pages, { teams, services }, now);
    expect(getWikiLinks('default', pages, { teams, services }, now)).toBe(first);
    expect(getWikiLinks('other', pages, { teams, services }, now)).not.toBe(first);

    // A new page changes the fingerprint.
    const more = [...pages, { ...page('n', 'runbook', 'Cart notes'), updated_at: '2026-12-02' }];
    const second = getWikiLinks('default', more, { teams, services }, now);
    expect(second).not.toBe(first);
    expect(second.services.get('cart')?.wiki_count).toBe(2);

    // A write drops it.
    invalidateWikiLinks('default');
    expect(getWikiLinks('default', more, { teams, services }, now)).not.toBe(second);

    const third = getWikiLinks('default', more, { teams, services }, now);
    time = 61 * 1000;
    expect(getWikiLinks('default', more, { teams, services }, now)).not.toBe(third);
  });
});
