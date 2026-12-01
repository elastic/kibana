/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import {
  TRAIL_CLOSE_ALERTS_ACTION_WORKFLOW_ID,
  TRAIL_PROPOSAL_CREATION_WORKFLOW_ID,
} from '@kbn/alertzero-common';
import {
  ALERTZERO_ACTION_CLOSE_ALERTS_FP_WORKFLOW_ID,
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { CLASSIFY_ALERTS_STEP_ID } from './readers/executions_reader';

// The trail reads executions by these ids: a rename that is not followed here would make a trail
// read nothing, with no error.
describe('trail workflow and step ids', () => {
  it('the browser copy of the proposal creation workflow id is the managed workflow id', () => {
    expect(TRAIL_PROPOSAL_CREATION_WORKFLOW_ID).toBe(ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID);
  });

  it('the browser copy of the close-alerts action workflow id is the managed workflow id', () => {
    expect(TRAIL_CLOSE_ALERTS_ACTION_WORKFLOW_ID).toBe(
      ALERTZERO_ACTION_CLOSE_ALERTS_FP_WORKFLOW_ID
    );
  });

  it('the classification step id is a step of the managed batch workflow', () => {
    const definition = getManagedWorkflowDefinition(ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID);
    const yaml = definition && 'yaml' in definition ? definition.yaml : undefined;
    if (yaml === undefined) throw new Error('The batch workflow has no static YAML');

    const { steps } = parse(yaml) as { steps: Array<{ name: string }> };

    expect(steps.map(({ name }) => name)).toContain(CLASSIFY_ALERTS_STEP_ID);
  });
});
