/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildSignificantSecurityEventHeadline,
  parseSignificantSecurityEventData,
  toSseViewModel,
} from './view_model';
import type { SignificantSecurityEventAttachmentData } from './view_model';

const baseParsed = {
  title: 'Suspicious lateral movement',
  severity: 'high' as const,
  confidence: 0.8,
  status: 'open' as const,
  source_watch: 'watch-1',
  capability: 'lateral-movement-detector',
  run_id: 'run-1',
  report_id: 'ti-report-1',
  security_knowledge_indicators: [],
  entities: [
    { field: 'user.name' as const, value: 'user-1' },
    { field: 'host.name' as const, value: 'host-1' },
    { field: 'host.name' as const, value: 'host-2' },
    { field: 'service.name' as const, value: 'svc-1' },
  ],
  hypothesis_tested: 'Attacker pivoted via RDP',
  evidence_for: [],
  evidence_against: [],
  evaluation_record_ref: 'eval-1',
};

const tier1OnlyHunt = {
  has_confirmed_hit: true,
  hit_sources: ['tier1' as const],
  time_range: { from: '2024-01-01T00:00:00Z', to: '2024-01-02T00:00:00Z' },
  tier1: {
    status: 'environment_hits_found' as const,
    counts: { total_hits: 12, returned_hits: 12, affected_hosts: 5, affected_users: 1 },
    per_index: [
      {
        index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
        hit_count: 12,
        required: true,
      },
    ],
    resolved_iocs: [{ type: 'ip' as const, value: '127.0.0.1' }],
  },
};

const matchBehavior = {
  technique_id: 'T1543.002',
  tactic_ids: ['TA0003'],
  confidence: 0.3,
  title: 'Systemd service persistence',
  execution: {
    executed: true,
    row_count: 100,
    hit: false,
    inconclusive_reason: 'unlinked_to_report' as const,
    row_limit_reached: true,
  },
  unlinked_match: {
    hosts: ['match-host-1'],
    users: ['match-user-1'],
    hits: [],
  },
};

/** A "Needs review" finding: IOC Hunt hit elsewhere in the report, and its counts are the report's. */
const needsReviewPayload = {
  ...baseParsed,
  severity: 'low' as const,
  confidence: 0.3,
  unconfirmed_technique_id: 'T1543.002',
  detections: [],
  entities: [
    { field: 'host.name' as const, value: 'match-host-1' },
    { field: 'user.name' as const, value: 'match-user-1' },
  ],
  hunt_result: {
    has_confirmed_hit: false,
    hit_sources: [],
    time_range: { from: '2024-01-01T00:00:00Z', to: '2024-01-02T00:00:00Z' },
    tier1: {
      status: 'environment_hits_found' as const,
      counts: { total_hits: 12, returned_hits: 12, affected_hosts: 5, affected_users: 4 },
      per_index: [],
    },
    tier2: { status: 'behaviors_proposed' as const, behaviors: [matchBehavior] },
  },
};

/** The same finding read by the model as an attack, at the severity it gave. */
const suspectedPayload = {
  ...needsReviewPayload,
  severity: 'high' as const,
  hunt_result: {
    ...needsReviewPayload.hunt_result,
    tier2: {
      status: 'behaviors_proposed' as const,
      behaviors: [
        {
          ...matchBehavior,
          unlinked_match: {
            ...matchBehavior.unlinked_match,
            validation: {
              outcome: 'suspected' as const,
              severity: 'high' as const,
              reason_code: 'attack' as const,
              verdict: 'needs_more_work' as const,
              reason: 'A service unit is written from a temporary path.',
            },
          },
        },
      ],
    },
  },
};

const parseOrThrow = (data: unknown): SignificantSecurityEventAttachmentData => {
  const parsed = parseSignificantSecurityEventData(data);
  if (!parsed) {
    throw new Error('expected payload to parse');
  }
  return parsed;
};

/** A confirmed finding whose Behavior Hunt behaviors include a match row. */
const confirmedWithMatch = (over: Record<string, unknown> = {}) =>
  parseOrThrow({
    ...baseParsed,
    ...over,
    hunt_result: {
      ...tier1OnlyHunt,
      tier2: {
        status: 'behaviors_proposed',
        behaviors: [{ ...matchBehavior, confidence: 0.93 }],
      },
    },
  });

describe('toSseViewModel', () => {
  it('keeps stored summary, basis and detections on a new payload', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      summary: 'ip 203.0.113.5 seen 3x on 2 hosts',
      basis: 'ioc_strong',
      detections: [
        {
          id: 'ioc:ip:203.0.113.5',
          kind: 'ioc',
          field: 'destination.ip',
          basis: 'ioc_strong',
          matched_on: [{ field: 'destination.ip', value: '203.0.113.5' }],
          total: 3,
        },
      ],
      hunt_result: tier1OnlyHunt,
    });

    const viewModel = toSseViewModel(parsed);
    expect(viewModel.summary).toBe('ip 203.0.113.5 seen 3x on 2 hosts');
    expect(viewModel.basis).toBe('ioc_strong');
    expect(viewModel.detections).toHaveLength(1);
    expect(viewModel.detections[0].id).toBe('ioc:ip:203.0.113.5');
    expect(viewModel.hypothesisDisplay).toBe('Attacker pivoted via RDP');
  });

  it('reconciles stored detection fields against cited events for Discover pivots', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      detections: [
        {
          id: 'ioc:ip:203.0.113.77',
          kind: 'ioc',
          field: 'source.ip',
          basis: 'ioc_strong',
          matched_on: [{ field: 'source.ip', value: '203.0.113.77' }],
          total: 2,
        },
      ],
      events: [
        {
          event_id: 'evt-1',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          matched: {
            field: 'destination.ip',
            iocs: [{ type: 'ip', value: '203.0.113.77', field: 'destination.ip' }],
          },
        },
      ],
      hunt_result: tier1OnlyHunt,
    });

    expect(toSseViewModel(parsed).detections[0]).toMatchObject({
      field: 'destination.ip',
      matched_on: [{ field: 'destination.ip', value: '203.0.113.77' }],
    });
  });

  it('derives summary and detections for an old payload without them', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      events: [
        {
          event_id: 'evt-1',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          host: 'host-1',
          matched: {
            ioc: { type: 'ip', value: '203.0.113.5' },
            field: 'destination.ip',
          },
        },
        {
          event_id: 'evt-2',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          host: 'host-2',
          matched: {
            ioc: { type: 'ip', value: '203.0.113.5' },
            field: 'destination.ip',
          },
        },
      ],
      hunt_result: tier1OnlyHunt,
    });

    const viewModel = toSseViewModel(parsed);
    expect(viewModel.detections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'ioc:ip:203.0.113.5',
          kind: 'ioc',
          from_sample: true,
          total: 2,
        }),
      ])
    );
    expect(viewModel.summary).toContain('203.0.113.5');
    expect(viewModel.summary).toContain('seen 2x');
    // host-1 and host-2 on the cited events, not the report-wide 5 affected hosts.
    expect(viewModel.summary).toContain('on 2 hosts');
  });

  it('classifies a loopback IOC event as ioc_weak', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      events: [
        {
          event_id: 'evt-1',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          matched: {
            ioc: { type: 'ip', value: '127.0.0.1' },
            field: 'source.ip',
          },
        },
      ],
      hunt_result: tier1OnlyHunt,
    });

    expect(toSseViewModel(parsed).basis).toBe('ioc_weak');
  });

  it('keeps a stored empty detections array instead of deriving from the report-wide per_ioc', () => {
    // A technique-scoped entry confirmed by an attributed alert alone has nothing that
    // matched; the mapper writes `detections: []`. The report-wide `per_ioc` still rides
    // on `hunt_result`, and deriving from it would show another technique's IOCs here.
    const parsed = parseOrThrow({
      ...baseParsed,
      corroborated_technique_id: 'T1021',
      detections: [],
      events: [],
      hunt_result: {
        ...tier1OnlyHunt,
        tier1: {
          ...tier1OnlyHunt.tier1,
          per_ioc: [{ type: 'ip', value: '203.0.113.5', field: 'destination.ip', count: 4 }],
        },
      },
    });

    const viewModel = toSseViewModel(parsed);
    expect(viewModel.detections).toEqual([]);
    expect(viewModel.basis).toBeUndefined();
    expect(viewModel.summary).toBe(baseParsed.title);
  });

  it('omits the basis for a Tier 1 hit whose IOC strength is unknown, instead of grading it weak', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      events: [],
      hunt_result: { ...tier1OnlyHunt, tier1: { ...tier1OnlyHunt.tier1, per_ioc: undefined } },
    });

    expect(toSseViewModel(parsed).basis).toBeUndefined();
  });

  it('derives a technique-scoped payload without detections from its cited events, not the report-wide per_ioc', () => {
    // Entries written before `detections[]` existed carry the report-wide `per_ioc`, which
    // can name IOCs another technique matched. The cited events are already scoped.
    const parsed = parseOrThrow({
      ...baseParsed,
      corroborated_technique_id: 'T1021',
      detections: undefined,
      events: [
        {
          event_id: 'evt-1',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          matched: { ioc: { type: 'ip', value: '127.0.0.1' }, field: 'source.ip' },
        },
      ],
      hunt_result: {
        ...tier1OnlyHunt,
        tier1: {
          ...tier1OnlyHunt.tier1,
          per_ioc: [
            { type: 'ip', value: '127.0.0.1', field: 'source.ip', count: 4 },
            { type: 'ip', value: '203.0.113.5', field: 'destination.ip', count: 4 },
          ],
        },
      },
    });

    const ids = toSseViewModel(parsed).detections.map((detection) => detection.id);
    expect(ids).toEqual(['ioc:ip:127.0.0.1']);
  });

  it('falls back to hit_sources when no IOC event exists', () => {
    const behaviorOnly = parseOrThrow({
      ...baseParsed,
      events: [
        {
          event_id: 'evt-1',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          matched: { technique_id: 'T1021', field: 'process.name' },
        },
      ],
      hunt_result: {
        ...tier1OnlyHunt,
        hit_sources: ['tier2'],
        tier1: {
          ...tier1OnlyHunt.tier1,
          status: 'no_environment_hits',
          counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
          per_index: [],
          resolved_iocs: [],
        },
        tier2: {
          status: 'behaviors_proposed',
          behaviors: [
            {
              technique_id: 'T1021',
              tactic_ids: ['TA0008'],
              confidence: 0.7,
              title: 'Lateral movement via RDP',
              execution: { executed: true, row_count: 4, hit: true },
            },
          ],
        },
      },
    });
    expect(toSseViewModel(behaviorOnly).basis).toBe('behavior_only');

    const mixed = parseOrThrow({
      ...baseParsed,
      events: [
        {
          event_id: 'evt-1',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          matched: { technique_id: 'T1021', field: 'process.name' },
        },
      ],
      hunt_result: {
        ...tier1OnlyHunt,
        hit_sources: ['tier1', 'tier2'],
        tier2: {
          status: 'behaviors_proposed',
          behaviors: [
            {
              technique_id: 'T1021',
              tactic_ids: ['TA0008'],
              confidence: 0.7,
              title: 'Lateral movement via RDP',
              execution: { executed: true, row_count: 4, hit: true },
            },
          ],
        },
      },
    });
    expect(toSseViewModel(mixed).basis).toBe('ioc_and_behavior');
  });

  it('builds entity counts from entities versus tier1.counts, whichever is larger', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      hunt_result: tier1OnlyHunt,
    });

    const { entityLine } = toSseViewModel(parsed);
    // entities has 2 unique hosts; tier1 says 5 → 5 wins
    expect(entityLine.hostCount).toBe(5);
    // entities has 1 unique user; tier1 says 1 → 1
    expect(entityLine.userCount).toBe(1);
    expect(entityLine.entities.map((entity) => entity.field)).toEqual([
      'host.name',
      'host.name',
      'user.name',
      'service.name',
    ]);
  });

  it('counts hosts and users from the match rows only on a finding that needs review', () => {
    const { entityLine } = toSseViewModel(parseOrThrow(needsReviewPayload));

    expect(entityLine).toMatchObject({ hostCount: 1, userCount: 1 });
  });

  it('reads a Suspected hit with the model reason, counting hosts and users from the match rows only', () => {
    expect(toSseViewModel(parseOrThrow(suspectedPayload))).toMatchObject({
      unconfirmed: {
        status: 'suspected',
        note: 'A model read at least one row as attack activity. Nothing ties the rows to this report, so a person still has to confirm it.',
        reason: 'A service unit is written from a temporary path.',
      },
      entityLine: { hostCount: 1, userCount: 1 },
    });
  });

  const READS_AS_CLEARED = /benign|not a hit|no confirmed hit|\bclean\b/i;
  const needsReviewWith = (validation: Record<string, unknown>) =>
    parseOrThrow({
      ...needsReviewPayload,
      hunt_result: {
        ...needsReviewPayload.hunt_result,
        tier2: {
          status: 'behaviors_proposed',
          behaviors: [
            {
              ...matchBehavior,
              unlinked_match: { ...matchBehavior.unlinked_match, validation },
            },
          ],
        },
      },
    });

  it.each([
    [
      'not_validated',
      undefined,
      'No model checked these rows in the time the hunt allows. A person still has to look at them.',
    ],
    [
      'check_failed',
      undefined,
      'The model check on these rows failed. A person still has to look at them.',
    ],
    [
      'row_limit',
      'needs_more_work',
      'The query matched more rows than a model can read in full, so no model verdict applies. A person still has to look at them.',
    ],
    [
      'read_as_routine',
      'not_important',
      'A model read these rows as routine activity. A person still has to look at them.',
    ],
    [
      'inconclusive',
      'inconclusive',
      'A model could not tell whether these rows are an attack. A person still has to look at them.',
    ],
  ])(
    'says why a match still needs review when the reason code is %s, never quoting the model',
    (reasonCode, verdict, note) => {
      const { unconfirmed } = toSseViewModel(
        needsReviewWith({
          outcome: 'needs_review',
          severity: 'low',
          reason_code: reasonCode,
          ...(verdict ? { verdict } : {}),
          reason: 'The rows look like a scheduled backup.',
        })
      );

      expect(unconfirmed).toEqual({ status: 'needs_review', note });
      expect(note).not.toMatch(READS_AS_CLEARED);
    }
  );

  it('reads a match no model checked as needing review, with no note', () => {
    expect(toSseViewModel(parseOrThrow(needsReviewPayload)).unconfirmed).toEqual({
      status: 'needs_review',
    });
  });

  it('reads a stored validation that does not parse as a match that needs review, keeping its rows', () => {
    const event = {
      event_id: 'match-evt-1',
      source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
      matched: { technique_id: 'T1543.002', field: 'process.name' },
    };
    const viewModel = toSseViewModel(
      parseOrThrow({
        ...suspectedPayload,
        events: [event],
        hunt_result: {
          ...suspectedPayload.hunt_result,
          tier2: {
            status: 'behaviors_proposed',
            behaviors: [
              {
                ...matchBehavior,
                unlinked_match: {
                  ...matchBehavior.unlinked_match,
                  validation: { outcome: 'suspected', severity: 'severe', reason_code: 'attack' },
                },
              },
            ],
          },
        },
      })
    );

    expect({
      unconfirmed: viewModel.unconfirmed,
      events: viewModel.eventGroups.flatMap(({ events }) => events.map(({ event_id: id }) => id)),
      hosts: viewModel.entityLine.hostCount,
    }).toEqual({ unconfirmed: { status: 'needs_review' }, events: ['match-evt-1'], hosts: 1 });
  });

  it('reads no unconfirmed outcome on a confirmed finding with a match row', () => {
    expect(toSseViewModel(confirmedWithMatch()).unconfirmed).toBeUndefined();
  });

  it('keeps the larger IOC Hunt counts on a confirmed finding with a match row', () => {
    expect(toSseViewModel(confirmedWithMatch()).entityLine.hostCount).toBe(5);
  });

  it('groups events by detection, including an Other events bucket with old-payload M', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      events: [
        {
          event_id: 'evt-ioc',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          matched: {
            ioc: { type: 'ip', value: '203.0.113.5' },
            field: 'destination.ip',
          },
        },
        {
          event_id: 'evt-other',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
        },
      ],
      hunt_result: tier1OnlyHunt,
    });

    const { eventGroups } = toSseViewModel(parsed);
    expect(eventGroups.map((group) => group.label)).toEqual(
      expect.arrayContaining(['ip 203.0.113.5', 'Other events'])
    );
    // Derived from-sample detection total is the cited event count; the
    // tier1.counts.total_hits fallback applies only when no detection exists.
    const iocGroup = eventGroups.find((group) => group.label === 'ip 203.0.113.5');
    expect(iocGroup?.total).toBe(1);
    expect(eventGroups.find((group) => group.label === 'Other events')?.events).toHaveLength(1);
  });
});

describe('buildSignificantSecurityEventHeadline', () => {
  it('uses summary as the title and exposes the basis badge', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      summary: 'ip 127.0.0.1 seen 4912x on 8 hosts',
      basis: 'ioc_weak',
      hunt_result: tier1OnlyHunt,
    });

    const headline = buildSignificantSecurityEventHeadline(parsed, undefined);
    expect(headline.title).toBe('ip 127.0.0.1 seen 4912x on 8 hosts');
    expect(headline.basisBadge).toEqual({ label: 'Weak IOC', color: 'hollow' });
    expect(headline.subtitle).toContain('ti-report-1');
  });

  it('derives the title from an old payload so chrome and inline share one headline', () => {
    const parsed = parseOrThrow({
      ...baseParsed,
      events: [
        {
          event_id: 'evt-1',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.22-000001',
          matched: {
            ioc: { type: 'ip', value: '127.0.0.1' },
            field: 'source.ip',
          },
        },
      ],
      hunt_result: tier1OnlyHunt,
    });

    const headline = buildSignificantSecurityEventHeadline(parsed, undefined);
    const viewModel = toSseViewModel(parsed);
    expect(headline.title).toBe(viewModel.summary);
    expect(headline.basisBadge?.label).toBe('Weak IOC');
  });

  it('badges a finding that needs review in the header', () => {
    const headline = buildSignificantSecurityEventHeadline(
      parseOrThrow(needsReviewPayload),
      undefined
    );

    expect(headline.basisBadge).toEqual({ label: 'Needs review', color: 'warning' });
    expect(headline.title).toBe('Suspicious lateral movement');
  });

  it('badges a Suspected hit in the header, with the same title and no model reason', () => {
    const suspected = buildSignificantSecurityEventHeadline(
      parseOrThrow(suspectedPayload),
      undefined
    );

    expect(suspected).toEqual({
      ...buildSignificantSecurityEventHeadline(parseOrThrow(needsReviewPayload), undefined),
      basisBadge: { label: 'Suspected hit', color: 'warning' },
    });
    expect(JSON.stringify(suspected)).not.toContain('temporary path');
  });

  it('keeps the basis badge on a confirmed finding with a match row', () => {
    const parsed = confirmedWithMatch({ basis: 'ioc_strong' });

    expect(buildSignificantSecurityEventHeadline(parsed, undefined).basisBadge).toEqual({
      label: 'Strong IOC',
      color: 'hollow',
    });
  });
});
