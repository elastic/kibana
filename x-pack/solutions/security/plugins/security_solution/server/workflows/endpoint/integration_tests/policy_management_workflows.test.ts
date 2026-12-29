/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { parse } from 'yaml';
import { z } from '@kbn/zod/v4';
import { buildFieldsZodValidator, ExecutionStatus } from '@kbn/workflows';
import type { WorkflowYaml } from '@kbn/workflows/spec/schema';
import { executionIoId } from '@kbn/workflows/server';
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
];

const applyInputs = {
  idOrName: 'policy-one',
  changes: [{ op: 'set_field', path: 'mac.malware.mode', value: 'prevent' }],
};
const assessedPolicy = {
  id: 'resolved-policy-id',
  name: 'Resolved policy',
  revision: 3,
  version: 'opaque-assessed-version',
};
const enrollment = {
  population: 'enrolled_agents',
  source: 'fleet_status_aggregation',
  status: { online: 1 },
};
const readyAssessment = {
  status: 'success',
  result: {
    policy: assessedPolicy,
    spaceId: 'policy-management',
    requestedOperations: [],
    requestedImpact: [],
    expandedChanges: [],
    normalizedDiff: [],
    sideEffects: [],
    globalBlockers: [],
    advisories: [],
    blastRadius: enrollment,
    approvable: true,
    approvedProposalDigest: 'a'.repeat(64),
    confirmationMarkdown: '# Change table\n| Setting | From | To | Origin |',
  },
};
const appliedResult = {
  before: assessedPolicy,
  after: { ...assessedPolicy, version: 'new-version' },
  requestedChanges: [],
  sideEffects: [],
  residual: [],
  enrollment,
};

const createApplyFixture = (
  assessOutput: object = readyAssessment,
  applyOutput: object = {
    status: 'success',
    result: appliedResult,
  }
) => {
  const definition = getManagedWorkflowDefinition(ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW_ID);
  if (!definition?.yaml) throw new Error('Missing managed apply YAML');
  const fixture = new WorkflowRunFixture({ spaceId: 'policy-management' });
  const assessHandler = jest.fn(async (_context: StepHandlerContext) => ({ output: assessOutput }));
  const applyHandler = jest.fn(async (_context: StepHandlerContext) => ({ output: applyOutput }));
  fixture.dependencies.workflowsExtensions.getStepDefinition.mockImplementation((id) => {
    if (id === assessEndpointPolicyChangeStepCommonDefinition.id) {
      return { ...assessEndpointPolicyChangeStepCommonDefinition, handler: assessHandler };
    }
    if (id === applyEndpointPolicyChangeStepCommonDefinition.id) {
      return { ...applyEndpointPolicyChangeStepCommonDefinition, handler: applyHandler };
    }
    return undefined;
  });
  fixture.dependencies.workflowsExtensions.hasStepDefinition.mockImplementation(
    (id) =>
      id === assessEndpointPolicyChangeStepCommonDefinition.id ||
      id === applyEndpointPolicyChangeStepCommonDefinition.id
  );
  const execution = () => {
    const value = fixture.workflowExecutionRepositoryMock.workflowExecutions.get(
      'fake_workflow_execution_id'
    );
    if (!value) throw new Error('Missing execution');
    return value;
  };
  const waitStep = () =>
    Array.from(fixture.stepExecutionRepositoryMock.stepExecutions.values()).find(
      (step) => step.stepId === 'await_approval'
    );
  const run = (inputs: { idOrName: string; changes: object[] } = applyInputs) =>
    fixture.runWorkflow({
      workflowYaml: definition.yaml,
      workflowId: definition.id,
      inputs,
      triggeredBy: 'manual',
    });
  const resume = async (approved: boolean) => {
    const value = execution();
    value.context = { ...value.context, resumeInput: { approved } };
    await fixture.resumeWorkflow();
  };
  const output = (): object => JSON.parse(JSON.stringify(execution().context?.output));
  return { fixture, assessHandler, applyHandler, execution, output, waitStep, run, resume };
};

describe('policy management apply approval gate', () => {
  it.each([applyInputs, { idOrName: paddedIdentifier, changes: boundaryChanges }])(
    'validates trigger inputs, pauses with server content, and binds the approved write to resolved identity',
    async (inputs) => {
      const { run, execution, output, waitStep, assessHandler, applyHandler, resume } =
        createApplyFixture();
      const definition = getManagedWorkflowDefinition(ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW_ID);
      const workflow = parse(definition?.yaml ?? '') as WorkflowYaml;
      const trigger = workflow.triggers.find((candidate) => candidate.type === 'manual');
      if (
        !trigger ||
        !('inputs' in trigger) ||
        trigger.inputs === undefined ||
        Array.isArray(trigger.inputs)
      ) {
        throw new Error('Missing manual trigger inputs');
      }
      const stepInputSchema = z.toJSONSchema(
        assessEndpointPolicyChangeStepCommonDefinition.inputSchema,
        {
          target: 'draft-7',
          io: 'input',
        }
      );
      expect(collectSchemaEnums(trigger.inputs)).toEqual(collectSchemaEnums(stepInputSchema));
      const validator = buildFieldsZodValidator(trigger.inputs);
      await run(inputs);
      expect(execution().status).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(() => validator.parse(execution().context?.inputs)).not.toThrow();
      expect(assessHandler).toHaveBeenCalledTimes(1);
      const expectedAssessment = assessEndpointPolicyChangeStepCommonDefinition.inputSchema.parse({
        ...inputs,
        includeApprovalContent: true,
      });
      expect(
        assessEndpointPolicyChangeStepCommonDefinition.inputSchema.parse(
          assessHandler.mock.calls[0][0].input
        )
      ).toEqual(expectedAssessment);
      expect(waitStep()?.input).toMatchObject({
        message: readyAssessment.result.confirmationMarkdown,
      });
      expect(applyHandler).not.toHaveBeenCalled();
      await resume(true);
      expect(applyHandler).toHaveBeenCalledTimes(1);
      expect(
        applyEndpointPolicyChangeStepCommonDefinition.inputSchema.parse(
          applyHandler.mock.calls[0][0].input
        )
      ).toEqual(
        applyEndpointPolicyChangeStepCommonDefinition.inputSchema.parse({
          idOrName: assessedPolicy.id,
          expectedVersion: assessedPolicy.version,
          expectedProposalDigest: readyAssessment.result.approvedProposalDigest,
          changes: inputs.changes,
        })
      );
      expect(execution().status).toBe(ExecutionStatus.COMPLETED);
      expect(output()).toStrictEqual({
        outcome: 'applied',
        result: appliedResult,
      });
      expect(assessHandler).toHaveBeenCalledTimes(1);
    }
  );

  it('rejects a declined approval without a write', async () => {
    const { run, resume, execution, output, applyHandler } = createApplyFixture();
    await run();
    await resume(false);
    expect(execution().status).toBe(ExecutionStatus.COMPLETED);
    expect(output()).toStrictEqual({ outcome: 'rejected' });
    expect(applyHandler).not.toHaveBeenCalled();
  });

  it('routes the real approval deadline TimeoutError to outcome-only expiry', async () => {
    const { run, fixture, execution, output, waitStep, applyHandler } = createApplyFixture();
    await run();
    const deadline = new Date(new Date(waitStep()?.startedAt ?? '').getTime() + 15 * 60 * 1000);
    expect(await fixture.resumeWorkflow()).toEqual({ retryAt: deadline });
    jest.useFakeTimers({ now: deadline });
    try {
      await fixture.resumeWorkflow();
    } finally {
      jest.useRealTimers();
    }
    expect(waitStep()?.error?.type).toBe('TimeoutError');
    expect(waitStep()?.output).toStrictEqual({
      respondedBy: 'system',
      channel: 'timeout',
      respondedAt: deadline.toISOString(),
    });
    expect(execution().status).toBe(ExecutionStatus.COMPLETED);
    expect(output()).toStrictEqual({ outcome: 'expired' });
    expect(applyHandler).not.toHaveBeenCalled();
  });

  it('routes a saved-input transport TimeoutError before the approval deadline to unknown_error without a write', async () => {
    const { run, fixture, resume, execution, output, waitStep, applyHandler } =
      createApplyFixture();
    await run();
    expect(execution().status).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    const wait = waitStep();
    if (!wait?.startedAt) throw new Error('Missing started approval wait');
    const inputId = executionIoId('input', wait.id);
    const getByIds = fixture.executionsIoClient.getByIds.bind(fixture.executionsIoClient);
    const transportError = new errors.TimeoutError('Request timed out');
    let injected = 0;
    const inputRead = jest
      .spyOn(fixture.executionsIoClient, 'getByIds')
      .mockImplementation(async (ids, options) => {
        if (injected === 0 && ids.length === 1 && ids[0] === inputId) {
          injected += 1;
          throw transportError;
        }
        return getByIds(ids, options);
      });
    const beforeDeadline = new Date(new Date(wait.startedAt).getTime() + 60 * 1000);
    jest.useFakeTimers({ now: beforeDeadline });
    try {
      await resume(true);
    } finally {
      jest.useRealTimers();
    }
    expect(injected).toBe(1);
    expect(
      inputRead.mock.calls.filter(([ids]) => ids.length === 1 && ids[0] === inputId)
    ).toHaveLength(1);
    expect(waitStep()?.error).toMatchObject({
      type: 'TimeoutError',
      message: 'Request timed out',
    });
    expect(waitStep()?.output).toBeNull();
    expect(execution().status).toBe(ExecutionStatus.COMPLETED);
    expect(output()).toStrictEqual({ outcome: 'error', error: 'unknown_error' });
    expect(applyHandler).not.toHaveBeenCalled();
  });

  const assessmentFailure = {
    status: 'error',
    error: 'ambiguous_name',
    message: 'Choose a policy',
    candidates: [assessedPolicy],
    candidates_total: 2,
    candidates_truncated: true,
  };
  const blockedProjections = [
    {
      name: 'trimmed blockers with no changed settings',
      evidence: {
        globalBlockers: [],
        global_blockers_value_total: 1,
        global_blockers_value_truncated: true,
        expandedChanges: [],
      },
    },
    {
      name: 'trimmed ineligible changes with no blockers',
      evidence: {
        globalBlockers: [],
        expandedChanges: [],
        expanded_changes_value_total: 2,
        expanded_changes_value_truncated: true,
      },
    },
  ];
  it.each([
    {
      name: 'failed assessment',
      assessment: assessmentFailure,
      output: { outcome: 'error', ...assessmentFailure },
    },
    {
      name: 'missing successful result',
      assessment: { status: 'success' },
      output: { outcome: 'error', error: 'unknown_error' },
    },
    {
      name: 'missing readiness',
      assessment: { status: 'success', result: { policy: assessedPolicy } },
      output: { outcome: 'error', error: 'unknown_error' },
    },
    {
      name: 'missing proposal digest',
      assessment: {
        ...readyAssessment,
        result: { ...readyAssessment.result, approvedProposalDigest: undefined },
      },
      output: { outcome: 'error', error: 'unknown_error' },
    },
    {
      name: 'normalized no-op assessment',
      assessment: { status: 'error', error: 'no_change', message: 'No effective changes' },
      output: { outcome: 'error', error: 'no_change' },
    },
    ...blockedProjections.map(({ name, evidence }) => ({
      name,
      assessment: {
        ...readyAssessment,
        result: { ...readyAssessment.result, approvable: false, ...evidence },
      },
      output: {
        outcome: 'error',
        error: 'blocked_change',
        ...evidence,
      },
    })),
    ...[
      { id: '', version: assessedPolicy.version },
      { id: assessedPolicy.id, version: ' ' },
      { ...assessedPolicy, id_string_truncated: true },
      { ...assessedPolicy, version_string_truncated: true },
    ].map((policy) => ({
      name: 'unusable or truncated identity',
      assessment: { status: 'success', result: { policy, approvable: false } },
      output: { outcome: 'error', error: 'unknown_error' },
    })),
  ])('does not pause or write for $name', async ({ assessment, output: expectedOutput }) => {
    const { run, execution, output, waitStep, assessHandler, applyHandler } =
      createApplyFixture(assessment);
    await run();
    const { status, ...expected } = expectedOutput as typeof expectedOutput & { status?: string };
    expect(execution().status).toBe(ExecutionStatus.COMPLETED);
    expect(output()).toStrictEqual(expected);
    expect(waitStep()).toBeUndefined();
    expect(assessHandler).toHaveBeenCalledTimes(1);
    expect(applyHandler).not.toHaveBeenCalled();
  });

  it.each([
    {
      status: 'error',
      error: 'version_conflict',
      message: '',
      rejections: [],
      rejections_total: 0,
      rejections_truncated: false,
    },
    {
      status: 'error',
      error: 'write_unverified',
      before: assessedPolicy,
      observation: 'available',
      observed: { ...assessedPolicy, version: 'observed-version' },
    },
    {
      status: 'error',
      error: 'write_unverified',
      before: assessedPolicy,
      observation: 'unavailable',
    },
    { status: 'success' },
    {
      status: 'error',
      error: 'changed_since_approval',
      message:
        'Proposed policy changes differ from the approved changes; request a new assessment and approval',
    },
  ])('preserves apply failure metadata with no result or retry', async (failure) => {
    const { run, resume, execution, output, assessHandler, applyHandler } = createApplyFixture(
      readyAssessment,
      failure
    );
    await run();
    await resume(true);
    const { status, ...metadata } = failure;
    expect(execution().status).toBe(ExecutionStatus.COMPLETED);
    expect(output()).toStrictEqual({
      outcome: 'error',
      error: 'unknown_error',
      ...metadata,
    });
    expect(applyHandler).toHaveBeenCalledTimes(1);
    expect(assessHandler).toHaveBeenCalledTimes(1);
  });
});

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
