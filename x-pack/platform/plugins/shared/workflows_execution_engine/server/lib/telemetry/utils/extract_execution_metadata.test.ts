/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowExecution, EsWorkflowStepExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import type { WorkflowYaml } from '@kbn/workflows/spec/schema';
import {
  extractAlertRuleId,
  extractCompositionContext,
  extractEventChainDepthFromExecution,
  extractEventChainVisitedWorkflowIdsFromExecution,
  extractExecutionMetadata,
  extractQueueDelayMs,
  extractRunAs,
  extractTimeToFirstStep,
  mergeEmitterWorkflowIntoEventChainVisited,
} from './extract_execution_metadata';

const createMockWorkflowExecution = (
  overrides?: Partial<EsWorkflowExecution>
): EsWorkflowExecution => ({
  id: 'exec-1',
  workflowId: 'wf-1',
  spaceId: 'default',
  isTestRun: false,
  status: ExecutionStatus.COMPLETED,
  context: {},
  workflowDefinition: {
    steps: [{ name: 's1', type: 'console' }],
    triggers: [{ type: 'manual' }],
  } as Partial<WorkflowYaml> as WorkflowYaml,
  yaml: '',
  scopeStack: [],
  createdAt: '2024-01-01T00:00:00.000Z',
  error: null,
  createdBy: 'user',
  startedAt: '2024-01-01T00:00:00.000Z',
  finishedAt: '2024-01-01T00:01:00.000Z',
  cancelRequested: false,
  duration: 60000,
  triggeredBy: 'manual',
  ...overrides,
});

const createMockStepExecution = (
  overrides?: Partial<EsWorkflowStepExecution>
): EsWorkflowStepExecution => ({
  id: 'step-exec-1',
  stepId: 'step-a',
  stepType: 'console',
  spaceId: 'default',
  scopeStack: [],
  workflowRunId: 'exec-1',
  workflowId: 'wf-1',
  status: ExecutionStatus.COMPLETED,
  startedAt: '2024-01-01T00:00:05.000Z',
  finishedAt: '2024-01-01T00:00:10.000Z',
  executionTimeMs: 5000,
  topologicalIndex: 0,
  globalExecutionIndex: 0,
  stepExecutionIndex: 0,
  ...overrides,
});

/** Minimal fixture: extractCompositionContext only reads triggeredBy and context. */
function compositionFixture(
  triggeredBy: string,
  context: Record<string, unknown>
): EsWorkflowExecution {
  return { triggeredBy, context } as unknown as EsWorkflowExecution;
}

describe('extractExecutionMetadata', () => {
  it('aggregates step status counts and connector types', () => {
    const wfExec = createMockWorkflowExecution();
    const steps = [
      createMockStepExecution({
        id: '1',
        stepId: 'a',
        status: ExecutionStatus.COMPLETED,
        stepType: 'slack.postMessage',
      }),
      createMockStepExecution({
        id: '2',
        stepId: 'b',
        status: ExecutionStatus.FAILED,
        stepType: 'console',
      }),
      createMockStepExecution({
        id: '3',
        stepId: 'c',
        status: ExecutionStatus.SKIPPED,
        stepType: 'if',
      }),
    ];
    const meta = extractExecutionMetadata(wfExec, steps);
    expect(meta).toMatchObject({
      executedStepCount: 3,
      successfulStepCount: 1,
      failedStepCount: 1,
      skippedStepCount: 1,
      executedConnectorTypes: ['slack'],
      uniqueStepIdsExecuted: 3,
      maxExecutionDepth: 0,
      hasRetries: false,
    });
  });

  it('detects retries when the same stepId appears more than once', () => {
    const wfExec = createMockWorkflowExecution();
    const steps = [
      createMockStepExecution({ id: '1', stepId: 'same' }),
      createMockStepExecution({ id: '2', stepId: 'same' }),
    ];
    expect(extractExecutionMetadata(wfExec, steps).hasRetries).toBe(true);
  });

  it('computes maxExecutionDepth from scopeStack length', () => {
    const wfExec = createMockWorkflowExecution();
    const steps = [
      createMockStepExecution({
        scopeStack: [
          {
            stepId: 'outer',
            nestedScopes: [{ nodeId: 'n1', nodeType: 'foreach' }],
          },
        ],
      }),
      createMockStepExecution({
        scopeStack: [
          {
            stepId: 'outer',
            nestedScopes: [{ nodeId: 'n1', nodeType: 'foreach' }],
          },
          {
            stepId: 'inner',
            nestedScopes: [],
          },
        ],
      }),
    ];
    expect(extractExecutionMetadata(wfExec, steps).maxExecutionDepth).toBe(2);
  });

  it('sets hasErrorHandling when steps failed but workflow did not fail or cancel', () => {
    const wfOk = createMockWorkflowExecution({ status: ExecutionStatus.COMPLETED });
    const wfFailed = createMockWorkflowExecution({ status: ExecutionStatus.FAILED });
    const wfCancelled = createMockWorkflowExecution({ status: ExecutionStatus.CANCELLED });
    const steps = [
      createMockStepExecution({ id: '1', status: ExecutionStatus.FAILED }),
      createMockStepExecution({ id: '2', status: ExecutionStatus.COMPLETED }),
    ];
    expect(extractExecutionMetadata(wfOk, steps).hasErrorHandling).toBe(true);
    expect(extractExecutionMetadata(wfFailed, steps).hasErrorHandling).toBe(false);
    expect(extractExecutionMetadata(wfCancelled, steps).hasErrorHandling).toBe(false);
  });

  it('includes ruleId, queue delay, time to first step, timeout fields when applicable', () => {
    const wfDef = {
      steps: [{ name: 's1', type: 'console' }],
      triggers: [{ type: 'manual' }],
      settings: { timeout: '1m' },
    } as Partial<WorkflowYaml> as WorkflowYaml;

    const wfExec = createMockWorkflowExecution({
      triggeredBy: 'alert',
      status: ExecutionStatus.TIMED_OUT,
      startedAt: '2024-01-01T00:00:00.000Z',
      finishedAt: '2024-01-01T00:01:30.000Z',
      duration: 90000,
      context: {
        event: { type: 'alert', rule: { id: 'rule-xyz' } },
      },
      queueMetrics: {
        startedAt: '2024-01-01T00:00:00.000Z',
        queueDelayMs: 42,
        scheduleDelayMs: null,
      },
      workflowDefinition: wfDef,
    });

    const steps = [
      createMockStepExecution({
        startedAt: '2024-01-01T00:00:10.000Z',
        executionTimeMs: 100,
        stepType: 'elasticsearch.search',
      }),
      createMockStepExecution({
        id: 'se2',
        stepId: 'step-b',
        startedAt: '2024-01-01T00:00:20.000Z',
        executionTimeMs: 300,
        stepType: 'elasticsearch.search',
      }),
    ];

    const meta = extractExecutionMetadata(wfExec, steps);
    expect(meta.ruleId).toBe('rule-xyz');
    expect(meta.queueDelayMs).toBe(42);
    expect(meta.timeToFirstStep).toBe(10000);
    expect(meta.timedOut).toBe(true);
    expect(meta.timeoutMs).toBe(60000);
    expect(meta.timeoutExceededByMs).toBe(30000);
    expect(meta.stepDurations).toHaveLength(2);
    expect(meta.stepAvgDurationsByType).toEqual({ elasticsearch_search: 200 });
  });

  it('includes emitToStartMs for event-driven executions with dispatch metadata', () => {
    const wfExec = createMockWorkflowExecution({
      triggeredBy: 'cases.caseCreated',
      startedAt: '2024-01-01T00:00:05.000Z',
      context: {
        metadata: { eventDispatchTimestamp: '2024-01-01T00:00:01.000Z' },
      },
    });

    const meta = extractExecutionMetadata(wfExec, []);
    expect(meta.emitToStartMs).toBe(4000);
  });

  it('includes emitToStartMs when dispatch metadata is only on top-level execution.metadata', () => {
    const wfExec = createMockWorkflowExecution({
      triggeredBy: 'cases.caseCreated',
      startedAt: '2024-01-01T00:00:05.000Z',
      context: {},
      metadata: { eventDispatchTimestamp: '2024-01-01T00:00:01.000Z' },
    });

    expect(extractExecutionMetadata(wfExec, []).emitToStartMs).toBe(4000);
  });

  it('prefers top-level metadata eventDispatchTimestamp over context.metadata when both exist', () => {
    const wfExec = createMockWorkflowExecution({
      triggeredBy: 'cases.caseCreated',
      startedAt: '2024-01-01T00:00:10.000Z',
      context: {
        metadata: { eventDispatchTimestamp: '2024-01-01T00:00:08.000Z' },
      },
      metadata: { eventDispatchTimestamp: '2024-01-01T00:00:01.000Z' },
    });

    expect(extractExecutionMetadata(wfExec, []).emitToStartMs).toBe(9000);
  });

  it('omits optional execution fields when there is nothing to report', () => {
    const wfExec = createMockWorkflowExecution();
    const meta = extractExecutionMetadata(wfExec, []);
    expect(meta.ruleId).toBeUndefined();
    expect(meta.queueDelayMs).toBeUndefined();
    expect(meta.emitToStartMs).toBeUndefined();
    expect(meta.timeToFirstStep).toBeUndefined();
    expect(meta.stepDurations).toBeUndefined();
    expect(meta.stepAvgDurationsByType).toBeUndefined();
    expect(meta.timeoutMs).toBeUndefined();
    expect(meta.timeoutExceededByMs).toBeUndefined();
  });

  it('omits emitToStartMs when dispatch timestamp is invalid or after startedAt', () => {
    const wfExecInvalid = createMockWorkflowExecution({
      context: {
        metadata: { eventDispatchTimestamp: 'not-a-date' },
      },
    });
    const wfExecFuture = createMockWorkflowExecution({
      startedAt: '2024-01-01T00:00:00.000Z',
      context: {
        metadata: { eventDispatchTimestamp: '2024-01-01T00:00:05.000Z' },
      },
    });

    expect(extractExecutionMetadata(wfExecInvalid, []).emitToStartMs).toBeUndefined();
    expect(extractExecutionMetadata(wfExecFuture, []).emitToStartMs).toBeUndefined();
  });
});

describe('extractAlertRuleId', () => {
  const baseExec = (overrides?: Partial<EsWorkflowExecution>): EsWorkflowExecution => ({
    id: 'e',
    workflowId: 'w',
    spaceId: 'default',
    isTestRun: false,
    status: ExecutionStatus.COMPLETED,
    context: {},
    workflowDefinition: { steps: [], triggers: [] } as Partial<WorkflowYaml> as WorkflowYaml,
    yaml: '',
    scopeStack: [],
    createdAt: '2024-01-01T00:00:00.000Z',
    error: null,
    startedAt: '2024-01-01T00:00:00.000Z',
    finishedAt: '2024-01-01T00:00:01.000Z',
    cancelRequested: false,
    duration: 1000,
    triggeredBy: 'manual',
    ...overrides,
  });

  it('returns undefined when not triggered by alert', () => {
    expect(extractAlertRuleId(baseExec())).toBeUndefined();
  });

  it('returns rule id from context when triggered by alert', () => {
    expect(
      extractAlertRuleId(
        baseExec({
          triggeredBy: 'alert',
          context: { event: { type: 'alert', rule: { id: 'r1' } } },
        })
      )
    ).toBe('r1');
  });

  it('returns undefined when event type or rule id is missing', () => {
    expect(
      extractAlertRuleId(
        baseExec({
          triggeredBy: 'alert',
          context: { event: { type: 'signal', rule: { id: 'r1' } } },
        })
      )
    ).toBeUndefined();
  });
});

describe('extractTimeToFirstStep', () => {
  const wfExec: EsWorkflowExecution = {
    id: 'e',
    workflowId: 'w',
    spaceId: 'default',
    isTestRun: false,
    status: ExecutionStatus.RUNNING,
    context: {},
    workflowDefinition: { steps: [], triggers: [] } as Partial<WorkflowYaml> as WorkflowYaml,
    yaml: '',
    scopeStack: [],
    createdAt: '2024-01-01T00:00:00.000Z',
    error: null,
    startedAt: '2024-01-01T00:00:00.000Z',
    finishedAt: '2024-01-01T00:00:01.000Z',
    cancelRequested: false,
    duration: 1000,
    triggeredBy: 'manual',
  };

  it('returns undefined when there are no steps', () => {
    expect(extractTimeToFirstStep(wfExec, [])).toBeUndefined();
  });

  it('returns delta from workflow start to earliest step start', () => {
    const steps = [
      createMockStepExecution({
        stepId: 'late',
        startedAt: '2024-01-01T00:00:20.000Z',
      }),
      createMockStepExecution({
        id: 'se2',
        stepId: 'early',
        startedAt: '2024-01-01T00:00:05.000Z',
      }),
    ];
    expect(extractTimeToFirstStep(wfExec, steps)).toBe(5000);
  });
});

describe('extractQueueDelayMs', () => {
  const baseExec = (overrides?: Partial<EsWorkflowExecution>): EsWorkflowExecution => ({
    id: 'e',
    workflowId: 'w',
    spaceId: 'default',
    isTestRun: false,
    status: ExecutionStatus.COMPLETED,
    context: {},
    workflowDefinition: { steps: [], triggers: [] } as Partial<WorkflowYaml> as WorkflowYaml,
    yaml: '',
    scopeStack: [],
    createdAt: '2024-01-01T00:00:00.000Z',
    error: null,
    startedAt: '2024-01-01T00:00:10.000Z',
    finishedAt: '2024-01-01T00:00:11.000Z',
    cancelRequested: false,
    duration: 1000,
    triggeredBy: 'manual',
    ...overrides,
  });

  it('prefers queueMetrics.queueDelayMs when set', () => {
    expect(
      extractQueueDelayMs(
        baseExec({
          queueMetrics: {
            startedAt: '2024-01-01T00:00:10.000Z',
            queueDelayMs: 99,
            scheduleDelayMs: null,
          },
        })
      )
    ).toBe(99);
  });

  it('derives delay from taskRunAt and startedAt for scheduled runs', () => {
    expect(
      extractQueueDelayMs(
        baseExec({
          triggeredBy: 'scheduled',
          taskRunAt: '2024-01-01T00:00:00.000Z',
          startedAt: '2024-01-01T00:00:15.000Z',
        })
      )
    ).toBe(15000);
  });

  it('returns undefined for negative scheduled delay', () => {
    expect(
      extractQueueDelayMs(
        baseExec({
          triggeredBy: 'scheduled',
          taskRunAt: '2024-01-01T00:01:00.000Z',
          startedAt: '2024-01-01T00:00:00.000Z',
        })
      )
    ).toBeUndefined();
  });
});

describe('extractRunAs', () => {
  const definitionWithRunAs = (runAs?: string): WorkflowYaml =>
    ({
      steps: [],
      ...(runAs && { settings: { run_as: runAs } }),
    }) as Partial<WorkflowYaml> as WorkflowYaml;

  it('reports user for an execution with no service account', () => {
    expect(extractRunAs(createMockWorkflowExecution())).toEqual({ runAs: 'user' });
  });

  it("reports a service account set by the workflow's own settings.run_as", () => {
    expect(
      extractRunAs(
        createMockWorkflowExecution({
          workflowDefinition: definitionWithRunAs('sa-1'),
          effectiveIdentity: { type: 'service_account', id: 'sa-1' },
        })
      )
    ).toEqual({ runAs: 'service_account', runAsMode: 'service_account', runAsInherited: false });
  });

  it('reports a service account inherited from the parent workflow', () => {
    expect(
      extractRunAs(
        createMockWorkflowExecution({
          workflowDefinition: definitionWithRunAs(),
          effectiveIdentity: {
            type: 'service_account',
            id: 'sa-parent',
            inheritedFrom: { workloadId: 'parent-wf' },
          },
        })
      )
    ).toEqual({ runAs: 'service_account', runAsMode: 'service_account', runAsInherited: true });
  });

  it("reports an inherited service account that overrides the child's own settings.run_as", () => {
    expect(
      extractRunAs(
        createMockWorkflowExecution({
          workflowDefinition: definitionWithRunAs('sa-child'),
          effectiveIdentity: {
            type: 'service_account',
            id: 'sa-parent',
            inheritedFrom: { workloadId: 'parent-wf' },
          },
        })
      )
    ).toEqual({ runAs: 'service_account', runAsMode: 'service_account', runAsInherited: true });
  });

  it('reports user without runAsMode when a non-inherited identity has no settings.run_as, as the runner does', () => {
    expect(
      extractRunAs(
        createMockWorkflowExecution({
          workflowDefinition: definitionWithRunAs(),
          effectiveIdentity: { type: 'service_account', id: 'sa-1' },
        })
      )
    ).toEqual({ runAs: 'user' });
  });

  it.each(['owner', 'initiator'] as const)(
    'reports runAs user with runAsMode %s for an explicit user effectiveIdentity',
    (mode) => {
      expect(
        extractRunAs(
          createMockWorkflowExecution({
            workflowDefinition: definitionWithRunAs('sa-1'),
            effectiveIdentity: {
              type: 'user',
              mode,
              username: 'alice',
              realm: 'native',
            },
          })
        )
      ).toEqual({ runAs: 'user', runAsMode: mode });
    }
  );

  it.each([
    ['owner', ' Owner '],
    ['initiator', 'INITIATOR'],
  ] as const)(
    'reports runAs user with runAsMode %s from settings.run_as when effectiveIdentity is absent',
    (mode, rawValue) => {
      expect(
        extractRunAs(
          createMockWorkflowExecution({
            workflowDefinition: definitionWithRunAs(rawValue),
          })
        )
      ).toEqual({ runAs: 'user', runAsMode: mode });
    }
  );

  it('is included in the execution metadata', () => {
    expect(
      extractExecutionMetadata(
        createMockWorkflowExecution({ workflowDefinition: definitionWithRunAs('sa-1') }),
        []
      )
    ).toMatchObject({
      runAs: 'service_account',
      runAsMode: 'service_account',
      runAsInherited: false,
    });
  });
});

describe('extractCompositionContext', () => {
  it('returns empty object when not triggered by workflow-step', () => {
    expect(extractCompositionContext(compositionFixture('manual', {}))).toEqual({});
  });

  it('returns compositionDepth, parentWorkflowId, and parentWorkflowInvocation when set', () => {
    expect(
      extractCompositionContext(
        compositionFixture('workflow-step', {
          parentDepth: 0,
          parentWorkflowId: 'parent-wf-id',
          parentWorkflowInvocation: 'sync',
        })
      )
    ).toEqual({
      compositionDepth: 1,
      parentWorkflowId: 'parent-wf-id',
      parentWorkflowInvocation: 'sync',
    });
  });

  it('includes parentWorkflowInvocation async', () => {
    expect(
      extractCompositionContext(
        compositionFixture('workflow-step', {
          parentDepth: 0,
          parentWorkflowInvocation: 'async',
        })
      )
    ).toEqual({ compositionDepth: 1, parentWorkflowInvocation: 'async' });
  });

  it('uses compositionDepth 1 when parentDepth is not a number', () => {
    expect(
      extractCompositionContext(
        compositionFixture('workflow-step', {
          parentDepth: 'invalid',
          parentWorkflowId: 'parent-wf-id',
        })
      )
    ).toEqual({ compositionDepth: 1, parentWorkflowId: 'parent-wf-id' });
  });

  it('omits parentWorkflowId when empty string', () => {
    expect(
      extractCompositionContext(
        compositionFixture('workflow-step', {
          parentDepth: 0,
          parentWorkflowId: '',
        })
      )
    ).toEqual({ compositionDepth: 1 });
  });

  it('omits parentWorkflowId when not a string', () => {
    expect(
      extractCompositionContext(
        compositionFixture('workflow-step', {
          parentDepth: 0,
          parentWorkflowId: 123,
        })
      )
    ).toEqual({ compositionDepth: 1 });
  });

  it('returns empty object for a top-level execution even when the context carries lineage keys', () => {
    expect(
      extractCompositionContext(
        compositionFixture('manual', {
          executionChain: [
            { executionId: 'parent-exec-id', invocation: 'sync', workflowId: 'parent-wf-id' },
          ],
          parentWorkflowExecutionId: 'parent-exec-id',
          parentWorkflowId: 'parent-wf-id',
        })
      )
    ).toEqual({});
  });

  describe('executionChain', () => {
    const ROOT_HOP = { executionId: 'root-exec-id', invocation: 'sync', workflowId: 'root-wf-id' };
    const PARENT_HOP = {
      executionId: 'parent-exec-id',
      invocation: 'async',
      workflowId: 'parent-wf-id',
    };
    const grandchildContext = {
      executionChain: [ROOT_HOP, PARENT_HOP],
      parentDepth: 1,
      parentWorkflowExecutionId: 'parent-exec-id',
      parentWorkflowId: 'parent-wf-id',
      parentWorkflowInvocation: 'async',
    };

    it('returns the stored chain, root first and direct parent last, next to the composition fields', () => {
      expect(
        extractCompositionContext(compositionFixture('workflow-step', grandchildContext))
      ).toEqual({
        compositionDepth: 2,
        executionChain: [ROOT_HOP, PARENT_HOP],
        parentWorkflowId: 'parent-wf-id',
        parentWorkflowInvocation: 'async',
      });
    });

    it('ends with the stored parent keys as its last hop, and its length is the depth', () => {
      const { compositionDepth, executionChain = [] } = extractCompositionContext(
        compositionFixture('workflow-step', grandchildContext)
      );
      const { parentWorkflowExecutionId, parentWorkflowId, parentWorkflowInvocation } =
        grandchildContext;

      expect({
        depth: executionChain.length,
        last: executionChain[executionChain.length - 1],
      }).toEqual({
        depth: compositionDepth,
        last: {
          executionId: parentWorkflowExecutionId,
          invocation: parentWorkflowInvocation,
          workflowId: parentWorkflowId,
        },
      });
    });

    it("copies only each hop's own fields", () => {
      expect(
        extractCompositionContext(
          compositionFixture('workflow-step', {
            ...grandchildContext,
            executionChain: [{ ...ROOT_HOP, extra: 'not reported' }, PARENT_HOP],
          })
        ).executionChain
      ).toEqual([ROOT_HOP, PARENT_HOP]);
    });

    it.each([
      ['no chain (a pre-upgrade chain)', undefined],
      ['an empty chain', []],
      ['a malformed hop', [ROOT_HOP, { executionId: 'parent-exec-id' }]],
    ])('omits executionChain for a child with %s', (_label, executionChain) => {
      expect(
        extractCompositionContext(
          compositionFixture('workflow-step', { ...grandchildContext, executionChain })
        )
      ).not.toHaveProperty('executionChain');
    });

    it('never returns a chain for a top-level execution, even when its context carries one', () => {
      expect(extractCompositionContext(compositionFixture('manual', grandchildContext))).toEqual(
        {}
      );
    });
  });
});

describe('extractEventChainDepthFromExecution', () => {
  it('returns depth from context.event.eventChainDepth', () => {
    expect(
      extractEventChainDepthFromExecution(
        createMockWorkflowExecution({
          context: { event: { eventChainDepth: 2 } },
        })
      )
    ).toBe(2);
  });

  it('returns undefined when eventChainDepth is missing or invalid', () => {
    expect(extractEventChainDepthFromExecution(createMockWorkflowExecution())).toBeUndefined();
    expect(
      extractEventChainDepthFromExecution(
        createMockWorkflowExecution({ context: { event: { eventChainDepth: -1 } } })
      )
    ).toBeUndefined();
  });

  it('prefers root eventChainDepth over context.event', () => {
    expect(
      extractEventChainDepthFromExecution(
        createMockWorkflowExecution({
          eventChainDepth: 5,
          context: { event: { eventChainDepth: 2 } },
        })
      )
    ).toBe(5);
  });

  it('includes eventChainDepth in extractExecutionMetadata when set', () => {
    const meta = extractExecutionMetadata(
      createMockWorkflowExecution({
        context: { event: { eventChainDepth: 1, timestamp: '2025-01-01T00:00:00Z', spaceId: 'd' } },
      }),
      []
    );
    expect(meta.eventChainDepth).toBe(1);
  });
});

describe('extractEventChainVisitedWorkflowIdsFromExecution', () => {
  it('returns ids from context.event.eventChainVisitedWorkflowIds', () => {
    expect(
      extractEventChainVisitedWorkflowIdsFromExecution(
        createMockWorkflowExecution({
          context: { event: { eventChainVisitedWorkflowIds: ['wf-a', 'wf-b'] } },
        }),
        10
      )
    ).toEqual(['wf-a', 'wf-b']);
  });

  it('prefers root eventChainVisitedWorkflowIds over context.event', () => {
    expect(
      extractEventChainVisitedWorkflowIdsFromExecution(
        createMockWorkflowExecution({
          eventChainVisitedWorkflowIds: ['root-a'],
          context: { event: { eventChainVisitedWorkflowIds: ['ctx-b'] } },
        }),
        10
      )
    ).toEqual(['root-a']);
  });

  it('returns empty array when missing', () => {
    expect(
      extractEventChainVisitedWorkflowIdsFromExecution(createMockWorkflowExecution(), 10)
    ).toEqual([]);
  });

  it('truncates visited ids to maxCount (matches maxEventChainDepth cap)', () => {
    expect(
      extractEventChainVisitedWorkflowIdsFromExecution(
        createMockWorkflowExecution({
          eventChainVisitedWorkflowIds: ['wf-a', 'wf-b', 'wf-c', 'wf-d'],
        }),
        2
      )
    ).toEqual(['wf-a', 'wf-b']);
  });
});

describe('mergeEmitterWorkflowIntoEventChainVisited', () => {
  it('appends emitter workflow id when not already trailing', () => {
    expect(mergeEmitterWorkflowIntoEventChainVisited(['wf-a'], 'wf-b', 10)).toEqual([
      'wf-a',
      'wf-b',
    ]);
  });

  it('does not duplicate when emitter is already trailing', () => {
    expect(mergeEmitterWorkflowIntoEventChainVisited(['wf-a', 'wf-b'], 'wf-b', 10)).toEqual([
      'wf-a',
      'wf-b',
    ]);
  });

  it('returns base list when emitter is omitted', () => {
    expect(mergeEmitterWorkflowIntoEventChainVisited(['wf-a'], undefined, 10)).toEqual(['wf-a']);
  });

  it('respects maxCount', () => {
    expect(mergeEmitterWorkflowIntoEventChainVisited(['wf-a', 'wf-b'], 'wf-c', 2)).toEqual([
      'wf-a',
      'wf-b',
    ]);
  });
});
