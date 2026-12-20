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
import { getManagedWorkflowDefinition } from '../../..';

interface GateStep {
  name: string;
  'on-failure'?: object;
  steps?: GateStep[];
}

const workflow = parse(ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW.yaml) as {
  triggers: Array<{ type: string; inputs: { required: string[]; properties: object } }>;
  settings?: { 'on-failure'?: object };
  steps: GateStep[];
};
const collectSteps = (steps: GateStep[]): GateStep[] =>
  steps.flatMap((step) => [step, ...collectSteps(step.steps ?? [])]);

const steps = collectSteps(workflow.steps);
const stepByName = (name: string): GateStep => {
  const step = steps.find((candidate) => candidate.name === name);
  if (!step) throw new Error('Missing workflow step');
  return step;
};

describe('policy management apply workflow', () => {
  it('updates the apply catalog version, retaining managed manual execution without retries', () => {
    expect(ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW.version).toBe(2);
    expect(ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW).toMatchObject({
      billable: false,
      management: { enablement: 'enforced', lifecycle: 'static', versionStrategy: 'auto' },
    });
    expect(workflow.triggers.map(({ type }) => type)).toEqual(['manual']);
    expect(workflow.triggers[0].inputs.required).toEqual(['idOrName', 'changes']);
    expect(workflow.triggers[0].inputs.properties).not.toHaveProperty('expectedVersion');
    expect(workflow.triggers[0].inputs.properties).not.toHaveProperty('expectedProposalDigest');
    expect(workflow.settings?.['on-failure']).toBeUndefined();
    expect(steps.filter((step) => step['on-failure'])).toEqual([stepByName('await_approval')]);
    expect(stepByName('await_approval')['on-failure']).toEqual({ continue: true });
  });

  it('keeps standalone assessment opted out of server approval content', () => {
    const standalone = getManagedWorkflowDefinition(
      'system-security-endpoint-policy-management-assess'
    );
    expect(parse(standalone?.yaml ?? '').steps[0].with).not.toHaveProperty(
      'includeApprovalContent'
    );
  });
});
