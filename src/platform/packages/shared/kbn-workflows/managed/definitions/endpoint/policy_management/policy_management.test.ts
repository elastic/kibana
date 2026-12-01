/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW } from '.';

describe('policy management apply workflow', () => {
  it('runs only on request and has no automatic failure handling', () => {
    const workflow = parse(ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW.yaml) as {
      triggers: Array<{ type: string }>;
      settings?: { 'on-failure'?: object };
      steps: Array<{ 'on-failure'?: object }>;
    };
    expect(workflow.triggers.map(({ type }) => type)).toEqual(['manual']);
    expect(workflow.settings?.['on-failure']).toBeUndefined();
    expect(workflow.steps).toHaveLength(1);
    expect(workflow.steps[0]['on-failure']).toBeUndefined();
  });
});
