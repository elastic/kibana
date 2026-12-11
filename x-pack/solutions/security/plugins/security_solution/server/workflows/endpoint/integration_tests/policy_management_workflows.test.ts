/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { z } from '@kbn/zod/v4';
import { buildFieldsZodValidator, ExecutionStatus } from '@kbn/workflows';
import type { WorkflowYaml } from '@kbn/workflows/spec/schema';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { WorkflowRunFixture } from '@kbn/workflows-execution-engine/test_helpers';
import {
  getManagedWorkflowDefinition,
  ENDPOINT_POLICY_MANAGEMENT_FIELD_REFERENCE_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_LIST_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_GET_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_BASELINE_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_COMPARE_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_ROLLOUT_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_ASSESS_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import {
  getEndpointPolicyFieldReferenceStepCommonDefinition,
  listEndpointPoliciesStepCommonDefinition,
  getEndpointPolicyStepCommonDefinition,
  getEndpointPolicyBaselineStepCommonDefinition,
  compareEndpointPoliciesStepCommonDefinition,
  getEndpointPolicyRolloutStatusStepCommonDefinition,
  assessEndpointPolicyChangeStepCommonDefinition,
  applyEndpointPolicyChangeStepCommonDefinition,
} from '../../../../common/workflows/step_types/endpoint/policies/steps';
import {
  POLICY_IDENTIFIER_MAX_LENGTH,
  POLICY_PATH_MAX_LENGTH,
} from '../../../../common/workflows/step_types/endpoint/policies/input_schemas';

interface EnumSchema {
  enum?: ReadonlyArray<string | number | boolean | null | object>;
  const?: string | number | boolean | null | object;
  properties?: Record<string, EnumSchema | boolean>;
  items?: EnumSchema | boolean | Array<EnumSchema | boolean>;
  oneOf?: EnumSchema[];
  anyOf?: EnumSchema[];
}

const collectSchemaEnums = (schema: EnumSchema | boolean, path = ''): Record<string, string[]> => {
  if (typeof schema === 'boolean') {
    return {};
  }
  const enums: Record<string, string[]> = {};
  const values = schema.enum ?? (schema.const === undefined ? undefined : [schema.const]);
  if (values) {
    enums[path] = values.map((value) => JSON.stringify(value)).sort();
  }
  for (const [name, property] of Object.entries(schema.properties ?? {})) {
    Object.assign(enums, collectSchemaEnums(property, `${path}/${name}`));
  }
  if (schema.items) {
    for (const item of [schema.items].flat()) {
      Object.assign(enums, collectSchemaEnums(item, `${path}/[]`));
    }
  }
  for (const [index, alternative] of (schema.oneOf ?? schema.anyOf ?? []).entries()) {
    Object.assign(enums, collectSchemaEnums(alternative, `${path}/${index}`));
  }
  return enums;
};

const paddedIdentifier = ` \t${'p'.repeat(POLICY_IDENTIFIER_MAX_LENGTH)}\n `;
const paddedPath = ` \t${'p'.repeat(POLICY_PATH_MAX_LENGTH)}\n `;
const boundaryChanges = [
  { op: 'set_protection_enabled', protection: 'malware', enabled: true },
  { op: 'set_protection_level', protection: 'ransomware', mode: 'prevent' },
  { op: 'set_field', path: paddedPath, value: false },
];

const cases = [
  {
    workflowId: ENDPOINT_POLICY_MANAGEMENT_FIELD_REFERENCE_WORKFLOW_ID,
    stepDefinition: getEndpointPolicyFieldReferenceStepCommonDefinition,
    samples: [
      { selector: { keywords: ['malware', 'mode'], os: 'windows' } },
      { selector: { keywords: [paddedIdentifier, ' mode '], os: 'mac' } },
      { selector: { path: paddedPath } },
    ],
  },
  {
    workflowId: ENDPOINT_POLICY_MANAGEMENT_LIST_WORKFLOW_ID,
    stepDefinition: listEndpointPoliciesStepCommonDefinition,
    samples: [
      { page: 2, perPage: 7, includeEndpointUsage: true },
      {},
      { page: 200 },
      { page: 200, perPage: 50, includeEndpointUsage: false },
    ],
  },
  {
    workflowId: ENDPOINT_POLICY_MANAGEMENT_GET_WORKFLOW_ID,
    stepDefinition: getEndpointPolicyStepCommonDefinition,
    samples: [{ idOrName: 'policy-one' }, { idOrName: paddedIdentifier }],
  },
  {
    workflowId: ENDPOINT_POLICY_MANAGEMENT_BASELINE_WORKFLOW_ID,
    stepDefinition: getEndpointPolicyBaselineStepCommonDefinition,
    samples: [{ preset: 'EDRComplete' }, { preset: 'DataCollection' }],
  },
  {
    workflowId: ENDPOINT_POLICY_MANAGEMENT_COMPARE_WORKFLOW_ID,
    stepDefinition: compareEndpointPoliciesStepCommonDefinition,
    samples: [
      { from: { idOrName: 'policy-one' }, to: { preset: 'NGAV' } },
      { from: { preset: 'EDREssential' }, to: { idOrName: paddedIdentifier } },
      { from: { idOrName: paddedIdentifier }, to: { idOrName: paddedIdentifier } },
    ],
  },
  {
    workflowId: ENDPOINT_POLICY_MANAGEMENT_ROLLOUT_WORKFLOW_ID,
    stepDefinition: getEndpointPolicyRolloutStatusStepCommonDefinition,
    samples: [{ idOrName: 'policy-two' }, { idOrName: paddedIdentifier }],
  },
  {
    workflowId: ENDPOINT_POLICY_MANAGEMENT_ASSESS_WORKFLOW_ID,
    stepDefinition: assessEndpointPolicyChangeStepCommonDefinition,
    samples: [
      {
        idOrName: 'policy-one',
        changes: [
          { op: 'set_protection_enabled', protection: 'malware', enabled: false },
          { op: 'set_field', path: 'windows.malware.mode', value: 'detect' },
        ],
      },
      { idOrName: paddedIdentifier, changes: boundaryChanges },
    ],
  },
  {
    workflowId: ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW_ID,
    stepDefinition: applyEndpointPolicyChangeStepCommonDefinition,
    samples: [
      {
        idOrName: 'policy-one',
        changes: [{ op: 'set_field', path: 'mac.malware.mode', value: 'prevent' }],
        expectedVersion: 'opaque-version',
      },
      {
        idOrName: paddedIdentifier,
        changes: boundaryChanges,
        expectedVersion: 'v'.repeat(POLICY_IDENTIFIER_MAX_LENGTH),
      },
    ],
  },
];

describe('policy management workflow inputs', () => {
  it.each(cases)(
    '$workflowId accepts step-valid inputs through trigger validation and forwards them to its step',
    async ({ workflowId, stepDefinition, samples }) => {
      const definition = getManagedWorkflowDefinition(workflowId);
      if (!definition?.yaml) {
        throw new Error('Missing managed workflow YAML');
      }
      const { yaml } = definition;
      const workflow = parse(yaml) as WorkflowYaml;
      expect(workflow.steps).toHaveLength(1);
      const [step] = workflow.steps;
      expect(step.type).toBe(stepDefinition.id);
      const manualTrigger = workflow.triggers.find((trigger) => trigger.type === 'manual');
      if (!manualTrigger || !('inputs' in manualTrigger) || !manualTrigger.inputs) {
        throw new Error('Missing manual trigger inputs');
      }
      if (Array.isArray(manualTrigger.inputs)) {
        throw new Error('Expected manual trigger inputs in JSON Schema object format');
      }
      const stepInputSchema = z.toJSONSchema(stepDefinition.inputSchema, {
        target: 'draft-7',
        io: 'input',
      });
      expect(collectSchemaEnums(manualTrigger.inputs)).toEqual(collectSchemaEnums(stepInputSchema));
      const inputValidator = buildFieldsZodValidator(manualTrigger.inputs);
      const fixture = new WorkflowRunFixture({ spaceId: 'policy-management' });
      for (const [sampleIndex, inputs] of samples.entries()) {
        const executionId = `${workflowId}-${sampleIndex}`;
        const expected = stepDefinition.inputSchema.parse(inputs);
        const handler = jest.fn(async (_context: StepHandlerContext) => ({ output: {} }));
        fixture.dependencies.workflowsExtensions.getStepDefinition.mockImplementation((id) =>
          id === stepDefinition.id ? { ...stepDefinition, handler } : undefined
        );
        fixture.dependencies.workflowsExtensions.hasStepDefinition.mockImplementation(
          (id) => id === stepDefinition.id
        );
        await fixture.runWorkflow({
          executionId,
          workflowYaml: yaml,
          workflowId,
          inputs,
          triggeredBy: 'manual',
        });
        const execution =
          fixture.workflowExecutionRepositoryMock.workflowExecutions.get(executionId);
        expect(() => inputValidator.parse(execution?.context?.inputs)).not.toThrow();
        expect(execution?.status).toBe(ExecutionStatus.COMPLETED);
        expect(handler).toHaveBeenCalledTimes(1);
        const [{ input }] = handler.mock.calls[0];
        expect(stepDefinition.inputSchema.parse(input)).toEqual(expected);
        expect(input).toEqual(execution?.context?.inputs);
      }
    }
  );
});
