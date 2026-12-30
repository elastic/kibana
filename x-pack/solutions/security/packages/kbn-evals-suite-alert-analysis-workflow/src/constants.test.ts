/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID,
  DEFAULT_ALERT_ANALYSIS_WORKFLOW_ID,
  parseWorkflowInputs,
  workerFlagInputs,
} from './constants';

describe('parseWorkflowInputs', () => {
  it('returns no inputs when the variable is not set', () => {
    expect(parseWorkflowInputs(undefined)).toEqual({});
    expect(parseWorkflowInputs('')).toEqual({});
  });

  it('parses a JSON object', () => {
    expect(parseWorkflowInputs('{"tagPrefix":"copy"}')).toEqual({ tagPrefix: 'copy' });
  });

  it.each(['[]', '"text"', 'null', '1'])('rejects %s, which is not an object', (raw) => {
    expect(() => parseWorkflowInputs(raw)).toThrow(/must be a JSON object/);
  });
});

describe('default workflow id', () => {
  it('is the managed alert analysis workflow', () => {
    expect(DEFAULT_ALERT_ANALYSIS_WORKFLOW_ID).toBe('system-security-alert-analysis');
  });
});

// The copy declares no `calledByWorker` input and rejects an undeclared one, so sending it to the
// copy fails every run. The original still needs it to take the Worker path.
describe('workerFlagInputs', () => {
  it('marks a run of the original as the Worker path', () => {
    expect(workerFlagInputs(DEFAULT_ALERT_ANALYSIS_WORKFLOW_ID)).toEqual({ calledByWorker: true });
  });

  it('sends nothing to the AlertZero copy', () => {
    expect(workerFlagInputs(ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID)).toEqual({});
  });
});
