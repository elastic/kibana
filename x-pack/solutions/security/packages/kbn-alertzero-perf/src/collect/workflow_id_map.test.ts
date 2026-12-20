/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  canonicalizeWorkflowId,
  mergeWorkflowRunsByCanonicalId,
  withCanonicalWorkflowIds,
} from './workflow_id_map';

describe('canonicalizeWorkflowId', () => {
  it('maps the standalone Alert Analysis id onto the floor Worker copy', () => {
    expect(canonicalizeWorkflowId('system-security-alert-analysis')).toBe(
      'system-security-floor-alert-analysis'
    );
  });

  it('leaves current ids alone', () => {
    expect(canonicalizeWorkflowId('system-security-floor-alert-analysis')).toBe(
      'system-security-floor-alert-analysis'
    );
    expect(canonicalizeWorkflowId('system-alertzero-investigation-summary')).toBe(
      'system-alertzero-investigation-summary'
    );
  });
});

describe('mergeWorkflowRunsByCanonicalId', () => {
  it('remaps a baseline alert-analysis row onto the floor id', () => {
    expect(
      mergeWorkflowRunsByCanonicalId([
        {
          workflowId: 'system-security-alert-analysis',
          runs: 8060,
          completed: 8046,
          failed: 14,
          skipped: 0,
        },
      ])
    ).toEqual([
      {
        workflowId: 'system-security-floor-alert-analysis',
        workflowIdSource: 'system-security-alert-analysis',
        runs: 8060,
        completed: 8046,
        failed: 14,
        skipped: 0,
      },
    ]);
  });

  it('sums a legacy row with a current row that share a canonical id', () => {
    expect(
      mergeWorkflowRunsByCanonicalId([
        {
          workflowId: 'system-security-alert-analysis',
          runs: 100,
          completed: 90,
          failed: 5,
          skipped: 0,
          cancelled: 5,
        },
        {
          workflowId: 'system-security-floor-alert-analysis',
          runs: 50,
          completed: 40,
          failed: 0,
          skipped: 0,
          cancelled: 10,
          running: 0,
        },
      ])
    ).toEqual([
      {
        workflowId: 'system-security-floor-alert-analysis',
        workflowIdSource: 'system-security-alert-analysis',
        runs: 150,
        completed: 130,
        failed: 5,
        skipped: 0,
        cancelled: 15,
        running: 0,
      },
    ]);
  });
});

describe('withCanonicalWorkflowIds', () => {
  it('labels workflow_runs rows and leaves other metrics alone', () => {
    expect(
      withCanonicalWorkflowIds([
        {
          metric: 'workflow_runs',
          workflowId: 'system-security-alert-analysis',
          runs: 1,
        },
        { metric: 'alerts_per_hour', alerts: 3 },
      ])
    ).toEqual([
      {
        metric: 'workflow_runs',
        workflowId: 'system-security-alert-analysis',
        workflow_id_canonical: 'system-security-floor-alert-analysis',
        runs: 1,
      },
      { metric: 'alerts_per_hour', alerts: 3 },
    ]);
  });
});
