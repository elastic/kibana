/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
} from '@kbn/alertzero-common';
import { loggerMock } from '@kbn/logging-mocks';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import {
  createWorkerDependencyEvaluation,
  type WorkerDependencyEvaluators,
  type WorkerDependencyStatus,
} from '../../managed_workflows/worker_dependencies';
import type { WorkerChainExecution } from '../report_worker_outcome/verify_worker_chain';
import { getCheckWorkerDependenciesStepDefinition } from './check_worker_dependencies_step';

const COVERAGE = SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID;
const FORENSICS = SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID;
const EXECUTION_ID = 'exec-1';
const SPACE = 'space-a';
const OPTIONS = { spaceId: SPACE, workflowIdSuffix: SPACE };

type PersistedExecution = WorkerChainExecution & { workflowId: string };

/** A scheduled, top-level, managed run of a Worker's own per-space document. */
const persistedRun = (overrides: Partial<PersistedExecution> = {}): PersistedExecution => ({
  context: {},
  id: EXECUTION_ID,
  isTestRun: false,
  managed: true,
  managedBy: 'alertzero',
  originManagedWorkflowId: COVERAGE,
  spaceId: SPACE,
  triggeredBy: 'scheduled',
  workflowId: `${COVERAGE}-${SPACE}`,
  ...overrides,
});

const setup = ({
  statuses = { context_engine: 'missing', elastic_defend: 'satisfied' },
  persisted = persistedRun(),
  disable = jest.fn().mockResolvedValue(true),
  getWorkflowStatus = jest.fn().mockResolvedValue({ status: 'intact' }),
  contextIsTestRun = false,
  hasManagedClient = true,
  hasManagementReader = true,
}: {
  statuses?: Record<'context_engine' | 'elastic_defend', WorkerDependencyStatus | Error>;
  persisted?: PersistedExecution | null | Error;
  disable?: jest.Mock;
  getWorkflowStatus?: jest.Mock;
  contextIsTestRun?: boolean;
  hasManagedClient?: boolean;
  hasManagementReader?: boolean;
} = {}) => {
  const logger = loggerMock.create();
  const evaluators = Object.fromEntries(
    Object.entries(statuses).map(([id, status]) => [
      id,
      jest.fn(async () => {
        if (status instanceof Error) throw status;
        return status;
      }),
    ])
  ) as unknown as WorkerDependencyEvaluators;
  const getWorkflowExecution = jest.fn(async () => {
    if (persisted instanceof Error) throw persisted;
    return persisted;
  });
  const definition = getCheckWorkerDependenciesStepDefinition({
    createEvaluation: (spaceId) =>
      createWorkerDependencyEvaluation({ evaluators, spaceId, logger }),
    getManagedWorkflows: async () =>
      hasManagedClient ? { disable, getWorkflowStatus } : undefined,
    getWorkflowsManagement: () =>
      hasManagementReader ? ({ getWorkflowExecution } as never) : undefined,
    logger,
  });
  const run = (input: { worker_id?: string } = {}) =>
    definition.handler({
      input,
      contextManager: {
        getContext: () => ({
          execution: { id: EXECUTION_ID, isTestRun: contextIsTestRun },
          workflow: { id: 'whatever', spaceId: SPACE },
        }),
        getFakeRequest: () => ({}),
      },
    } as unknown as StepHandlerContext<never, never>);
  return { run, disable, getWorkflowStatus, getWorkflowExecution, logger, evaluators };
};

describe('alertzero.checkWorkerDependencies', () => {
  describe('turning the worker off', () => {
    it.each([
      ['disable returns true', 'turned_off', true, undefined, 'was turned off'],
      ['already off', 'already_off', false, { status: 'disabled' }, 'already off'],
      ['document gone', 'target_unavailable', false, { status: 'missing' }, 'not found'],
      ['no longer managed', 'target_unavailable', false, { status: 'not_managed' }, 'not found'],
      ['still on', 'write_failed', false, { status: 'intact' }, 'will try again'],
      ['invalid', 'write_failed', false, { status: 'invalid' }, 'will try again'],
      ['drifted', 'write_failed', false, { status: 'drifted' }, 'will try again'],
      ['status unreadable', 'write_failed', false, new Error('boom'), 'will try again'],
      ['no status', 'write_failed', false, undefined, 'will try again'],
      ['disable throws', 'write_failed', new Error('forbidden'), undefined, 'will try again'],
    ])('%s -> %s', async (_name, turnOff, disabled, status, text) => {
      const disable =
        disabled instanceof Error
          ? jest.fn().mockRejectedValue(disabled)
          : jest.fn().mockResolvedValue(disabled);
      const getWorkflowStatus =
        status instanceof Error
          ? jest.fn().mockRejectedValue(status)
          : jest.fn().mockResolvedValue(status);
      const { run, logger } = setup({ disable, getWorkflowStatus });

      const result = await run();

      // Whatever happens to the turn-off, the run still fails on the missing dependency.
      expect(result).toEqual({
        output: {
          missing: ['context_engine'],
          unknown: [],
          turnOff,
          message: expect.stringContaining(text),
        },
      });
      expect(disable).toHaveBeenCalledWith(COVERAGE, OPTIONS);
      const { message } = (result as { output: { message: string } }).output;
      expect(message).toContain('Rule Coverage');
      expect(message).toContain('contextEngine:enabled');
      expect(/turned off\.|already off\./.test(message)).toBe(
        turnOff === 'turned_off' || turnOff === 'already_off'
      );
      expect(logger.error).toHaveBeenCalledTimes(
        turnOff === 'target_unavailable' || turnOff === 'write_failed' ? 1 : 0
      );
    });

    it('turns off once, reports already off on the next run, and retries after a failed write', async () => {
      const disable = jest
        .fn()
        .mockRejectedValueOnce(new Error('write failed'))
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      const getWorkflowStatus = jest.fn().mockResolvedValue({ status: 'disabled' });
      const { run } = setup({ disable, getWorkflowStatus });

      const turnOffs = [];
      for (let i = 0; i < 3; i++) {
        turnOffs.push(((await run()) as { output: { turnOff: string } }).output.turnOff);
      }

      expect(turnOffs).toEqual(['write_failed', 'turned_off', 'already_off']);
      expect(disable).toHaveBeenCalledTimes(3);
    });
  });

  describe('combining dependencies', () => {
    const FAIL = new Error('fleet down');
    it.each([
      { name: 'all satisfied', statuses: ['satisfied', 'satisfied'], missing: [], unknown: [] },
      {
        name: 'unknown only',
        statuses: ['unknown', FAIL],
        missing: [],
        unknown: ['context_engine', 'elastic_defend'],
      },
      {
        name: 'missing wins over unknown',
        statuses: ['missing', FAIL],
        missing: ['context_engine'],
        unknown: ['elastic_defend'],
      },
    ] as const)('$name', async ({ statuses: [contextEngine, elasticDefend], missing, unknown }) => {
      const { run, disable } = setup({
        persisted: persistedRun({
          originManagedWorkflowId: FORENSICS,
          workflowId: `${FORENSICS}-${SPACE}`,
        }),
        statuses: { context_engine: contextEngine, elastic_defend: elasticDefend },
      });

      const { output } = (await run()) as { output: { missing: string[]; unknown: string[] } };

      expect(output).toMatchObject({ missing, unknown });
      expect(disable).toHaveBeenCalledTimes(missing.length);
    });
  });

  describe('trust boundary', () => {
    const TUNING = SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID;
    const refused = async (options: Parameters<typeof setup>[0], input: { worker_id?: string }) => {
      const { run, disable, getWorkflowStatus, evaluators, logger } = setup(options);

      expect(await run(input)).toEqual({ error: new Error('step_not_authorized') });
      expect(disable).not.toHaveBeenCalled();
      expect(getWorkflowStatus).not.toHaveBeenCalled();
      expect(evaluators.context_engine).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('step_not_authorized'));
    };

    it.each<[string, Partial<PersistedExecution>]>([
      ['unmanaged workflow', { managed: false }],
      ['managed by another plugin', { managedBy: 'someone_else' }],
      ['inline run carrying an installed worker id', { managed: false, managedBy: null }],
      ['persisted test run', { isTestRun: true }],
      ['persisted workflow id of another space', { workflowId: `${COVERAGE}-space-b` }],
      ['persisted space of another space', { spaceId: 'space-b' }],
      ['persisted id of another execution', { id: 'someone-elses' }],
      [
        'child workflow (global coverage sweep)',
        {
          originManagedWorkflowId: null,
          triggeredBy: 'workflow-step',
          workflowId: 'system-security-coverage-worker',
        },
      ],
      ['child workflow of a worker', { triggeredBy: 'workflow-step' }],
      [
        'managed workflow that is not a worker',
        { originManagedWorkflowId: null, workflowId: `some-rule-workflow-${SPACE}` },
      ],
      [
        'worker with no registered dependencies',
        { originManagedWorkflowId: TUNING, workflowId: `${TUNING}-${SPACE}` },
      ],
    ])('refuses %s and calls nothing', (_name, overrides) =>
      refused({ persisted: persistedRun(overrides) }, {})
    );

    it.each<[string, Parameters<typeof setup>[0], { worker_id?: string }]>([
      ['context test run', { contextIsTestRun: true }, {}],
      ['worker_id of another worker', {}, { worker_id: FORENSICS }],
      ['persisted execution missing', { persisted: null }, {}],
      ['no management reader', { hasManagementReader: false }, {}],
      ['persisted execution unreadable', { persisted: new Error('es down') }, {}],
    ])('refuses %s and calls nothing', (_name, options, input) => refused(options, input));

    it('turns off the worker of the persisted execution, read once as the run, when worker_id matches', async () => {
      const { run, disable, getWorkflowExecution, evaluators } = setup();

      await run({ worker_id: COVERAGE });

      expect(getWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(getWorkflowExecution).toHaveBeenCalledWith(EXECUTION_ID, SPACE, {
        omitStepExecutions: true,
        request: {},
      });
      expect(evaluators.context_engine).toHaveBeenCalledWith(SPACE);
      expect(disable).toHaveBeenCalledTimes(1);
      expect(disable).toHaveBeenCalledWith(COVERAGE, OPTIONS);
    });

    it('reports write_failed, and still reports missing, without a managed workflows client', async () => {
      const { run, logger } = setup({ hasManagedClient: false });

      expect(await run()).toMatchObject({
        output: { missing: ['context_engine'], turnOff: 'write_failed' },
      });
      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
