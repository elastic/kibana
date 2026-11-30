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
  TRAIL_BATCH_WORKFLOW_ID,
  TRAIL_CLASSIFY_STEP_ID,
  TRAIL_CONNECTOR_KINDS,
  TRAIL_CONNECTOR_KIND_BY_LINK,
  TRAIL_EXECUTION_TEXT_MAX_LENGTH,
  TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH,
  TRAIL_NODE_UNAVAILABLE_REASONS,
  TRAIL_PROPOSAL_CREATION_WORKFLOW_ID,
  TRAIL_RANGES,
  buildTrailAlertUrl,
  buildTrailBatchUrl,
} from '..';
import type { TrailEdgeKind } from '..';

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

  it('exports the workflow and step ids', () => {
    expect(TRAIL_BATCH_WORKFLOW_ID).toBe('system-security-floor-alert-triage-batch');
    expect(TRAIL_PROPOSAL_CREATION_WORKFLOW_ID).toBe('system-create-alertzero-proposal');
    expect(TRAIL_CLASSIFY_STEP_ID).toBe('classify_alerts');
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
    const expected: Record<TrailEdgeKind, string> = {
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
});

describe('trail node unavailable reasons', () => {
  it('lists the codes the server emits, each a distinct snake_case string', () => {
    const codes = Object.values(TRAIL_NODE_UNAVAILABLE_REASONS);

    expect([...codes].sort()).toEqual([
      'creation_not_found',
      'creation_unreadable',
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

  it('bounds the detail to 64 characters', () => {
    expect(TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH).toBe(64);
  });

  it('bounds the text copied from an execution onto a node to 128 characters', () => {
    expect(TRAIL_EXECUTION_TEXT_MAX_LENGTH).toBe(128);
  });
});
