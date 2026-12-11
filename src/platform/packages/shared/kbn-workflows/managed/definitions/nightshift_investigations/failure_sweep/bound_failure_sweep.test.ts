/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW } from '.';
import { NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW } from './bound_failure_sweep';
import { WorkflowSchema } from '../../../../spec/schema';

describe('Nightshift bound investigation failure sweep workflow', () => {
  it('renders the shared sweep YAML with settings.run_as', () => {
    const rendered = parse(
      NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW.yamlTemplate({
        serviceAccountId: 'kibana/nightshift_agent',
      })
    );
    const shared = parse(NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW.yaml);

    expect(rendered.settings.run_as).toBe('kibana/nightshift_agent');
    expect({ ...rendered, settings: { ...rendered.settings, run_as: undefined } }).toEqual({
      ...shared,
      settings: { ...shared.settings, run_as: undefined },
    });
    expect(WorkflowSchema.safeParse(rendered).success).toBe(true);
  });

  it('leaves the global copy unbound', () => {
    expect(parse(NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW.yaml).settings.run_as).toBe(
      undefined
    );
  });
});
