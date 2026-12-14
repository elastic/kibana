/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_ALERT_ANALYSIS_WORKFLOW_ID, parseWorkflowInputs } from './constants';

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
