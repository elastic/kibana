/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { WorkflowExecutionEngineModel } from '@kbn/workflows';
import { ExecutionStatus, WORKFLOW_RUN_NAME_MAX_LENGTH } from '@kbn/workflows';
import { buildWorkflowExecutionDocument } from './build_workflow_execution_document';
import {
  MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
  MISSING_EXECUTION_IDENTITY_MESSAGE,
  UNKNOWN_EXECUTION_IDENTITY,
} from './execution_identity';
import { getWorkflowExecutionName } from './get_workflow_execution_name';
import type { WorkflowExecutionForInputRendering } from '../workflow_context_manager/build_workflow_context';

const baseWorkflow = {
  id: 'workflow-1',
  name: 'Test Workflow',
  enabled: true,
  definition: {
    name: 'Test Workflow',
    version: '1',
    enabled: true,
    triggers: [],
    steps: [],
  },
  yaml: 'name: Test Workflow',
  isTestRun: false,
} satisfies WorkflowExecutionEngineModel;

const logger = loggingSystemMock.createLogger();

const baseParams = {
  workflow: baseWorkflow,
  spaceId: 'default',
  context: { spaceId: 'default' },
  defaultTriggeredBy: 'manual',
  starter: {
    type: 'user' as const,
    identity: {
      executedBy: 'user-1',
      user: { name: 'User One', username: 'user-1-name', profileUid: 'user-1' },
    },
  },
  now: new Date('2024-06-01T12:00:00.000Z'),
  maxEventChainDepth: 10,
  getConcurrencyGroupKey: () => null,
  getRunName: (execution: WorkflowExecutionForInputRendering) =>
    getWorkflowExecutionName(execution, logger),
};

describe('buildWorkflowExecutionDocument', () => {
  describe('run-name', () => {
    const createExecution = (
      template: string | undefined,
      context: Record<string, unknown> = { inputs: { target: 'production' } }
    ) =>
      buildWorkflowExecutionDocument({
        ...baseParams,
        context,
        workflow: {
          ...baseWorkflow,
          definition: {
            ...baseWorkflow.definition,
            'run-name': template,
            consts: { prefix: 'Release' },
            triggers: [
              {
                type: 'manual',
                inputs: { properties: { target: { type: 'string', default: 'staging' } } },
              },
            ],
          },
        },
      });

    it('names the pending execution using its initial context', () => {
      const execution = createExecution(
        '  {{ consts.prefix }} {{ workflow.name }} to {{ inputs.target }} / {{ event.inputs.target }} by {{ execution.executedBy }}  '
      );

      expect(execution.status).toBe(ExecutionStatus.PENDING);
      expect(execution.runName).toBe('Release Test Workflow to production / production by user-1');
    });

    it('uses static input defaults before inputs are validated', () => {
      expect(createExecution('Deploy {{ inputs.target }}', {}).runName).toBe('Deploy staging');
    });

    it('uses the creation time before the execution starts', () => {
      expect(createExecution('{{ execution.startedAt | date: "%Y-%m-%d" }}').runName).toBe(
        '2024-06-01'
      );
    });

    it('renders event data for event-driven executions', () => {
      expect(
        createExecution('{{ event.title }}', { event: { type: 'alert', title: 'High CPU' } })
          .runName
      ).toBe('High CPU');
    });

    it.each([undefined, '', '  ', '{{ inputs.missing }}', '${{ inputs }}'])(
      'keeps the default label for %j',
      (template) => {
        const execution = createExecution(template);
        expect(execution.status).toBe(ExecutionStatus.PENDING);
        expect(execution.runName).toBeUndefined();
      }
    );

    it('keeps the default label when the template fails', () => {
      const execution = createExecution('{{ inputs.target | invalid_filter }}');

      expect(execution.status).toBe(ExecutionStatus.PENDING);
      expect(execution.runName).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(/run-name for workflow workflow-1;.*invalid_filter/)
      );
    });

    it('bounds names produced by runtime data', () => {
      expect(
        createExecution('{{ inputs.target }}', {
          inputs: { target: 'x'.repeat(WORKFLOW_RUN_NAME_MAX_LENGTH + 1) },
        }).runName
      ).toBe('x'.repeat(WORKFLOW_RUN_NAME_MAX_LENGTH));
    });

    it('does not split a surrogate pair when truncating the name', () => {
      const prefix = 'x'.repeat(WORKFLOW_RUN_NAME_MAX_LENGTH - 1);
      expect(
        createExecution('{{ inputs.target }}', { inputs: { target: `${prefix}🚀` } }).runName
      ).toBe(prefix);
    });

    it('uses the initial context overrides for a single-step test', () => {
      expect(
        createExecution('{{ consts.prefix }} {{ inputs.target }}', {
          inputs: { target: 'production' },
          contextOverride: { inputs: { target: 'preview' }, consts: { prefix: 'Test' } },
        }).runName
      ).toBe('Test preview');
    });
  });

  it.each([undefined, 'child-account'])(
    'persists the inherited identity it is given, without modifying a definition with run_as %s',
    (childAccount) => {
      const inheritedIdentity = {
        type: 'service_account' as const,
        id: 'parent-account',
        inheritedFrom: {
          workloadId: 'parent',
        },
      };
      const workflow = {
        ...baseWorkflow,
        definition: {
          name: 'Child',
          version: '1' as const,
          enabled: true,
          triggers: [],
          steps: [],
          settings: childAccount ? { run_as: childAccount } : undefined,
        },
      };
      const execution = buildWorkflowExecutionDocument({
        ...baseParams,
        workflow,
        effectiveIdentity: inheritedIdentity,
        context: { parentWorkflowId: 'parent', parentWorkflowExecutionId: 'parent-run' },
      });
      expect(execution.effectiveIdentity).toEqual(inheritedIdentity);
      expect(execution.context).toMatchObject({
        parentWorkflowId: 'parent',
        parentWorkflowExecutionId: 'parent-run',
      });
      expect(execution.executedBy).toBe('user-1');
      expect(execution.workflowDefinition?.settings?.run_as).toBe(childAccount);
      expect(execution.yaml).toBe(baseWorkflow.yaml);
    }
  );

  it('uses the explicit execution space instead of the context or global workflow storage space', () => {
    const context = { spaceId: 'foreign-space', inputs: { message: 'test input' } };
    const getConcurrencyGroupKey = jest.fn(() => null);
    const workflowExecution = buildWorkflowExecutionDocument({
      ...baseParams,
      workflow: { ...baseWorkflow, spaceId: '*' },
      spaceId: 'request-space',
      context,
      getConcurrencyGroupKey,
    });

    expect(workflowExecution).toMatchObject({
      spaceId: 'request-space',
      context: { spaceId: 'request-space', inputs: { message: 'test input' } },
    });
    expect(getConcurrencyGroupKey).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'request-space',
        context: expect.objectContaining({ spaceId: 'request-space' }),
      })
    );
    expect(context.spaceId).toBe('foreign-space');
  });

  it('uses the explicit space when the context does not contain a space', () => {
    const workflowExecution = buildWorkflowExecutionDocument({
      ...baseParams,
      spaceId: 'request-space',
      context: { inputs: { message: 'test input' } },
    });

    expect(workflowExecution).toMatchObject({
      spaceId: 'request-space',
      context: { spaceId: 'request-space', inputs: { message: 'test input' } },
    });
  });

  it('preserves saved-child classification during a test run', () => {
    expect(
      buildWorkflowExecutionDocument({
        ...baseParams,
        workflow: { ...baseWorkflow, isTestRun: true, isEphemeral: false },
      })
    ).toMatchObject({ isTestRun: true, isEphemeral: false });
  });

  it('sets version when workflow has version', () => {
    const workflowExecution = buildWorkflowExecutionDocument({
      ...baseParams,
      workflow: { ...baseWorkflow, version: 3 },
    });

    expect(workflowExecution.version).toBe(3);
  });

  it('omits version when workflow has no version', () => {
    const workflowExecution = buildWorkflowExecutionDocument(baseParams);

    expect(workflowExecution.version).toBeUndefined();
  });

  it('omits version when workflow has an invalid numeric version', () => {
    const workflowExecution = buildWorkflowExecutionDocument({
      ...baseParams,
      workflow: { ...baseWorkflow, version: Number.NaN },
    });

    expect(workflowExecution.version).toBeUndefined();
  });

  it('builds core execution fields', () => {
    const workflowExecution = buildWorkflowExecutionDocument(baseParams);

    expect(workflowExecution).toMatchObject({
      spaceId: 'default',
      workflowId: 'workflow-1',
      status: ExecutionStatus.PENDING,
      executedBy: 'user-1',
      executedByUser: { name: 'User One', username: 'user-1-name', profileUid: 'user-1' },
      triggeredBy: 'manual',
      createdAt: '2024-06-01T12:00:00.000Z',
    });
    expect(workflowExecution.id).toBeDefined();
  });

  describe('identity', () => {
    it('stores the profile that passed the start-time access check', () => {
      const execution = buildWorkflowExecutionDocument({
        ...baseParams,
        starter: {
          type: 'user',
          identity: {
            executedBy: 'api-key-user',
            user: { name: 'api-key-user', username: 'api-key-user' },
          },
        },
        admittedProfileUid: 'u_alice',
      });

      expect(execution.admittedProfileUid).toBe('u_alice');
      expect(execution.executedByUser).not.toHaveProperty('profileUid');
    });

    it('omits the admitted profile when the check resolved none', () => {
      expect(buildWorkflowExecutionDocument(baseParams)).not.toHaveProperty('admittedProfileUid');
    });

    it('stores the identity resolveRunRequest gave it', () => {
      const execution = buildWorkflowExecutionDocument({
        ...baseParams,
        effectiveIdentity: { type: 'service_account', id: 'kibana/runner' },
      });

      expect(execution.effectiveIdentity).toEqual({ type: 'service_account', id: 'kibana/runner' });
    });

    it('records no identity when it is given none, whatever settings.run_as says', () => {
      const execution = buildWorkflowExecutionDocument({
        ...baseParams,
        workflow: {
          ...baseWorkflow,
          definition: { ...baseWorkflow.definition, settings: { run_as: 'kibana/runner' } },
        },
      });

      expect(execution).not.toHaveProperty('effectiveIdentity');
    });
  });

  describe('a run started by the schedule', () => {
    const execution = buildWorkflowExecutionDocument({
      ...baseParams,
      defaultTriggeredBy: 'scheduled',
      starter: { type: 'schedule' },
    });

    it('is pending, not failed for a missing identity', () => {
      expect(execution.status).toBe(ExecutionStatus.PENDING);
      expect(execution.error).toBeUndefined();
    });

    it('records no user as its starter', () => {
      expect(execution).not.toHaveProperty('executedBy');
      expect(execution).not.toHaveProperty('executedByUser');
      expect(execution.triggeredBy).toBe('scheduled');
    });
  });

  it('fails the execution immediately when no identity is attached', () => {
    const workflowExecution = buildWorkflowExecutionDocument({
      ...baseParams,
      starter: undefined,
    });

    expect(workflowExecution).toMatchObject({
      status: ExecutionStatus.FAILED,
      executedBy: UNKNOWN_EXECUTION_IDENTITY,
      finishedAt: '2024-06-01T12:00:00.000Z',
      error: {
        type: MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
        message: MISSING_EXECUTION_IDENTITY_MESSAGE,
      },
    });
    expect(workflowExecution.executedByUser).toBeUndefined();
  });

  it('does not treat a real principal named unknown as a missing identity', () => {
    const workflowExecution = buildWorkflowExecutionDocument({
      ...baseParams,
      starter: {
        type: 'user',
        identity: { executedBy: 'unknown', user: { name: 'unknown', username: 'unknown' } },
      },
    });

    expect(workflowExecution).toMatchObject({
      status: ExecutionStatus.PENDING,
      executedBy: 'unknown',
    });
    expect(workflowExecution.error).toBeUndefined();
    expect(workflowExecution.finishedAt).toBeUndefined();
  });

  describe('event chain', () => {
    const parentEventChain = {
      eventChainDepth: 1,
      eventChainVisitedWorkflowIds: ['emitter', 'parent'],
    };

    it('inherits the parent event chain when the context has no event', () => {
      const workflowExecution = buildWorkflowExecutionDocument({
        ...baseParams,
        context: { parentWorkflowId: 'parent', parentEventChain },
      });

      expect(workflowExecution).toMatchObject({
        eventChainDepth: 1,
        eventChainVisitedWorkflowIds: ['emitter', 'parent'],
      });
      expect(workflowExecution.context).not.toHaveProperty('event');
    });

    it('inherits the parent event chain when the event carries no chain fields', () => {
      const workflowExecution = buildWorkflowExecutionDocument({
        ...baseParams,
        context: { event: { caseId: 'case-1' }, parentEventChain },
      });

      expect(workflowExecution).toMatchObject({
        eventChainDepth: 1,
        eventChainVisitedWorkflowIds: ['emitter', 'parent'],
      });
    });

    it('prefers the event chain over the inherited chain', () => {
      const workflowExecution = buildWorkflowExecutionDocument({
        ...baseParams,
        context: {
          event: { eventChainDepth: 3, eventChainVisitedWorkflowIds: ['from-event'] },
          parentEventChain,
        },
      });

      expect(workflowExecution).toMatchObject({
        eventChainDepth: 3,
        eventChainVisitedWorkflowIds: ['from-event'],
      });
    });
  });

  describe('execution chain', () => {
    const hop = { executionId: 'parent-exec', invocation: 'sync', workflowId: 'parent' } as const;

    it('should copy the context execution chain to the indexed root field when the run is a child', () => {
      const workflowExecution = buildWorkflowExecutionDocument({
        ...baseParams,
        context: { executionChain: [{ ...hop, extra: 'dropped' }] },
      });

      expect(workflowExecution.executionChain).toEqual([hop]);
    });

    it('should omit the root execution chain when the context has none', () => {
      const workflowExecution = buildWorkflowExecutionDocument(baseParams);

      expect(workflowExecution).not.toHaveProperty('executionChain');
    });
  });

  it('copies managed workflow billable metadata', () => {
    const workflowExecution = buildWorkflowExecutionDocument({
      ...baseParams,
      workflow: {
        ...baseWorkflow,
        managed: true,
        billable: true,
      },
    });

    expect(workflowExecution).toMatchObject({
      managed: true,
      billable: true,
    });
    expect(workflowExecution.workflowUid).toBeUndefined();
  });

  it('copies the template origin of a workflow created from a template', () => {
    const workflowExecution = buildWorkflowExecutionDocument({
      ...baseParams,
      workflow: {
        ...baseWorkflow,
        templateSlug: 'triage-alerts',
        templateVersion: '1.2.0',
        templateOrigin: 'remix',
      },
    });

    expect(workflowExecution).toMatchObject({
      templateSlug: 'triage-alerts',
      templateVersion: '1.2.0',
      templateOrigin: 'remix',
    });
  });

  it('omits the template origin for a workflow not created from a template', () => {
    const workflowExecution = buildWorkflowExecutionDocument(baseParams);

    expect(workflowExecution).not.toHaveProperty('templateSlug');
    expect(workflowExecution).not.toHaveProperty('templateVersion');
    expect(workflowExecution).not.toHaveProperty('templateOrigin');
  });

  it('copies workflowUid from the workflow document and omits it for an ephemeral run', () => {
    const withDocument = buildWorkflowExecutionDocument({
      ...baseParams,
      workflow: { ...baseWorkflow, workflowUid: 'uid-current' },
    });
    expect(withDocument.workflowUid).toBe('uid-current');

    const ephemeral = buildWorkflowExecutionDocument({
      ...baseParams,
      workflow: { ...baseWorkflow, isEphemeral: true, isTestRun: true },
    });
    expect(ephemeral.workflowUid).toBeUndefined();
    expect(ephemeral.isEphemeral).toBe(true);
  });
});
