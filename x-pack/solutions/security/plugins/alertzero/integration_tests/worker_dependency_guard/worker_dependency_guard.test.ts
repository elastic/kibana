/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import YAML from 'yaml';
import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID as COVERAGE,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID as FORENSICS,
} from '@kbn/alertzero-common';
import { loggerMock } from '@kbn/logging-mocks';
import type { EsWorkflowExecution, WorkflowYaml } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { WorkflowRunFixture } from '@kbn/workflows-execution-engine/test_helpers';
import {
  createWorkerDependencyEvaluation,
  type WorkerDependencyEvaluators,
  type WorkerDependencyStatus,
} from '../../server/managed_workflows/worker_dependencies';
import { getCheckWorkerDependenciesStepDefinition } from '../../server/step_types/check_worker_dependencies';
import { getReportWorkerOutcomeStepDefinition } from '../../server/step_types/report_worker_outcome/report_worker_outcome_step';
import { getManagedYaml } from '../../server/step_types/report_worker_outcome/shipped_yaml_contract.test_helpers';

/**
 * Drives the REAL execution engine through the REAL, UNMODIFIED top-level workflows of the two
 * Workers that require a dependency, with the real guard step and report step. It proves the
 * plumbing the unit tests can't reach: the engine renders the guard's `if` conditions and
 * `message` from the step output, the run fails exactly once and never starts the Worker's work,
 * and the guard turns the Worker off through the owner-bound client. The managed workflows
 * client and the Workflows management API are fakes; the persisted execution is the row the
 * engine itself reads and writes.
 */

type Statuses = Record<'context_engine' | 'elastic_defend', WorkerDependencyStatus | Error>;

const SATISFIED: Statuses = { context_engine: 'satisfied', elastic_defend: 'satisfied' };

const FIRST_WORK_STEP: Record<string, string> = {
  [COVERAGE]: 'run_rule_coverage',
  [FORENSICS]: 'resolve_batch_size',
};

const setup = ({
  workerId,
  statuses = SATISFIED,
  persisted = {},
}: {
  workerId: string;
  statuses?: Statuses;
  /** Fields of the persisted execution to override, such as an unmanaged run. */
  persisted?: Partial<EsWorkflowExecution>;
}) => {
  const disable = jest.fn().mockResolvedValue(true);
  const engine = new WorkflowRunFixture({ spaceId: 'space-a' });
  const logger = loggerMock.create();
  const evaluators = Object.fromEntries(
    Object.entries(statuses).map(([id, status]) => [
      id,
      async () => {
        if (status instanceof Error) throw status;
        return status;
      },
    ])
  ) as unknown as WorkerDependencyEvaluators;

  const stepDefinitions = [
    getCheckWorkerDependenciesStepDefinition({
      createEvaluation: (spaceId) =>
        createWorkerDependencyEvaluation({ evaluators, spaceId, logger }),
      getManagedWorkflows: async () => ({ disable, getWorkflowStatus: jest.fn() }),
      getWorkflowsManagement: () =>
        ({
          getWorkflowExecution: async (id: string) =>
            engine.workflowExecutionRepositoryMock.workflowExecutions.get(id) ?? null,
        }) as never,
      logger,
    }),
    getReportWorkerOutcomeStepDefinition({
      analytics: { reportEvent: jest.fn() } as never,
      areServiceAccountsEnabled: () => true,
      getManagedWorkflowState: async () => undefined,
      getWorkflowsManagement: () => undefined,
      // Opted out: the step still validates its rendered input, then skips the report.
      isTelemetryOptedIn: async () => false,
      logger,
    }),
  ];
  const byId = new Map(stepDefinitions.map((definition: any) => [definition.id, definition]));
  engine.dependencies.workflowsExtensions.hasStepDefinition = jest.fn((type: string) =>
    byId.has(type)
  ) as never;
  engine.dependencies.workflowsExtensions.getStepDefinition = jest.fn((type: string) =>
    byId.get(type)
  ) as never;

  const runTick = async (executionId = 'exec-1') => {
    const workflowYaml = getManagedYaml(workerId);
    engine.workflowExecutionRepositoryMock.workflowExecutions.set(executionId, {
      id: executionId,
      spaceId: engine.spaceId,
      workflowId: `${workerId}-${engine.spaceId}`,
      isTestRun: false,
      managed: true,
      managedBy: 'alertzero',
      originManagedWorkflowId: workerId,
      workflowDefinition: YAML.parseDocument(workflowYaml).toJSON() as WorkflowYaml,
      context: {},
      status: ExecutionStatus.PENDING,
      createdAt: new Date().toISOString(),
      createdBy: 'system',
      triggeredBy: 'scheduled',
      ...persisted,
    } as EsWorkflowExecution);
    await engine.runExistingExecution(executionId);
    return engine.getExecution(executionId);
  };

  const stepStatuses = (): Record<string, string> =>
    Object.fromEntries(
      [...engine.stepExecutionRepositoryMock.stepExecutions.values()].map((step) => [
        step.stepId,
        step.status,
      ])
    );
  const stepOutput = (stepId: string) =>
    [...engine.stepExecutionRepositoryMock.stepExecutions.values()].find(
      (step) => step.stepId === stepId
    )?.output as Record<string, unknown> | undefined;

  return { disable, engine, logger, runTick, stepOutput, stepStatuses };
};

describe('AlertZero Worker dependency guard in the real execution engine', () => {
  describe.each([
    [COVERAGE, 'Rule Coverage', { context_engine: 'missing', elastic_defend: 'satisfied' }],
    [FORENSICS, 'Endpoint Analysis', { context_engine: 'satisfied', elastic_defend: 'missing' }],
  ] as const)('%s', (workerId, name, statuses) => {
    it('fails the one run, turns the Worker off, and never starts its work', async () => {
      const { disable, engine, runTick, stepOutput, stepStatuses } = setup({ workerId, statuses });

      const execution = await runTick();

      expect(execution?.status).toBe(ExecutionStatus.FAILED);
      expect(execution?.error?.message).toEqual(expect.stringContaining(name));
      expect(execution?.error?.message).toEqual(
        expect.stringContaining('The worker was turned off.')
      );
      expect(stepOutput('check_worker_dependencies')).toMatchObject({
        turnOff: 'turned_off',
        missing: [
          Object.keys(statuses).find((id) => statuses[id as keyof typeof statuses] === 'missing'),
        ],
      });
      expect(stepStatuses()).toMatchObject({
        check_worker_dependencies: 'completed',
        report_worker_blocked: 'completed',
        fail_dependency_missing: 'completed',
      });
      expect(stepStatuses()).not.toHaveProperty(FIRST_WORK_STEP[workerId]);
      // One failed execution: nothing was dispatched to a child.
      expect(
        [...engine.workflowExecutionRepositoryMock.workflowExecutions.values()].filter(
          ({ status }) => status === ExecutionStatus.FAILED
        )
      ).toHaveLength(1);
      expect(engine.workflowsExecutionEngineMock.executeWorkflow).not.toHaveBeenCalled();
      expect(disable).toHaveBeenCalledTimes(1);
      expect(disable).toHaveBeenCalledWith(workerId, {
        spaceId: 'space-a',
        workflowIdSuffix: 'space-a',
      });
    });
  });

  it.each([
    ['every dependency satisfied', SATISFIED],
    [
      'a dependency that could not be read',
      { ...SATISFIED, elastic_defend: new Error('fleet down') },
    ],
  ])('carries on with the Worker run, with %s', async (_name, statuses) => {
    const { disable, runTick, stepStatuses } = setup({ workerId: FORENSICS, statuses });

    await runTick();

    expect(disable).not.toHaveBeenCalled();
    // A step whose `if` is false never starts, so it leaves no step execution.
    const executed = stepStatuses();
    expect(executed).toMatchObject({
      check_worker_dependencies: 'completed',
      resolve_batch_size: 'completed',
    });
    expect(executed).not.toHaveProperty('report_worker_blocked');
    expect(executed).not.toHaveProperty('fail_dependency_missing');
  });

  it('refuses a run of the same workflow that is not a managed Worker run, and changes nothing', async () => {
    const { disable, runTick, stepStatuses } = setup({
      workerId: COVERAGE,
      statuses: { context_engine: 'missing', elastic_defend: 'satisfied' },
      persisted: { managed: false, managedBy: null, originManagedWorkflowId: null } as never,
    });

    const execution = await runTick();

    expect(execution?.status).toBe(ExecutionStatus.FAILED);
    expect(execution?.error?.message).toEqual(expect.stringContaining('step_not_authorized'));
    expect(disable).not.toHaveBeenCalled();
    expect(stepStatuses()).not.toHaveProperty('run_rule_coverage');
  });
});
