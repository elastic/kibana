/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERTZERO_TRAILS_URL,
  ALERTZERO_TRAILS_SUMMARY_URL,
  ALERTZERO_TRAIL_ALERT_URL,
  ALERTZERO_TRAIL_BATCH_URL,
  TRAIL_CONNECTOR_KINDS,
  TRAIL_CONNECTOR_KIND_BY_LINK,
  TRAIL_EVIDENCE_BOUNDS,
  TRAIL_EVIDENCE_FIELDS,
  TRAIL_EXECUTION_TEXT_MAX_LENGTH,
  TRAIL_INVESTIGATION_BOUNDS,
  TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH,
  TRAIL_NODE_UNAVAILABLE_REASONS,
  TRAIL_RANGES,
  buildTrailAlertUrl,
  buildTrailBatchUrl,
} from '..';
import type {
  Trail,
  TrailEdgeKind,
  TrailEvidenceAlert,
  TrailInvestigationEvent,
  TrailInvestigationEventKind,
  TrailLinkKind,
  TrailListItem,
  TrailListResponse,
  TrailNode,
  TrailNodeUnavailableReasonCode,
} from '..';

describe('trail constants', () => {
  it('builds url-encoded batch and alert urls', () => {
    expect(buildTrailBatchUrl('a/b')).toBe('/internal/alertzero/trails/batch/a%2Fb');
    expect(buildTrailAlertUrl('x y')).toBe('/internal/alertzero/trails/alert/x%20y');
  });

  it('exposes the route paths and templates', () => {
    expect(ALERTZERO_TRAILS_URL).toBe('/internal/alertzero/trails');
    expect(ALERTZERO_TRAILS_SUMMARY_URL).toBe('/internal/alertzero/trails/summary');
    expect(ALERTZERO_TRAIL_BATCH_URL).toBe('/internal/alertzero/trails/batch/{batch_execution_id}');
    expect(ALERTZERO_TRAIL_ALERT_URL).toBe('/internal/alertzero/trails/alert/{alert_id}');
  });

  it('range list is 24h, 7d, 30d', () => {
    expect([...TRAIL_RANGES]).toEqual(['24h', '7d', '30d']);
  });
});

describe('trail connector kinds', () => {
  it('lists the five connector kinds', () => {
    expect([...TRAIL_CONNECTOR_KINDS]).toEqual([
      'execution',
      'verdict',
      'record',
      'outcome',
      'detection',
    ]);
  });

  it('maps every link kind to a connector kind', () => {
    const expected: Record<TrailLinkKind, string> = {
      raised: 'detection',
      triaged_in: 'execution',
      reviewed_by: 'execution',
      classified_as: 'verdict',
      evaluated: 'verdict',
      recorded_in: 'record',
      opened: 'record',
      resulted_in: 'outcome',
      created: 'execution',
    };

    expect({ ...TRAIL_CONNECTOR_KIND_BY_LINK }).toEqual(expected);
    // Covers all nine link kinds, and only the five connector kinds are used.
    expect(Object.keys(expected)).toHaveLength(9);
    expect(Object.keys(TRAIL_CONNECTOR_KIND_BY_LINK).sort()).toEqual(Object.keys(expected).sort());
    Object.values(TRAIL_CONNECTOR_KIND_BY_LINK).forEach((kind) =>
      expect(TRAIL_CONNECTOR_KINDS).toContain(kind)
    );
  });

  it('has no connector kind for the context edge of a note', () => {
    const contextKind: TrailEdgeKind = 'context';

    expect(Object.keys(TRAIL_CONNECTOR_KIND_BY_LINK)).not.toContain(contextKind);
  });
});

describe('trail node unavailable reasons', () => {
  it('lists the codes the server emits, each a distinct snake_case string', () => {
    const codes = Object.values(TRAIL_NODE_UNAVAILABLE_REASONS);

    expect([...codes].sort()).toEqual([
      'creation_not_found',
      'creation_unreadable',
      'evidence_not_found',
      'evidence_not_recorded',
      'evidence_unreadable',
      'investigation_details_not_loaded',
      'investigation_details_unreadable',
      'investigation_not_found',
      'investigation_not_loaded',
      'investigation_unreadable',
      'no_investigation_recorded',
      'no_proposal_recorded',
      'proposals_truncated',
      'proposals_unreadable',
      'review_not_found',
      'review_not_loaded',
      'review_unreadable',
      'unrecognized_execution_status',
      'unrecognized_proposal_status',
    ]);
    expect(new Set(codes).size).toBe(codes.length);
    codes.forEach((code) => expect(code).toMatch(/^[a-z]+(_[a-z]+)*$/));
  });

  it('has the two investigation details codes under their camelCase keys', () => {
    expect(TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsUnreadable).toBe(
      'investigation_details_unreadable'
    );
    expect(TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsNotLoaded).toBe(
      'investigation_details_not_loaded'
    );
  });

  it('accepts the two investigation details codes as reason codes', () => {
    const codes: TrailNodeUnavailableReasonCode[] = [
      'investigation_details_unreadable',
      'investigation_details_not_loaded',
    ];

    expect(codes).toHaveLength(2);
  });

  it('bounds the detail to 64 characters', () => {
    expect(TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH).toBe(64);
  });

  it('bounds the text copied from an execution onto a node to 128 characters', () => {
    expect(TRAIL_EXECUTION_TEXT_MAX_LENGTH).toBe(128);
  });
});

describe('trail evidence', () => {
  it('pins the bounds', () => {
    expect({ ...TRAIL_EVIDENCE_BOUNDS }).toEqual({
      maxAlerts: 100,
      maxFieldsPerAlert: 10,
      maxValueLength: 120,
      maxTopSources: 5,
      maxCloseReasons: 5,
      maxEntities: 10,
    });
  });

  it('curates ten alert fields, in order, each key and field used once', () => {
    expect(TRAIL_EVIDENCE_FIELDS.map(({ key, field }) => [key, field])).toEqual([
      ['event_code', 'event.code'],
      ['event_action', 'event.action'],
      ['event_category', 'event.category'],
      ['user_name', 'user.name'],
      ['host_name', 'host.name'],
      ['process_executable', 'process.executable'],
      ['process_command_line', 'process.command_line'],
      ['source_ip', 'source.ip'],
      ['cloud_provider', 'cloud.provider'],
      ['cloud_region', 'cloud.region'],
    ]);
    expect(new Set(TRAIL_EVIDENCE_FIELDS.map(({ key }) => key)).size).toBe(10);
    expect(new Set(TRAIL_EVIDENCE_FIELDS.map(({ field }) => field)).size).toBe(10);
    expect(TRAIL_EVIDENCE_FIELDS).toHaveLength(TRAIL_EVIDENCE_BOUNDS.maxFieldsPerAlert);
  });

  it('allows an alert entry with only an id and no fields', () => {
    const alert: TrailEvidenceAlert = { alertId: 'a1', fields: [] };

    expect(alert).toEqual({ alertId: 'a1', fields: [] });
  });
});

describe('trail investigation', () => {
  it('pins the bounds', () => {
    expect({ ...TRAIL_INVESTIGATION_BOUNDS }).toEqual({
      maxInvestigations: 10,
      maxSummaryLength: 600,
      maxEntities: 10,
      maxEvents: 20,
      maxEventTextLength: 200,
      maxToolNames: 5,
    });
  });

  const kinds: TrailInvestigationEventKind[] = ['message', 'agent_round', 'attachment'];
  const events: TrailInvestigationEvent[] = [
    { id: 'e1', kind: 'message', time: '2026-12-01T10:00:00.000Z', author: 'Ana', text: 'Hello' },
    {
      id: 'e2',
      kind: 'agent_round',
      time: '2026-12-01T10:01:00.000Z',
      text: 'Done',
      tools: ['search', 'lookup'],
    },
    {
      id: 'e3',
      kind: 'attachment',
      time: '2026-12-01T10:02:00.000Z',
      text: 'The notes',
      attachmentType: 'text',
    },
  ];
  const investigation: TrailNode = {
    id: 'investigation:c1',
    type: 'investigation',
    status: 'completed',
    title: 'Investigation',
    details: {
      conversationId: 'c1',
      alertCount: 2,
      investigationStatus: 'open',
      summary: 'What was found.',
      updatedAt: '2026-12-01T10:03:00.000Z',
      entities: [{ id: 'host-1', name: 'web-1', type: 'host' }, { id: 'user-1' }],
      activity: { eventCount: 3, events },
      detailsUnavailableReason: 'investigation_details_unreadable',
    },
  };

  it('has the three event kinds the node carries', () => {
    expect(events.map(({ kind }) => kind)).toEqual(kinds);
  });

  it('keeps every new investigation field through a JSON round-trip', () => {
    const trail: Trail = { batchExecutionId: 'b1', nodes: [investigation], edges: [] };

    expect(JSON.parse(JSON.stringify(trail))).toEqual(trail);
  });

  it('allows an investigation node with none of the new fields', () => {
    const bare: TrailNode = {
      id: 'investigation:c2',
      type: 'investigation',
      status: 'completed',
      title: 'Investigation',
      details: { conversationId: 'c2', alertCount: 1 },
    };

    expect(bare.details).toEqual({ conversationId: 'c2', alertCount: 1 });
  });
});

describe('trail list contract', () => {
  const item: TrailListItem = {
    batchExecutionId: 'b1',
    workflowId: 'wf-1',
    ruleId: 'rule-1',
    startedAt: '2026-12-01T10:00:00.000Z',
    status: 'completed',
    ruleName: 'Rule one',
    alertCount: 3,
    verdictCounts: { true_positive: 2, false_positive: 1 },
  };

  it('allows an item with a workflow id and no rule id', () => {
    const bare: TrailListItem = {
      batchExecutionId: 'b2',
      workflowId: 'wf-1',
      startedAt: '2026-12-01T10:00:00.000Z',
      status: 'failed',
    };

    expect(bare.ruleId).toBeUndefined();
    expect(bare.workflowId).toBe('wf-1');
  });

  it('allows a response with no totals and no truncated flag, as the unfiltered route sends', () => {
    const response: TrailListResponse = { items: [item], total: 1, page: 1, perPage: 20 };

    expect(response.verdictTotals).toBeUndefined();
    expect(response.truncated).toBeUndefined();
  });

  it('keeps the new item and response fields through a JSON round-trip', () => {
    const response: TrailListResponse = {
      items: [item],
      total: 1,
      page: 1,
      perPage: 20,
      verdictTotals: { true_positive: 1, false_positive: 1, other: 0 },
      truncated: true,
    };

    expect(JSON.parse(JSON.stringify(response))).toEqual(response);
  });
});
