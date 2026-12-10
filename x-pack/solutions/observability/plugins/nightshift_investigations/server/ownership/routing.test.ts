/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '../../common/ownership';
import { resolveRouting } from './routing';

const team = (
  slug: string,
  services: Array<[string, 'accepted' | 'suggested' | 'dismissed', string?]>,
  status: Team['status'] = 'accepted'
): Team => ({
  slug,
  name: slug.toUpperCase(),
  status,
  aliases: [],
  history: [],
  services: services.map(([name, linkStatus, source]) => ({
    name,
    status: linkStatus,
    ...(source ? { source } : {}),
  })),
});

const now = new Date('2026-12-09T10:00:00.000Z');

describe('resolveRouting', () => {
  it('routes to the owner of the alerted-on service once the link is accepted', () => {
    const decision = resolveRouting({
      subjectServices: ['Frontend'],
      teams: [team('billing', [['frontend', 'accepted']])],
      now,
    });

    expect(decision.state).toBe('routed');
    expect(decision.responsible).toEqual([
      {
        team_id: 'billing',
        name: 'BILLING',
        role: 'responsible',
        reason: 'alerted_on',
        set_by: 'rule',
        set_at: now.toISOString(),
        service: 'frontend',
      },
    ]);
  });

  it('routes a known service (seen in data, recorded on its own) once a link is accepted', () => {
    const decision = resolveRouting({
      subjectServices: ['frontend'],
      teams: [team('billing', [['frontend', 'accepted']], 'suggested')],
      knownServices: ['frontend'],
    });

    expect(decision.state).toBe('routed');
    expect(decision.responsible.map(({ team_id: id }) => id)).toEqual(['billing']);
  });

  it('does not route on a suggested link; it names the owner to confirm', () => {
    const decision = resolveRouting({
      subjectServices: ['frontend'],
      teams: [team('billing', [['frontend', 'suggested', 'PagerDuty']])],
    });

    expect(decision.state).toBe('owner_not_confirmed');
    expect(decision.responsible).toEqual([]);
    expect(decision.suggested).toEqual([
      {
        team: 'billing',
        name: 'BILLING',
        source: 'PagerDuty',
        service: 'frontend',
        // Even without an observation, the link's source is the proof the UI can show.
        evidence: { source: 'PagerDuty' },
      },
    ]);
  });

  it('carries what the source saw as the evidence of a suggested owner', () => {
    const linked = team('billing', [['frontend', 'suggested', 'GitHub']]);
    linked.services[0].meta = {
      owner: {
        observation: {
          value: 'BILLING',
          source: 'GitHub',
          evidence_source: 'github',
          summary: 'CODEOWNERS lists @elastic/billing for frontend',
          evidence: 'https://github.com/elastic/frontend/blob/main/CODEOWNERS',
          seen_at: '2026-12-01T00:00:00.000Z',
        },
      },
    };

    const decision = resolveRouting({ subjectServices: ['frontend'], teams: [linked] });

    expect(decision.suggested[0].evidence).toEqual({
      source: 'GitHub',
      evidence_source: 'github',
      summary: 'CODEOWNERS lists @elastic/billing for frontend',
      evidence: 'https://github.com/elastic/frontend/blob/main/CODEOWNERS',
      seen_at: '2026-12-01T00:00:00.000Z',
    });
  });

  it('shows the observation that has a link when a later source holds the latest slot', () => {
    const linked = team('billing', [['frontend', 'suggested', 'GitHub']]);
    const github = {
      value: 'BILLING',
      source: 'GitHub',
      evidence_source: 'github',
      evidence: 'CODEOWNERS lists @elastic/billing',
      url: 'https://github.com/elastic/frontend/blob/HEAD/CODEOWNERS',
      seen_at: '2026-12-01T00:00:00.000Z',
    };
    linked.services[0].meta = {
      owner: {
        observation: {
          value: 'BILLING',
          source: 'Nightshift agent',
          seen_at: '2026-12-02T00:00:00.000Z',
        },
        by_source: [github],
      },
    };

    const decision = resolveRouting({ subjectServices: ['frontend'], teams: [linked] });

    expect(decision.suggested[0].evidence).toMatchObject({ source: 'GitHub', url: github.url });
  });

  it('names GitHub and its OWNERS file, not a contact field on the same team, as the proof', () => {
    const linked = team('billing', [['frontend', 'suggested', 'Nightshift agent']]);
    linked.services[0].meta = {
      owner: {
        observation: {
          value: 'BILLING',
          source: 'Nightshift agent',
          evidence_source: 'github',
          evidence: 'GitHub repository https://github.com/elastic/frontend OWNERS.yaml',
          url: 'https://github.com/elastic/frontend/blob/HEAD/OWNERS.yaml',
          seen_at: '2026-12-01T00:00:00.000Z',
        },
      },
    };
    linked.suggestions = [
      {
        id: 'slack',
        field: 'slack_channel',
        value: '#billing',
        source: 'Slack',
        evidence_source: 'slack',
        seen_at: '2026-12-02T00:00:00.000Z',
      },
    ] as Team['suggestions'];

    const decision = resolveRouting({ subjectServices: ['frontend'], teams: [linked] });

    expect(decision.suggested[0].evidence).toMatchObject({
      evidence_source: 'github',
      url: 'https://github.com/elastic/frontend/blob/HEAD/OWNERS.yaml',
    });
  });

  it('uses an owner-field suggestion as proof when the observation is missing', () => {
    const linked = team('billing', [['frontend', 'suggested', 'Rootly']]);
    linked.services[0].suggestions = [
      {
        id: 's1',
        field: 'owner',
        value: 'BILLING',
        source: 'Rootly',
        evidence_source: 'rootly',
        summary: 'Rootly team: Billing',
        evidence: 'Rootly team: Billing https://rootly.com/account/teams',
        seen_at: '2026-12-01T00:00:00.000Z',
      },
    ];

    const decision = resolveRouting({ subjectServices: ['frontend'], teams: [linked] });

    expect(decision.suggested[0]).toMatchObject({
      source: 'Rootly',
      evidence: {
        source: 'Rootly',
        evidence_source: 'rootly',
        summary: 'Rootly team: Billing',
        evidence: 'Rootly team: Billing https://rootly.com/account/teams',
      },
    });
  });

  it('suggests the owner of the first impacted service when the alert names no service', () => {
    const decision = resolveRouting({
      subjectServices: [],
      impactServices: ['kibana', 'elasticsearch'],
      teams: [
        team('kibana', [['kibana', 'suggested', 'PagerDuty']]),
        team('search', [['elasticsearch', 'accepted']]),
      ],
      suggestFor: 'kibana',
    });

    // Suggested, never routed; the owner of the other impacted service is affected.
    expect(decision.state).toBe('owner_not_confirmed');
    expect(decision.service).toBe('kibana');
    expect(decision.responsible).toEqual([]);
    expect(decision.suggested.map(({ team: slug }) => slug)).toEqual(['kibana']);
    expect(decision.affected.map(({ team_id: id }) => id)).toEqual(['search']);
    // The link is already confirmed, so it is not offered as "may own".
    expect(decision.suggestedAffected).toEqual([]);
  });

  it('keeps no_subject when the alert names no service and nobody is suggested', () => {
    const decision = resolveRouting({
      subjectServices: [],
      impactServices: ['kibana'],
      teams: [team('kibana', [['kibana', 'accepted']])],
      suggestFor: 'kibana',
    });

    expect(decision.state).toBe('no_subject');
    expect(decision.responsible).toEqual([]);
    expect(decision.service).toBeUndefined();
  });

  it('lists several suggested owners for a person to pick one', () => {
    const decision = resolveRouting({
      subjectServices: ['frontend'],
      teams: [
        team('billing', [['frontend', 'suggested']]),
        team('web', [['frontend', 'suggested']]),
      ],
    });

    expect(decision.state).toBe('several_suggested');
    expect(decision.suggested.map(({ team: slug }) => slug)).toEqual(['billing', 'web']);
  });

  it('says a recorded service has no owner, and an unrecorded one is not known', () => {
    expect(
      resolveRouting({ subjectServices: ['frontend'], teams: [], knownServices: ['frontend'] })
        .state
    ).toBe('no_owner');
    expect(
      resolveRouting({
        subjectServices: ['frontend'],
        teams: [team('billing', [['frontend', 'dismissed']])],
      }).state
    ).toBe('no_owner');
    expect(resolveRouting({ subjectServices: ['frontend'], teams: [] }).state).toBe('not_recorded');
  });

  it('routes to the fallback team when set and nobody confirmed owns the service', () => {
    const teams = [team('sre', []), team('billing', [['frontend', 'suggested']])];

    const withFallback = resolveRouting({
      subjectServices: ['frontend'],
      teams,
      fallbackTeam: 'sre',
    });
    expect(withFallback.state).toBe('fallback');
    expect(withFallback.responsible).toEqual([
      expect.objectContaining({ team_id: 'sre', reason: 'fallback', service: 'frontend' }),
    ]);
    expect(withFallback.suggested.map(({ team: slug }) => slug)).toEqual(['billing']);

    const empty = resolveRouting({ subjectServices: ['frontend'], teams, fallbackTeam: '' });
    expect(empty.state).toBe('owner_not_confirmed');
    expect(empty.responsible).toEqual([]);

    // An unknown fallback team is no fallback.
    expect(
      resolveRouting({ subjectServices: ['frontend'], teams, fallbackTeam: 'gone' }).responsible
    ).toEqual([]);
  });

  it('never uses the fallback when the owner is confirmed', () => {
    const decision = resolveRouting({
      subjectServices: ['frontend'],
      teams: [team('sre', []), team('billing', [['frontend', 'accepted']])],
      fallbackTeam: 'sre',
    });
    expect(decision.responsible.map(({ team_id: id }) => id)).toEqual(['billing']);
  });

  it('makes owners of impacted services affected, suggested ones included, never responsible', () => {
    const decision = resolveRouting({
      subjectServices: ['frontend'],
      impactServices: ['checkout-api', 'frontend', 'cart'],
      teams: [
        team('billing', [['frontend', 'accepted']]),
        team('payments', [['checkout-api', 'suggested']]),
        team('carts', [['cart', 'accepted']]),
        team('gone', [['cart', 'dismissed']]),
      ],
    });

    expect(decision.responsible.map(({ team_id: id }) => id)).toEqual(['billing']);
    expect(
      decision.affected.map(({ team_id: id, reason, service }) => [id, reason, service])
    ).toEqual([
      ['payments', 'impact', 'checkout-api'],
      ['carts', 'impact', 'cart'],
    ]);
  });

  it('skips teams a person removed', () => {
    expect(
      resolveRouting({
        subjectServices: ['frontend'],
        teams: [team('billing', [['frontend', 'accepted']])],
        removed: ['billing'],
      }).responsible
    ).toEqual([]);
  });

  it('makes the accepted owner of the causal service responsible, and never affected', () => {
    const decision = resolveRouting({
      subjectServices: [],
      causalServices: ['postgres'],
      impactServices: ['postgres', 'frontend'],
      teams: [team('db', [['postgres', 'accepted']]), team('web', [['frontend', 'suggested']])],
    });

    expect(decision.state).toBe('routed');
    expect(decision.responsible).toEqual([
      expect.objectContaining({ team_id: 'db', reason: 'causal', service: 'postgres' }),
    ]);
    expect(decision.suggested).toEqual([]);
    expect(decision.affected.map(({ team_id: id }) => id)).toEqual(['web']);
  });

  it('suggests the owners of causal services nobody confirmed, and routes nobody', () => {
    const decision = resolveRouting({
      subjectServices: [],
      causalServices: ['postgres'],
      teams: [team('db', [['postgres', 'suggested']])],
    });

    expect(decision.responsible).toEqual([]);
    expect(decision.suggested.map(({ team: id }) => id)).toEqual(['db']);
  });

  it('makes the accepted owner of every causal service responsible, and suggests the rest', () => {
    const decision = resolveRouting({
      subjectServices: ['frontend'],
      causalServices: ['postgres', 'redis', 'kafka'],
      teams: [
        team('web', [['frontend', 'accepted']]),
        team('db', [['postgres', 'accepted']]),
        team('cache', [['redis', 'accepted']]),
        team('stream', [['kafka', 'suggested']]),
      ],
    });

    expect(decision.responsible.map(({ team_id: id, reason }) => [id, reason])).toEqual([
      ['web', 'alerted_on'],
      ['db', 'causal'],
      ['cache', 'causal'],
    ]);
    expect(decision.suggested.map(({ team: id }) => id)).toEqual(['stream']);
  });
});
