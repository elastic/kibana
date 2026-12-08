/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isDeprecated,
  isEscalationRoute,
  planServicePage,
  planTeamPage,
  planTeams,
  selectServices,
} from './map_pagerduty';
import type { PagerDutyResource } from './pagerduty_client';

const service = (overrides: Partial<PagerDutyResource> & { name: string }): PagerDutyResource => ({
  id: overrides.name,
  status: 'active',
  html_url: `https://acme.pagerduty.com/service-directory/${overrides.name}`,
  teams: [{ id: 't1', summary: 'Checkout' }],
  ...overrides,
});

describe('selectServices', () => {
  it('keeps active owned services and says why it skipped the others', () => {
    const { selected, skipped } = selectServices([
      service({ name: 'checkout' }),
      service({ name: '[DEPRECATED] old-thing' }),
      service({ name: '(deprecated) blueprinter' }),
      service({ name: 'sleeping', status: 'disabled' }),
      service({ name: 'Elasticsearch Leadership Escalation' }),
      service({ name: 'prod-sev1-leadership-escalation' }),
      service({ name: 'orphan', teams: [] }),
      service({ name: 'retired-team-only', teams: [{ id: 't9', summary: '[DEPRECATED] Gone' }] }),
    ]);

    expect(selected.map(({ service: { name } }) => name)).toEqual(['checkout']);
    expect(skipped).toEqual({ deprecated: 2, disabled: 1, escalation: 2, no_team: 2 });
  });

  it('puts the services that paged most recently first', () => {
    const { selected } = selectServices([
      service({ name: 'old', last_incident_timestamp: '2025-01-01T00:00:00Z' }),
      service({ name: 'new', last_incident_timestamp: '2026-12-01T00:00:00Z' }),
    ]);
    expect(selected.map(({ service: { name } }) => name)).toEqual(['new', 'old']);
  });
});

describe('name checks', () => {
  it('recognises retired and escalation names', () => {
    expect(isDeprecated('[DEPRECATED] x')).toBe(true);
    expect(isDeprecated('Deprecated thing')).toBe(true);
    expect(isDeprecated('checkout')).toBe(false);
    expect(isEscalationRoute('Cloud SRE escalations')).toBe(true);
    expect(isEscalationRoute('checkout')).toBe(false);
    // PagerDuty's own type says it is an escalation policy, whatever it is called.
    expect(isEscalationRoute('Primary', 'escalation_policy')).toBe(true);
    expect(isEscalationRoute('Primary', 'service')).toBe(false);
  });
});

describe('planServicePage', () => {
  it('builds a page with the PagerDuty link as evidence and no people or links in the text', () => {
    const page = planServicePage({
      service: service({
        name: 'checkout',
        description: 'Takes orders. Ask jane@example.com or see https://wiki.example.com/x',
      }),
      teamNames: ['Checkout'],
    })!;

    expect(page).toMatchObject({
      entityType: 'service',
      slug: 'checkout',
      evidence: [
        {
          label: 'PagerDuty service: checkout',
          url: 'https://acme.pagerduty.com/service-directory/checkout',
        },
      ],
    });
    expect(page.content).toContain('PagerDuty lists Checkout as the owner.');
    expect(page.content).not.toContain('jane@example.com');
    expect(page.content).not.toContain('https://');
  });

  it('leaves the link out rather than building one when PagerDuty sent none', () => {
    const page = planServicePage({
      service: service({ name: 'checkout', html_url: undefined }),
      teamNames: ['Checkout'],
    })!;
    expect(page.evidence).toEqual([{ label: 'PagerDuty service: checkout' }]);
  });

  it('drops a description that trips the wiki content rules and keeps the page', () => {
    const page = planServicePage({
      service: service({ name: 'checkout', description: 'Incident on 2026-11-07 at 16:54' }),
      teamNames: ['Checkout'],
    })!;
    expect(page.content).toContain('Listed in PagerDuty as checkout.');
    expect(page.content).not.toContain('2026');
  });
});

describe('planTeams and planTeamPage', () => {
  const selected = selectServices([
    service({ name: 'a', teams: [{ id: 't1', summary: 'Checkout' }] }),
    service({ name: 'b', teams: [{ id: 't1', summary: 'Checkout' }] }),
    service({ name: 'c', teams: [{ id: 't2', summary: 'Cart' }] }),
    service({ name: 'd', teams: [{ id: 't3', summary: 'Known Team' }] }),
  ]).selected;
  const teams: PagerDutyResource[] = [
    { id: 't1', name: 'Checkout', html_url: 'https://acme.pagerduty.com/teams/T1' },
    { id: 't2', name: 'Cart', html_url: 'https://acme.pagerduty.com/teams/T2' },
  ];

  it('plans teams busiest first, with their services and PagerDuty link', () => {
    const { plans } = planTeams({ teams, selected, knownTeamSlugs: new Set() });
    expect(plans.map(({ name, services }) => [name, services])).toEqual([
      ['Checkout', ['a', 'b']],
      ['Cart', ['c']],
      ['Known Team', ['d']],
    ]);
    expect(plans[0].url).toBe('https://acme.pagerduty.com/teams/T1');
    expect(plans[0].aliases).toEqual(['PagerDuty: Checkout']);
  });

  it('caps new teams but always keeps a team Nightshift already knows', () => {
    const { plans, skipped } = planTeams({
      teams,
      selected,
      knownTeamSlugs: new Set(['known-team']),
      maxNewTeams: 1,
    });
    expect(plans.map(({ name }) => name)).toEqual(['Checkout', 'Known Team']);
    expect(skipped).toBe(1);
  });

  it('builds a team page that points at the team in PagerDuty', () => {
    const page = planTeamPage({
      name: 'Checkout',
      aliases: [],
      services: [],
      url: 'https://acme.pagerduty.com/teams/T1',
    })!;
    expect(page).toMatchObject({
      entityType: 'team',
      slug: 'checkout',
      evidence: [{ label: 'PagerDuty team: Checkout', url: 'https://acme.pagerduty.com/teams/T1' }],
    });
  });
});
