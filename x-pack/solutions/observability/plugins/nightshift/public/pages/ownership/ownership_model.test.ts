/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OwnershipTeam, ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import {
  buildServiceRows,
  buildTeamRows,
  filterServiceRows,
  filterTeamRows,
  inView,
  parseOwnerFilter,
  parseTelemetryFilter,
  parseView,
  serviceReviewItems,
  serviceState,
  suggestionCountsBySource,
  teamReviewItems,
  teamState,
} from './ownership_model';

/** PagerDuty and Rootly are the connected sources in these tests. */
const toConnector = (source: string) =>
  ({ pagerduty: 'pd', rootly: 'rootly' })[source.toLowerCase()];

const seen = '2026-12-01T00:00:00.000Z';

const checkout: OwnershipTeam = {
  slug: 'checkout',
  name: 'Checkout',
  status: 'accepted',
  aliases: ['checkout-squad'],
  history: [],
  slack_channel: '#checkout-alerts',
  suggestions: [
    {
      id: 's1',
      field: 'slack_channel',
      value: '#checkout-oncall',
      source: 'Rootly',
      seen_at: seen,
    },
  ],
  services: [
    {
      name: 'payments-api',
      status: 'accepted',
      suggestions: [
        { id: 's2', field: 'owner', value: 'Payments', source: 'Rootly', seen_at: seen },
      ],
    },
    { name: 'checkout-worker', status: 'suggested', source: 'PagerDuty' },
    { name: 'old-thing', status: 'dismissed' },
  ],
};

const payments: OwnershipTeam = {
  slug: 'payments',
  name: 'Payments',
  status: 'suggested',
  source: 'Rootly',
  aliases: [],
  history: [],
  services: [],
};

const quiet: OwnershipTeam = {
  slug: 'quiet',
  name: 'Quiet',
  status: 'accepted',
  aliases: [],
  history: [],
  services: [{ name: 'cart', status: 'accepted' }],
};

describe('teamReviewItems', () => {
  it('lists field values, suggested services and owner moves, each once', () => {
    const items = teamReviewItems(checkout, [checkout, payments, quiet]);
    expect(items.map((item) => item.kind)).toEqual(['field', 'new_service', 'owner_move']);
    expect(items[0]).toMatchObject({
      entity: 'team',
      field: 'slack_channel',
      current: '#checkout-alerts',
    });
    expect(items[1]).toMatchObject({ service: 'checkout-worker', team: 'checkout' });
    expect(items[2]).toMatchObject({ service: 'payments-api', from: 'Checkout', to: 'Payments' });
  });

  it("shows a move to this team from another team's service on the receiving team too", () => {
    const items = teamReviewItems(payments, [checkout, payments]);
    expect(items).toEqual([
      expect.objectContaining({ kind: 'owner_move', service: 'payments-api', from: 'Checkout' }),
    ]);
  });
});

describe('team rows and filters', () => {
  const rows = buildTeamRows([checkout, payments, quiet], toConnector);

  it('counts live services and things to review, and leaves dismissed teams out', () => {
    expect(rows.map(({ slug, serviceCount, toReview }) => [slug, serviceCount, toReview])).toEqual([
      ['checkout', 2, 3],
      ['payments', 0, 1],
      ['quiet', 1, 0],
    ]);
    expect(buildTeamRows([{ ...quiet, status: 'dismissed' }])).toEqual([]);
  });

  it('Needs review keeps suggested teams and teams with something to confirm', () => {
    expect(filterTeamRows(rows, { needsReview: true }).map(({ slug }) => slug)).toEqual([
      'checkout',
      'payments',
    ]);
  });

  it('filters by status, source and search over names and aliases', () => {
    expect(filterTeamRows(rows, { status: 'suggested' }).map(({ slug }) => slug)).toEqual([
      'payments',
    ]);
    expect(filterTeamRows(rows, { status: 'accepted' }).map(({ slug }) => slug)).toEqual([
      'checkout',
      'quiet',
    ]);
    expect(filterTeamRows(rows, { source: 'pd' }).map(({ slug }) => slug)).toEqual(['checkout']);
    expect(filterTeamRows(rows, { query: 'squad' }).map(({ slug }) => slug)).toEqual(['checkout']);
  });
});

const service = (overrides: Partial<ServiceRecord> & { name: string }): ServiceRecord => ({
  id: overrides.name,
  status: 'accepted',
  ...overrides,
});

describe('service rows and filters', () => {
  const services = [
    service({
      name: 'payments-api',
      owner: { team: 'checkout', name: 'Checkout', status: 'accepted' },
      suggestions: [
        { id: 's2', field: 'owner', value: 'Payments', source: 'Rootly', seen_at: seen },
      ],
    }),
    service({ name: 'accounting', status: 'accepted' }),
    service({ name: 'autoops', status: 'suggested', source: 'PagerDuty' }),
    service({
      name: 'cart',
      owner: { team: 'quiet', name: 'Quiet', status: 'accepted' },
      telemetry_names: ['cart'],
    }),
    service({ name: 'gone', status: 'dismissed' }),
  ];
  const rows = buildServiceRows(services, toConnector);

  it('leaves dismissed services with no owner out', () => {
    expect(rows.map(({ name }) => name)).toEqual(['accounting', 'autoops', 'cart', 'payments-api']);
  });

  it('Owner has keeps services with an owner; the old unowned=1 maps to none', () => {
    expect(filterServiceRows(rows, { owner: 'has' }).map(({ name }) => name)).toEqual([
      'cart',
      'payments-api',
    ]);
    expect(parseOwnerFilter('has')).toBe('has');
    expect(parseOwnerFilter('none')).toBe('none');
    expect(parseOwnerFilter(null, '1')).toBe('none');
    expect(parseOwnerFilter('has', '1')).toBe('has');
    expect(parseOwnerFilter('all')).toBeUndefined();
  });

  it('Owner none keeps services with no accepted or suggested owner', () => {
    expect(filterServiceRows(rows, { owner: 'none' }).map(({ name }) => name)).toEqual([
      'accounting',
      'autoops',
    ]);
  });

  it('Needs review keeps owner moves and suggested services', () => {
    expect(filterServiceRows(rows, { needsReview: true }).map(({ name }) => name)).toEqual([
      'autoops',
      'payments-api',
    ]);
  });

  it('filters by Elasticsearch data, any or all sources, and by telemetry', () => {
    const withData = buildServiceRows(
      [
        {
          id: 'a',
          name: 'a',
          status: 'accepted',
          source: 'PagerDuty',
          seen_in_data: { last_seen: seen },
        },
        { id: 'b', name: 'b', status: 'accepted', source: 'PagerDuty' },
        { id: 'c', name: 'c', status: 'accepted', seen_in_data: { last_seen: seen } },
      ],
      toConnector
    );
    expect(withData.find(({ name }) => name === 'a')?.sourceIds).toEqual(['elasticsearch', 'pd']);
    const names = (filters: Parameters<typeof filterServiceRows>[1]) =>
      filterServiceRows(withData, filters).map(({ name }) => name);
    expect(names({ sources: ['elasticsearch', 'pd'] })).toEqual(['a', 'b', 'c']);
    expect(names({ telemetry: 'has' })).toEqual(['a', 'c']);
    expect(names({ telemetry: 'none' })).toEqual(['b']);
  });

  it('telemetry is the signals we have, apart from the sources it was seen in', () => {
    const [withSignals, noData, dataOnly] = buildServiceRows(
      [
        {
          id: 'a',
          name: 'a',
          status: 'accepted',
          source: 'PagerDuty',
          seen_in_data: {
            last_seen: seen,
            signals: [
              { type: 'metrics', last_seen: seen, datasets: [] },
              { type: 'traces', last_seen: seen, datasets: [] },
            ],
          },
        },
        { id: 'b', name: 'b', status: 'accepted', source: 'PagerDuty' },
        { id: 'c', name: 'c', status: 'accepted', seen_in_data: { last_seen: seen } },
      ],
      toConnector
    );
    expect(withSignals.telemetry).toEqual(['traces', 'metrics']);
    expect(withSignals.sourceIds).toEqual(['elasticsearch', 'pd']);
    // PagerDuty alone is a source, not telemetry.
    expect(noData.telemetry).toEqual([]);
    expect(dataOnly.telemetry).toEqual(['unknown']);
  });

  it('reads the retired data=in|out as telemetry=has|none', () => {
    expect(parseTelemetryFilter('has')).toBe('has');
    expect(parseTelemetryFilter('none')).toBe('none');
    expect(parseTelemetryFilter(null, 'in')).toBe('has');
    expect(parseTelemetryFilter(null, 'out')).toBe('none');
    expect(parseTelemetryFilter('has', 'out')).toBe('has');
    expect(parseTelemetryFilter('bogus', 'bogus')).toBeUndefined();
  });

  it('filters by team, source and search over owner and telemetry names', () => {
    expect(filterServiceRows(rows, { team: 'quiet' }).map(({ name }) => name)).toEqual(['cart']);
    expect(filterServiceRows(rows, { sources: ['pd'] }).map(({ name }) => name)).toEqual([
      'autoops',
    ]);
    expect(filterServiceRows(rows, { query: 'checkout' }).map(({ name }) => name)).toEqual([
      'payments-api',
    ]);
  });
});

describe('serviceReviewItems', () => {
  it('asks to accept a suggested owner, by team', () => {
    expect(
      serviceReviewItems(
        service({ name: 'cart', owner: { team: 'quiet', name: 'Quiet', status: 'suggested' } })
      )
    ).toEqual([expect.objectContaining({ kind: 'new_service', team: 'quiet', teamName: 'Quiet' })]);
  });

  it('asks to accept a suggested service that has no owner yet', () => {
    expect(serviceReviewItems(service({ name: 'autoops', status: 'suggested' }))).toEqual([
      expect.objectContaining({ kind: 'suggested_service', service: 'autoops' }),
    ]);
  });
});

describe('state: confirmed beats seen in data beats suggested', () => {
  const owner = (status: 'accepted' | 'suggested') => ({ team: 't', name: 'T', status });
  const seenIn = { last_seen: seen };

  it('gives a service the strongest state it has', () => {
    expect(serviceState({ status: 'accepted', seen_in_data: seenIn })).toBe('confirmed');
    expect(
      serviceState({ status: 'suggested', owner: owner('accepted'), seen_in_data: seenIn })
    ).toBe('confirmed');
    expect(serviceState({ status: 'suggested', seen_in_data: seenIn })).toBe('known');
    expect(
      serviceState({ status: 'suggested', owner: owner('suggested'), seen_in_data: seenIn })
    ).toBe('known');
    expect(serviceState({ status: 'suggested' })).toBe('suggested');
    expect(serviceState({ status: 'accepted' })).toBe('confirmed');
  });

  it('keeps a service known from stored Elasticsearch evidence when the data lookup is missing', () => {
    expect(
      serviceState({ status: 'suggested', seen_in: [{ source: 'elasticsearch', last_seen: seen }] })
    ).toBe('known');
    expect(serviceState({ status: 'suggested', source: 'Elasticsearch data' })).toBe('known');
    expect(serviceState({ status: 'suggested', source: 'GitHub' })).toBe('suggested');
  });

  it('keeps a dismissed service with no owner hidden, even when seen in data', () => {
    expect(serviceState({ status: 'dismissed', seen_in_data: seenIn })).toBe('dismissed');
  });

  it('teams are confirmed when accepted, otherwise suggested', () => {
    expect(teamState({ status: 'accepted' })).toBe('confirmed');
    expect(teamState({ status: 'confirmed' })).toBe('confirmed');
    expect(teamState({ status: 'suggested' })).toBe('suggested');
    expect(teamState({ status: 'dismissed' })).toBe('dismissed');
  });
});

describe('known and suggestions views', () => {
  const services = [
    service({ name: 'accounting' }),
    service({ name: 'autoops', status: 'suggested', source: 'PagerDuty' }),
    service({
      name: 'ghost',
      status: 'suggested',
      no_record: true,
      seen_in_data: { last_seen: seen },
    }),
    service({ name: 'rootly-only', status: 'suggested', source: 'Rootly' }),
    service({ name: 'both', status: 'suggested', source: 'PagerDuty', other_owners: [] }),
    service({ name: 'free', status: 'suggested', source: 'investigation: PagerDuty services x' }),
  ];
  const rows = buildServiceRows(services, toConnector);

  it('Known holds confirmed and seen in data; Suggestions holds the rest', () => {
    expect(inView(rows, 'known').map(({ name }) => name)).toEqual(['accounting', 'ghost']);
    expect(inView(rows, 'suggestions').map(({ name }) => name)).toEqual([
      'autoops',
      'both',
      'free',
      'rootly-only',
    ]);
  });

  it('a seen-only row has nothing to review and no owner', () => {
    const ghost = rows.find(({ name }) => name === 'ghost')!;
    expect(ghost).toMatchObject({ noRecord: true, toReview: 0, state: 'known' });
    expect(ghost.owner).toBeUndefined();
  });

  it('counts suggestions by connected source, leaving free text out', () => {
    expect(suggestionCountsBySource(rows)).toEqual([
      { source: 'pd', count: 2 },
      { source: 'rootly', count: 1 },
    ]);
  });

  it('reads the view from the URL, defaulting to Known', () => {
    expect(parseView(null)).toBe('known');
    expect(parseView('nonsense')).toBe('known');
    expect(parseView('suggestions')).toBe('suggestions');
  });
});

describe('confidence on rows', () => {
  it('every row has a level, and the filter keeps the chosen levels', () => {
    const rows = buildTeamRows([checkout]);
    expect(['high', 'medium', 'low']).toContain(rows[0].confidence.level);
    expect(filterTeamRows(rows, { confidence: [rows[0].confidence.level] })).toHaveLength(1);
    const other = rows[0].confidence.level === 'low' ? 'high' : 'low';
    expect(filterTeamRows(rows, { confidence: [other] })).toHaveLength(0);
    expect(filterTeamRows(rows, { confidence: [] })).toHaveLength(1);
  });
});

describe('Learned in filters', () => {
  const scan = {
    kind: 'scan' as const,
    id: 'scan-1',
    label: 'GitHub scan · 9 Dec',
    at: '2026-12-09T10:00:00.000Z',
  };
  const chat = { kind: 'chat' as const, id: 'chat-1', label: 'Chat', at: seen };
  const fromScan: OwnershipTeam = {
    ...payments,
    slug: 'from-scan',
    name: 'From scan',
    learned_in: scan,
    learned_in_changes: [{ ...scan, change: 'created' }],
  };
  const fromChat: OwnershipTeam = {
    ...quiet,
    slug: 'from-chat',
    name: 'From chat',
    learned_in: chat,
    learned_in_changes: [{ ...chat, change: 'updated' }],
  };
  const teamRows = buildTeamRows([fromScan, fromChat, quiet]);

  it('keeps the teams learned in a run, or in a kind of run; one a person added has none', () => {
    const slugs = (filters: Parameters<typeof filterTeamRows>[1]) =>
      filterTeamRows(teamRows, filters).map(({ slug }) => slug);
    expect(slugs({ learnedIn: ['scan-1'] })).toEqual(['from-scan']);
    expect(slugs({ learnedIn: ['scan-1', 'chat-1'] }).sort()).toEqual(['from-chat', 'from-scan']);
    expect(slugs({ learnedInKinds: ['chat'] })).toEqual(['from-chat']);
    expect(slugs({ learnedIn: ['scan-1'], learnedInKinds: ['chat'] })).toEqual([]);
    expect(slugs({ learnedIn: [], learnedInKinds: [] })).toHaveLength(3);
  });

  it('does the same for services', () => {
    const serviceRows = buildServiceRows([
      service({
        name: 'found',
        learned_in: scan,
        learned_in_changes: [{ ...scan, change: 'created' }],
      }),
      service({ name: 'by-hand' }),
    ]);
    expect(
      filterServiceRows(serviceRows, { learnedIn: ['scan-1'] }).map(({ name }) => name)
    ).toEqual(['found']);
    expect(
      filterServiceRows(serviceRows, { learnedInKinds: ['investigation'] }).map(({ name }) => name)
    ).toEqual([]);
  });
});
