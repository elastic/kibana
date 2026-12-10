/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lintWikiContent } from '../wiki/lint_content';
import {
  MAX_SUMMARY_LENGTH,
  planPostmortemPage,
  planServicePage,
  planTeams,
  sanitizeSummary,
  serviceNamesFor,
} from './map_rootly';
import type { RootlyResource } from './rootly_client';

const resource = (
  type: string,
  id: string,
  attributes: Record<string, unknown>,
  relationships?: RootlyResource['relationships']
): RootlyResource => ({ id, type, attributes, ...(relationships ? { relationships } : {}) });

const blockingViolations = (text: string) =>
  lintWikiContent(text).filter(({ blocking }) => blocking);

describe('sanitizeSummary', () => {
  it('removes markup, links, e-mail addresses and mentions, which is where people hide', () => {
    const text = sanitizeSummary(
      'Paged <b>@jane.doe</b> and bob@example.com about [the runbook](https://x.io/a) at https://y.io/z. **Checkout** failed.'
    );

    expect(text).toBe('Paged and about the runbook at Checkout failed.');
  });

  it('cuts at a word and marks the cut', () => {
    const text = sanitizeSummary('word '.repeat(200))!;

    expect(text.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH + 1);
    expect(text.endsWith('…')).toBe(true);
  });

  it('gives nothing for empty or trivial text', () => {
    expect(sanitizeSummary(undefined)).toBeUndefined();
    expect(sanitizeSummary('  ')).toBeUndefined();
    expect(sanitizeSummary('<br/>')).toBeUndefined();
  });
});

describe('planPostmortemPage', () => {
  const incident = (attributes: Record<string, unknown>) =>
    resource('incidents', 'a1b2c3d4-0000-0000-0000-000000000000', {
      title: 'Checkout outage',
      sequential_id: 3914,
      severity: { data: { attributes: { name: 'SEV2' } } },
      summary: 'The payment dependency refused connections and checkout failed.',
      ...attributes,
    });

  it('builds a durable page from the incident, never from the retrospective text', () => {
    const plan = planPostmortemPage({
      incident: incident({}),
      serviceNames: ['checkout', 'payment', 'checkout'],
    });

    expect(plan).toMatchObject({
      kind: 'page',
      entityType: 'postmortem',
      slug: 'rootly-incident-3914-checkout-outage',
      title: 'Checkout outage',
      description: 'Rootly retrospective · SEV2 · checkout, payment',
    });
    const { content } = plan as { content: string };
    expect(content).toContain('## Incident summary');
    expect(content).toContain('Severity: SEV2.');
    expect(content).toContain('Services: checkout, payment.');
  });

  it('keeps the page but drops the summary when the summary trips the content rules', () => {
    const plan = planPostmortemPage({
      incident: incident({ summary: 'Started at 2026-12-03T20:07:00Z when 5 pods restarted.' }),
      serviceNames: ['checkout'],
    });

    expect(plan.kind).toBe('page');
    const { content } = plan as { content: string };
    expect(content).not.toContain('2026-12-03');
    expect(content).toContain('Services: checkout.');
  });

  it('skips a page whose title itself names an occurrence', () => {
    const plan = planPostmortemPage({
      incident: incident({ title: 'Outage on 2026-12-03T20:07:00Z' }),
      serviceNames: ['checkout'],
    });

    expect(plan).toEqual({ kind: 'skipped', reason: 'lint' });
  });

  it('every page it builds passes the wiki content rules', () => {
    for (const summary of [undefined, 'Short and durable.', 'Failed at 10:30 UTC again.']) {
      const plan = planPostmortemPage({
        incident: incident({ summary }),
        serviceNames: ['checkout'],
      });
      if (plan.kind === 'page') {
        expect(
          blockingViolations([plan.slug, plan.title, plan.description, plan.content].join('\n'))
        ).toEqual([]);
      }
    }
  });

  it('skips test, example and private incidents', () => {
    for (const attributes of [{ kind: 'test' }, { kind: 'example' }, { private: true }]) {
      expect(planPostmortemPage({ incident: incident(attributes), serviceNames: [] })).toEqual({
        kind: 'skipped',
        reason: 'excluded',
      });
    }
    expect(
      planPostmortemPage({ incident: incident({ kind: 'normal' }), serviceNames: [] }).kind
    ).toBe('page');
  });

  it('needs a title', () => {
    expect(planPostmortemPage({ incident: incident({ title: '' }), serviceNames: [] })).toEqual({
      kind: 'skipped',
      reason: 'no_content',
    });
  });
});

describe('planServicePage', () => {
  it('writes the description and the owner, and no empty headings', () => {
    const withOwner = planServicePage({
      service: resource('services', 's1', {
        name: 'Checkout',
        slug: 'checkout',
        description: 'Takes orders and calls payment.',
      }),
      ownerTeamName: 'Payments',
    }) as { content: string };
    const noOwner = planServicePage({
      service: resource('services', 's2', {
        name: 'Cart',
        slug: 'cart',
        description: 'Holds the basket.',
      }),
    }) as { content: string };

    expect(withOwner.content).toBe(
      '## Overview\nTakes orders and calls payment.\n\n## Ownership\nRootly lists Payments as the owner.'
    );
    expect(noOwner.content).toBe('## Overview\nHolds the basket.');
  });

  it('skips a service that says nothing and has no owner', () => {
    expect(
      planServicePage({
        service: resource('services', 's3', { name: 'Empty', slug: 'empty', description: null }),
      })
    ).toEqual({ kind: 'skipped', reason: 'no_content' });
  });
});

describe('planTeams', () => {
  const team = (id: string, name: string, incidents = 0) =>
    resource('groups', id, { name, incidents_count: incidents });

  it('keeps teams that had incidents, own a service or are already known, and skips the rest', () => {
    const { plans, skipped } = planTeams({
      teams: [
        team('t1', 'Payments', 3),
        team('t2', 'Idle Team', 0),
        team('t3', 'Owner Only', 0),
        team('t4', 'Opex Team', 0),
      ],
      services: [resource('services', 's1', { name: 'ledger', owner_group_ids: ['t3'] })],
      knownTeamSlugs: new Set(['opex-team']),
    });

    expect(plans.map(({ name }) => name).sort()).toEqual(['Opex Team', 'Owner Only', 'Payments']);
    expect(plans.find(({ name }) => name === 'Owner Only')?.services).toEqual(['ledger']);
    expect(plans.every(({ aliases }) => aliases.length === 1)).toBe(true);
    expect(skipped).toBe(1);
  });

  it('links each team and each owned service to a page, with the text read', () => {
    const { plans } = planTeams({
      teams: [team('t3', 'Owner Only', 0)],
      services: [
        resource('services', 's1', {
          name: 'ledger',
          owner_group_ids: ['t3'],
          public_url: 'https://rootly.example/services/ledger',
        }),
        resource('services', 's2', { name: 'audit', owner_group_ids: ['t3'] }),
      ],
      knownTeamSlugs: new Set(),
    });

    const [plan] = plans;
    expect(plan.url).toMatch(/^https:\/\//);
    expect(plan.service_links.ledger).toMatchObject({
      url: 'https://rootly.example/services/ledger',
      evidence: expect.stringContaining('Rootly service: ledger, owner group Owner Only'),
    });
    // A service Rootly sent no page for points at the services list, never the teams list.
    expect(plan.service_links.audit.url).toBe('https://rootly.com/account/services');
  });

  it('skips retired teams, even with incidents', () => {
    const { plans } = planTeams({
      teams: [
        team('t1', '[DEPRECATED] Old Team', 9),
        team('t2', '[Deprecated] Older', 3),
        team('t3', 'Live', 1),
      ],
      services: [],
      knownTeamSlugs: new Set(),
    });

    expect(plans.map(({ name }) => name)).toEqual(['Live']);
  });

  it('caps how many new teams one run adds, busiest first, but never skips a known one', () => {
    const { plans } = planTeams({
      teams: [team('t1', 'A', 9), team('t2', 'B', 8), team('t3', 'C', 7), team('t4', 'Known', 0)],
      services: [],
      knownTeamSlugs: new Set(['known']),
      maxNewTeams: 2,
    });

    expect(plans.map(({ name }) => name)).toEqual(['A', 'B', 'Known']);
  });
});

describe('serviceNamesFor', () => {
  it('resolves an incident’s services from the included rows', () => {
    const incident = resource(
      'incidents',
      'i1',
      {},
      { services: { data: [{ id: 's1' }, { id: 's9' }] } }
    );

    expect(
      serviceNamesFor(incident, [
        resource('services', 's1', { name: 'checkout' }),
        resource('groups', 'g1', { name: 'Payments' }),
      ])
    ).toEqual(['checkout']);
  });
});
