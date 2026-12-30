/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import type { WaitForInputStep } from '@kbn/workflows';
import type { WaitForInputGraphNode } from '@kbn/workflows/graph';
import { WaitForInputStepSchema } from '@kbn/workflows/spec/schema';
import { WaitForInputStepImpl } from './wait_for_input_step';
import type { ConnectorExecutor } from '../../connector_executor';
import { WorkflowTemplatingEngine } from '../../templating_engine';
import type { StepExecutionRuntime } from '../../workflow_context_manager/step_execution_runtime';
import type { ContextDependencies } from '../../workflow_context_manager/types';
import type { WorkflowExecutionRuntimeManager } from '../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../workflow_event_logger';

jest.mock('./hitl_external_resume_helpers', () => ({
  ...jest.requireActual('./hitl_external_resume_helpers'),
  invalidateHitlExternalResumeTokenIfPresent: jest.fn(),
  mintHitlExternalResumeToken: jest.fn().mockReturnValue({
    token: 'resume-token',
    tokenHash: 'resume-token-hash',
    expiresAt: '2999-01-01T00:00:00.000Z',
  }),
}));

jest.mock('../hitl_notifications/has_external_hitl_channels', () => ({
  hasExternalHitlChannels: jest.fn().mockReturnValue(false),
}));

jest.mock('../hitl_notifications/send_wait_for_input_notifications', () => ({
  sendWaitForInputNotifications: jest.fn(),
}));

const mockMintHitlExternalResumeToken = jest.requireMock('./hitl_external_resume_helpers')
  .mintHitlExternalResumeToken as jest.Mock;
const mockInvalidateHitlExternalResumeTokenIfPresent = jest.requireMock(
  './hitl_external_resume_helpers'
).invalidateHitlExternalResumeTokenIfPresent as jest.Mock;

const { hasExternalHitlChannels } = jest.requireMock(
  '../hitl_notifications/has_external_hitl_channels'
);
const { sendWaitForInputNotifications } = jest.requireMock(
  '../hitl_notifications/send_wait_for_input_notifications'
);
const mockHasExternalHitlChannels = hasExternalHitlChannels as jest.Mock;
const mockSendWaitForInputNotifications = sendWaitForInputNotifications as jest.Mock;

describe('WaitForInputStepImpl', () => {
  let underTest: WaitForInputStepImpl;

  let node: WaitForInputGraphNode;
  let mockStepExecutionRuntime: jest.Mocked<StepExecutionRuntime>;
  let mockWorkflowRuntime: jest.Mocked<WorkflowExecutionRuntimeManager>;
  let workflowLogger: IWorkflowEventLogger;
  let mockConnectorExecutor: jest.Mocked<ConnectorExecutor>;
  let mockDependencies: ContextDependencies;

  beforeEach(() => {
    mockHasExternalHitlChannels.mockReturnValue(false);
    mockSendWaitForInputNotifications.mockReset();
    mockSendWaitForInputNotifications.mockResolvedValue(undefined);
    mockMintHitlExternalResumeToken.mockClear();
    mockInvalidateHitlExternalResumeTokenIfPresent.mockClear();

    node = {
      id: 'wait-for-input-step',
      type: 'waitForInput',
      stepId: 'wait-for-input-step',
      stepType: 'waitForInput',
      configuration: {
        name: 'wait-for-input-step',
        type: 'waitForInput',
        with: { message: 'Please approve' },
      } as WaitForInputStep,
    };

    mockStepExecutionRuntime = {
      tryEnterWaitUntil: jest.fn().mockReturnValue(true),
      finishStep: jest.fn(),
      setInput: jest.fn(),
      getCurrentStepState: jest.fn().mockReturnValue({ dynamicTimeout: '72h' }),
      setCurrentStepState: jest.fn(),
      updateWorkflowExecution: jest.fn(),
      stepExecutionId: 'test-step-exec-id',
      abortController: new AbortController(),
      contextManager: {
        renderValueAccordingToContext: jest.fn(<T>(v: T): T => v),
        getEsClientAsUser: jest.fn().mockReturnValue({ security: { createApiKey: jest.fn() } }),
      },
    } as unknown as jest.Mocked<StepExecutionRuntime>;

    mockWorkflowRuntime = {
      navigateToNextNode: jest.fn(),
      getWorkflowExecution: jest.fn().mockReturnValue({
        id: 'exec-abc',
        workflowId: 'wf-1',
        spaceId: 'default',
        context: {},
      }),
    } as unknown as jest.Mocked<WorkflowExecutionRuntimeManager>;

    workflowLogger = {
      logDebug: jest.fn(),
      logWarn: jest.fn(),
    } as unknown as IWorkflowEventLogger;

    mockConnectorExecutor = {
      execute: jest.fn(),
    } as unknown as jest.Mocked<ConnectorExecutor>;

    mockDependencies = {
      spaceId: 'default',
      coreStart: {
        security: {
          authc: {
            apiKeys: {
              invalidateAsInternalUser: jest.fn().mockResolvedValue({}),
            },
          },
        },
      },
      cloudSetup: undefined,
    } as unknown as ContextDependencies;

    underTest = new WaitForInputStepImpl(
      node,
      mockStepExecutionRuntime,
      mockWorkflowRuntime,
      workflowLogger,
      mockConnectorExecutor,
      mockDependencies
    );
  });

  describe('first run — entering wait state', () => {
    beforeEach(() => {
      mockStepExecutionRuntime.tryEnterWaitUntil.mockReturnValue(true);
    });

    it('should call tryEnterWaitUntil with no date and WAITING_FOR_INPUT status', async () => {
      await underTest.run();

      expect(mockStepExecutionRuntime.tryEnterWaitUntil).toHaveBeenCalledWith(
        undefined,
        ExecutionStatus.WAITING_FOR_INPUT
      );
    });

    it('should call setInput with the step with config on first run', async () => {
      await underTest.run();
      expect(
        mockStepExecutionRuntime.contextManager.renderValueAccordingToContext
      ).toHaveBeenCalledWith('Please approve');
      expect(mockStepExecutionRuntime.setInput).toHaveBeenCalledWith({
        message: 'Please approve',
      });
    });

    it('should render the message and schema property default values via the templating engine', async () => {
      // Typed schema defaults must use ${{ }} so the engine preserves the
      // underlying type (plain {{ }} always stringifies — e.g. "true").
      // String defaults can keep plain {{ }} syntax.
      const schema = {
        type: 'object',
        properties: {
          approved: {
            type: 'boolean',
            title: 'Approve isolation?',
            default: '${{ inputs.approved }}',
          },
          reason: {
            type: 'string',
            default: '{{ inputs.reason }}',
          },
        },
        required: ['approved'],
      };
      const renderContext = {
        inputs: { message: 'hello world', approved: true, reason: 'looks good' },
      };
      const templatingEngine = new WorkflowTemplatingEngine();
      (
        mockStepExecutionRuntime.contextManager.renderValueAccordingToContext as jest.Mock
      ).mockImplementation((v: unknown) => templatingEngine.render(v, renderContext));

      node.configuration.with = {
        message: '{{ inputs.message }}',
        schema,
      } as WaitForInputStep['with'];

      underTest = new WaitForInputStepImpl(
        node,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        workflowLogger,
        mockConnectorExecutor,
        mockDependencies
      );
      await underTest.run();

      expect(
        mockStepExecutionRuntime.contextManager.renderValueAccordingToContext
      ).toHaveBeenCalledWith(schema);
      const persisted = (mockStepExecutionRuntime.setInput as jest.Mock).mock.calls[0][0];
      expect(persisted.message).toBe('hello world');
      expect(persisted.schema.properties.approved.default).toBe(true);
      expect(typeof persisted.schema.properties.approved.default).toBe('boolean');
      expect(persisted.schema.properties.reason.default).toBe('looks good');
    });

    it('persists the ui hints next to the schema, rendered via the templating engine', async () => {
      const ui = {
        'ui:order': ['severity', 'notes'],
        notes: { 'ui:widget': 'textarea', 'ui:help': 'Add context for {{ inputs.host }}' },
      };
      const renderContext = { inputs: { host: 'web-01' } };
      const templatingEngine = new WorkflowTemplatingEngine();
      (
        mockStepExecutionRuntime.contextManager.renderValueAccordingToContext as jest.Mock
      ).mockImplementation((v: unknown) => templatingEngine.render(v, renderContext));

      node.configuration.with = {
        schema: { properties: { severity: { type: 'string' }, notes: { type: 'string' } } },
        ui,
      } as WaitForInputStep['with'];

      underTest = new WaitForInputStepImpl(
        node,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        workflowLogger,
        mockConnectorExecutor,
        mockDependencies
      );
      await underTest.run();

      const persisted = (mockStepExecutionRuntime.setInput as jest.Mock).mock.calls[0][0];
      expect(persisted.ui['ui:order']).toEqual(['severity', 'notes']);
      expect(persisted.ui.notes['ui:widget']).toBe('textarea');
      expect(persisted.ui.notes['ui:help']).toBe('Add context for web-01');
    });

    it('leaves out only the ui hints the form cannot show, and says so', async () => {
      const tooLong = 'x'.repeat(1001);
      (
        mockStepExecutionRuntime.contextManager.renderValueAccordingToContext as jest.Mock
      ).mockImplementation((v: unknown) => v);
      node.configuration.with = {
        schema: { properties: { severity: { type: 'string' }, notes: { type: 'string' } } },
        ui: {
          'ui:order': ['severity', 'notes'],
          severity: { 'ui:widget': 'radio' },
          notes: { 'ui:help': tooLong },
        },
      } as WaitForInputStep['with'];

      underTest = new WaitForInputStepImpl(
        node,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        workflowLogger,
        mockConnectorExecutor,
        mockDependencies
      );
      await underTest.run();

      const persisted = (mockStepExecutionRuntime.setInput as jest.Mock).mock.calls[0][0];
      expect(persisted.ui).toEqual({
        'ui:order': ['severity', 'notes'],
        severity: { 'ui:widget': 'radio' },
      });
      expect(workflowLogger.logWarn).toHaveBeenCalledWith(
        expect.stringContaining('notes'),
        expect.anything()
      );
    });

    it('leaves ui out of the input when the step has none', async () => {
      node.configuration.with = {
        schema: { properties: { severity: { type: 'string' } } },
      } as WaitForInputStep['with'];

      underTest = new WaitForInputStepImpl(
        node,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        workflowLogger,
        mockConnectorExecutor,
        mockDependencies
      );
      await underTest.run();

      const persisted = (mockStepExecutionRuntime.setInput as jest.Mock).mock.calls[0][0];
      expect(persisted).not.toHaveProperty('ui');
    });

    it('persists the rendered timeout on wait-entry', async () => {
      node.configuration = {
        ...node.configuration,
        timeout: "{{ inputs.expiresIn | default: '72h' }}",
      } as WaitForInputStep;
      (
        mockStepExecutionRuntime.contextManager.renderValueAccordingToContext as jest.Mock
      ).mockImplementation((value: unknown) =>
        value === node.configuration.timeout ? '1h' : value
      );

      await underTest.run();

      expect(mockStepExecutionRuntime.setCurrentStepState).toHaveBeenCalledWith(
        expect.objectContaining({ dynamicTimeout: '1h' })
      );
    });

    it('fails wait-entry before notifications when the rendered timeout is invalid', async () => {
      mockHasExternalHitlChannels.mockReturnValue(true);
      node.configuration = {
        ...node.configuration,
        timeout: '{{ inputs.expiresIn }}',
        with: {
          ...node.configuration.with,
          channels: { slack: { 'connector-id': 'slack-1' } },
        },
      } as WaitForInputStep;
      (
        mockStepExecutionRuntime.contextManager.renderValueAccordingToContext as jest.Mock
      ).mockImplementation((value: unknown) =>
        value === node.configuration.timeout ? 'soon' : value
      );

      await expect(underTest.run()).rejects.toThrow('Invalid duration format: soon');
      expect(mockSendWaitForInputNotifications).not.toHaveBeenCalled();
      expect(mockMintHitlExternalResumeToken).not.toHaveBeenCalled();
    });

    it('should not call setInput when the with block is absent', async () => {
      node.configuration = {
        name: 'wait-for-input-step',
        type: 'waitForInput',
      } as WaitForInputStep;
      underTest = new WaitForInputStepImpl(
        node,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        workflowLogger,
        mockConnectorExecutor,
        mockDependencies
      );
      await underTest.run();
      expect(mockStepExecutionRuntime.setInput).not.toHaveBeenCalled();
    });

    it('should not finish the step on first run', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.finishStep).not.toHaveBeenCalled();
    });

    it('should not navigate on first run', async () => {
      await underTest.run();
      expect(mockWorkflowRuntime.navigateToNextNode).not.toHaveBeenCalled();
    });

    it('should not update workflow execution context on first run', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.updateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should persist the external resume token metadata before sending notifications', async () => {
      mockHasExternalHitlChannels.mockReturnValue(true);
      node.configuration = {
        ...node.configuration,
        with: {
          message: 'Please approve',
          channels: {
            slack: { 'connector-id': 'slack-1' },
          },
        },
      } as WaitForInputStep;

      await underTest.run();

      expect(mockMintHitlExternalResumeToken).toHaveBeenCalledWith(
        expect.objectContaining({ timeout: '72h' })
      );
      expect(mockStepExecutionRuntime.setInput).toHaveBeenNthCalledWith(1, {
        message: 'Please approve',
      });
      expect(mockStepExecutionRuntime.setInput).toHaveBeenNthCalledWith(2, {
        message: 'Please approve',
        _hitlTokenHash: 'resume-token-hash',
        _hitlTokenExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      expect(mockStepExecutionRuntime.setCurrentStepState).toHaveBeenCalledWith({
        dynamicTimeout: '72h',
        _hitlTokenHash: 'resume-token-hash',
        _hitlTokenExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      expect(mockSendWaitForInputNotifications).toHaveBeenCalled();
      expect(mockStepExecutionRuntime.setInput.mock.invocationCallOrder[0]).toBeLessThan(
        mockSendWaitForInputNotifications.mock.invocationCallOrder[0]
      );
      expect(
        mockStepExecutionRuntime.setCurrentStepState.mock.invocationCallOrder.at(-1)
      ).toBeLessThan(mockSendWaitForInputNotifications.mock.invocationCallOrder[0]);
    });

    it('should persist the external resume token metadata when notification delivery fails', async () => {
      mockHasExternalHitlChannels.mockReturnValue(true);
      mockSendWaitForInputNotifications.mockRejectedValue(new Error('Slack connector failed'));
      node.configuration = {
        ...node.configuration,
        with: {
          message: 'Please approve',
          channels: {
            slack: { 'connector-id': 'slack-1' },
          },
        },
      } as WaitForInputStep;

      await expect(underTest.run()).rejects.toThrow('Slack connector failed');

      expect(mockStepExecutionRuntime.setInput).toHaveBeenLastCalledWith({
        message: 'Please approve',
        _hitlTokenHash: 'resume-token-hash',
        _hitlTokenExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      expect(mockStepExecutionRuntime.setCurrentStepState).toHaveBeenCalledWith(
        expect.objectContaining({
          _hitlTokenHash: 'resume-token-hash',
          _hitlTokenExpiresAt: '2999-01-01T00:00:00.000Z',
        })
      );
    });
  });

  describe('resume run — exiting wait state with input', () => {
    const resumeInput = { approved: true, comments: 'Looks good' };

    beforeEach(() => {
      mockStepExecutionRuntime.tryEnterWaitUntil.mockReturnValue(false);
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: { resumeInput, resumedBy: 'jane.doe', otherKey: 'preserved' },
      } as any);
    });

    it('should call finishStep with the resumeInput from context', async () => {
      (mockStepExecutionRuntime as { stepExecution?: unknown }).stepExecution = {
        hitl: {
          respondedBy: 'jane.doe',
          channel: 'inbox',
          respondedAt: '2026-08-25T12:00:00.000Z',
        },
      };
      await underTest.run();
      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith({
        response: resumeInput,
        respondedBy: 'jane.doe',
        channel: 'inbox',
        respondedAt: '2026-08-25T12:00:00.000Z',
      });
    });

    it('prefers claim-time hitl.respondedBy over engine resume profile UID', async () => {
      (mockStepExecutionRuntime as { stepExecution?: unknown }).stepExecution = {
        hitl: {
          respondedBy: 'elastic',
          channel: 'kibana_execution_view',
          respondedAt: '2026-08-25T15:06:54.847Z',
        },
      };
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: {
          resumeInput,
          resumedBy: 'u_mGBROF_q5bmFCATbLXAcCwKa0k8JvONAwSruelyKA5E_0',
        },
      } as any);

      await underTest.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith({
        response: resumeInput,
        respondedBy: 'elastic',
        channel: 'kibana_execution_view',
        respondedAt: '2026-08-25T15:06:54.847Z',
      });
    });

    it('falls back to engine resumedBy when hitl.respondedBy is empty', async () => {
      (mockStepExecutionRuntime as { stepExecution?: unknown }).stepExecution = {
        hitl: {
          respondedBy: '',
          channel: 'inbox',
          respondedAt: '2026-08-25T15:06:54.847Z',
        },
      };
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: { resumeInput, resumedBy: 'jane.doe' },
      } as any);

      await underTest.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith({
        response: resumeInput,
        respondedBy: 'jane.doe',
        channel: 'inbox',
        respondedAt: '2026-08-25T15:06:54.847Z',
      });
    });

    it.each([
      [{ kind: 'idea', steps: 'x' }, { kind: 'idea' }],
      [
        { kind: 'bug', steps: 's', use_case: 'u' },
        { kind: 'bug', steps: 's', severity: 'low' },
      ],
    ])('applies the active branches of the step schema to %j', async (response, expected) => {
      const schema = {
        properties: { kind: { type: 'string', enum: ['bug', 'idea'] } },
        if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
        then: {
          properties: {
            steps: { type: 'string' },
            severity: { type: 'string', default: 'low' },
          },
        },
        else: { properties: { use_case: { type: 'string' } } },
      };
      (node.configuration as { with?: unknown }).with = { schema };
      mockStepExecutionRuntime.getCurrentStepInput = jest.fn().mockResolvedValue({ schema });
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: { resumeInput: response, resumedBy: 'jane.doe' },
      } as any);

      await underTest.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        expect.objectContaining({ response: expected })
      );
    });

    it('applies the active branches when a field pattern is one RE2 can not compile', async () => {
      const schema = {
        properties: {
          kind: { type: 'string', enum: ['bug', 'idea'] },
          code: { type: 'string', pattern: '^(?=.*[0-9])[a-z0-9]+$' },
        },
        if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
        then: { properties: { severity: { type: 'string', default: 'low' } } },
      };
      (node.configuration as { with?: unknown }).with = { schema };
      mockStepExecutionRuntime.getCurrentStepInput = jest.fn().mockResolvedValue({ schema });
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: { resumeInput: { kind: 'bug', code: 'abc1' }, resumedBy: 'jane.doe' },
      } as any);

      await underTest.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        expect.objectContaining({ response: { kind: 'bug', code: 'abc1', severity: 'low' } })
      );
    });

    it('picks the branch from the submitted response, as the form does', async () => {
      const schema = {
        properties: { tags: { type: 'array', items: { type: 'string' } } },
        if: { required: ['tags'] },
        then: { properties: { reason: { type: 'string' } } },
        else: { properties: { comment: { type: 'string' } } },
      };
      (node.configuration as { with?: unknown }).with = { schema };
      mockStepExecutionRuntime.getCurrentStepInput = jest.fn().mockResolvedValue({ schema });
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: { resumeInput: { comment: 'c' }, resumedBy: 'jane.doe' },
      } as any);

      await underTest.run();

      // `tags` is omitted, so the `else` branch applies; the run still fills it with `[]`.
      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        expect.objectContaining({ response: { comment: 'c', tags: [] } })
      );
    });

    it.each([
      [
        'fills the nested defaults of an omitted object',
        { config: { type: 'object', properties: { retries: { type: 'number', default: 3 } } } },
        { kind: 'bug' },
        { kind: 'bug', config: { retries: 3 } },
      ],
      [
        'keeps the nested values of a submitted object',
        { payload: { type: 'object' } },
        { kind: 'bug', payload: { message: 'hello' } },
        { kind: 'bug', payload: { message: 'hello' } },
      ],
    ])('%s', async (_name, branchFields, response, expected) => {
      const schema = {
        properties: { kind: { type: 'string' } },
        if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
        then: { properties: branchFields },
      };
      (node.configuration as { with?: unknown }).with = { schema };
      mockStepExecutionRuntime.getCurrentStepInput = jest.fn().mockResolvedValue({ schema });
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: { resumeInput: response, resumedBy: 'jane.doe' },
      } as any);

      await underTest.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        expect.objectContaining({ response: expected })
      );
    });

    it('keeps a response that is not valid as sent', async () => {
      const schema = {
        properties: { kind: { type: 'string', enum: ['bug', 'idea'] } },
        if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
        then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
      };
      (node.configuration as { with?: unknown }).with = { schema };
      mockStepExecutionRuntime.getCurrentStepInput = jest.fn().mockResolvedValue({ schema });
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: { resumeInput: { kind: 'bug' }, resumedBy: 'jane.doe' },
      } as any);

      await underTest.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        expect.objectContaining({ response: { kind: 'bug' } })
      );
    });

    it('should not call setInput on resume run', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.setInput).not.toHaveBeenCalled();
    });

    it('clears the consumed response and interactive intent while preserving other keys', async () => {
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        ...mockWorkflowRuntime.getWorkflowExecution(),
        id: 'exec-abc',
        context: { resumeInput, pendingInteractiveResume: true, otherKey: 'preserved' },
      });
      await underTest.run();
      expect(mockStepExecutionRuntime.updateWorkflowExecution).toHaveBeenCalledWith({
        context: {
          otherKey: 'preserved',
          resumeInput: null,
          pendingInteractiveResume: false,
          resumeInputTakenFor: null,
        },
      });
    });

    it('should call finishStep before navigating', async () => {
      const callOrder: string[] = [];
      mockStepExecutionRuntime.finishStep.mockImplementation(() => {
        callOrder.push('finishStep');
      });
      mockWorkflowRuntime.navigateToNextNode.mockImplementation(() => {
        callOrder.push('navigateToNextNode');
      });

      await underTest.run();

      expect(callOrder).toEqual(['finishStep', 'navigateToNextNode']);
    });

    it('should navigate to the next node', async () => {
      await underTest.run();
      expect(mockWorkflowRuntime.navigateToNextNode).toHaveBeenCalled();
    });

    it('should emit a hitl:resumed audit log event with responder identity', async () => {
      await underTest.run();
      expect(workflowLogger.logDebug).toHaveBeenCalledWith(
        'Workflow exec-abc resumed by jane.doe',
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'hitl:resumed',
            category: ['workflow'],
            outcome: 'success',
          }),
          labels: expect.objectContaining({
            responder: 'jane.doe',
            execution_id: 'exec-abc',
          }),
        })
      );
    });
  });

  describe('resume run — exiting wait state with no input', () => {
    beforeEach(() => {
      mockStepExecutionRuntime.tryEnterWaitUntil.mockReturnValue(false);
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: {},
      } as any);
    });

    it('should call finishStep with undefined when resumeInput is absent', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith({
        response: {},
        respondedBy: 'unknown',
      });
    });

    it('should not throw when resumeInput is absent', async () => {
      await expect(underTest.run()).resolves.not.toThrow();
    });

    it('should not call updateWorkflowExecution when resumeInput is absent', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.updateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should still navigate to the next node', async () => {
      await underTest.run();
      expect(mockWorkflowRuntime.navigateToNextNode).toHaveBeenCalled();
    });
  });

  describe('aborted runtime — race with workflow-level timeout', () => {
    // Regression: when the workflow-level timeout monitor fires in parallel
    // with a resume iteration, it aborts the step runtime and calls
    // `failStep(timeoutError)`. Without this guard the waitForInput step
    // proceeded to re-enter its wait state, overwriting `status: FAILED` back
    // to `status: WAITING_FOR_INPUT` (error/finishedAt survived because
    // `updateStep` spreads). The zombie step then permanently reappeared in
    // any listing that filters waiting steps only on status.
    beforeEach(() => {
      mockStepExecutionRuntime.abortController.abort();
    });

    it('should not call tryEnterWaitUntil when the runtime is already aborted', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.tryEnterWaitUntil).not.toHaveBeenCalled();
    });

    it('should not mutate step state when the runtime is already aborted', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.setInput).not.toHaveBeenCalled();
      expect(mockStepExecutionRuntime.finishStep).not.toHaveBeenCalled();
      expect(mockStepExecutionRuntime.updateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockWorkflowRuntime.navigateToNextNode).not.toHaveBeenCalled();
    });

    it('should emit an observable hitl:aborted debug event', async () => {
      await underTest.run();
      expect(workflowLogger.logDebug).toHaveBeenCalledWith(
        expect.stringContaining('run aborted before wait-entry'),
        expect.objectContaining({ event: { action: 'hitl:aborted' } })
      );
    });
  });

  describe('resume run — exiting wait state with null context', () => {
    beforeEach(() => {
      mockStepExecutionRuntime.tryEnterWaitUntil.mockReturnValue(false);
      mockWorkflowRuntime.getWorkflowExecution.mockReturnValue({
        id: 'exec-abc',
        context: null,
      } as any);
    });

    it('should not throw when context is null', async () => {
      await expect(underTest.run()).resolves.not.toThrow();
    });

    it('should call finishStep with undefined', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith({
        response: {},
        respondedBy: 'unknown',
      });
    });

    it('should not call updateWorkflowExecution when context is null', async () => {
      await underTest.run();
      expect(mockStepExecutionRuntime.updateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  describe('onCancel', () => {
    it('invalidates the external resume token when the step is cancelled', async () => {
      await expect(underTest.onCancel()).resolves.toBeUndefined();
      expect(mockInvalidateHitlExternalResumeTokenIfPresent).toHaveBeenCalledWith(
        mockStepExecutionRuntime
      );
    });

    it('still delegates cleanup when no external resume token was minted', async () => {
      await expect(underTest.onCancel()).resolves.toBeUndefined();
      expect(mockInvalidateHitlExternalResumeTokenIfPresent).toHaveBeenCalledWith(
        mockStepExecutionRuntime
      );
    });
  });
});

describe('WaitForInputStepSchema', () => {
  it('should accept a step without schema', () => {
    const result = WaitForInputStepSchema.safeParse({
      name: 'approve',
      type: 'waitForInput',
      with: { message: 'Please approve' },
    });
    expect(result.success).toBe(true);
  });

  it('should accept a step with a valid JSON Schema', () => {
    const result = WaitForInputStepSchema.safeParse({
      name: 'approve',
      type: 'waitForInput',
      with: {
        message: 'Approve isolation?',
        schema: {
          properties: {
            approved: { type: 'boolean', default: true },
            reason: { type: 'string' },
          },
          required: ['approved'],
        },
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.with?.schema?.properties).toHaveProperty('approved');
      expect(result.data.with?.schema?.required).toEqual(['approved']);
    }
  });

  it('should accept a ui mapping and reject a widget that pages do not offer', () => {
    const parse = (widget: string) =>
      WaitForInputStepSchema.safeParse({
        name: 'approve',
        type: 'waitForInput',
        with: {
          schema: { properties: { reason: { type: 'string' } } },
          ui: { reason: { 'ui:widget': widget } },
        },
      });

    expect(parse('textarea').success).toBe(true);
    expect(parse('custom').success).toBe(false);
  });

  it('should accept a step with no with block', () => {
    const result = WaitForInputStepSchema.safeParse({
      name: 'approve',
      type: 'waitForInput',
    });
    expect(result.success).toBe(true);
  });

  it('should reject a step with invalid schema properties', () => {
    const result = WaitForInputStepSchema.safeParse({
      name: 'approve',
      type: 'waitForInput',
      with: {
        message: 'Approve?',
        schema: {
          properties: 'not-an-object',
        },
      },
    });
    expect(result.success).toBe(false);
  });
});
