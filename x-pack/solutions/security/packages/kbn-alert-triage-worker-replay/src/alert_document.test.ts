/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RUN_TAG_PREFIX, WORKER_READ_FIELDS, buildAlertDocument, runTagOf } from './alert_document';
import { arrivalOf, recordOf } from './test_helpers';

const WRITE_TIME = '2026-12-22T18:00:00.000Z';

const build = (record = recordOf(), arrival = arrivalOf(), runId = 'run-a') =>
  buildAlertDocument({ record, arrival, runId, timestamp: WRITE_TIME });

describe('buildAlertDocument', () => {
  it('stamps the write time, because the sweep reads everything newer than its look-back and a future time would be swept at once', () => {
    const { document } = build(recordOf(), arrivalOf({ atMs: 3 * 60 * 60 * 1000 }));
    expect(document['@timestamp']).toBe(WRITE_TIME);
  });

  it('tags the alert with the run so that clean can find exactly this run', () => {
    const { document } = build(recordOf(), arrivalOf(), 'run-a');
    expect(document['kibana.alert.workflow_tags']).toEqual([`${RUN_TAG_PREFIX}run-a`]);
    expect(runTagOf('run-a')).toBe('e2e-run:run-a');
  });

  it('takes rule, severity and risk from the arrival, so the profile decides how the worker groups the alerts', () => {
    const { document } = build();
    expect(document['kibana.alert.rule.uuid']).toBe('profile-rule');
    expect(document['kibana.alert.severity']).toBe('medium');
    expect(document['kibana.alert.risk_score']).toBe(47);
    expect(document['kibana.alert.rule.name']).toBe('Synthetic key rule');
  });

  it('writes the alert open, because the worker only picks open and acknowledged alerts', () => {
    expect(build().document['kibana.alert.workflow_status']).toBe('open');
  });

  it('keeps the corpus fields the worker reads', () => {
    const { document } = build();
    expect(document['user.name']).toBe('synthetic-user');
    expect(document['cloud.provider']).toBe('aws');
  });

  it('gives each run its own document id, so two runs of the same arrival never overwrite each other', () => {
    const first = build(recordOf(), arrivalOf(), 'run-a');
    const second = build(recordOf(), arrivalOf(), 'run-b');
    expect(first.id).not.toBe(second.id);
    expect(first.document['kibana.alert.uuid']).toBe(first.id);
  });

  it('reports the worker fields the record lacks and not the ones it has', () => {
    const { absentFields } = build();
    expect(absentFields).toContain('process.parent.command_line');
    expect(absentFields).not.toContain('user.name');
    expect(absentFields).not.toContain('kibana.alert.severity');
    expect(absentFields.every((field) => WORKER_READ_FIELDS.includes(field))).toBe(true);
  });
});
