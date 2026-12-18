/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import {
  asWorkflowExecutionSource,
  WORKFLOWS_NOTIFICATION_REQUESTER_ID,
} from '@kbn/actions-plugin/server';
import type { ConnectorWithExtraFindData } from '@kbn/actions-plugin/server/application/connector/types';
import { ConnectorExecutor } from './connector_executor';

describe('ConnectorExecutor', () => {
  let mockActionsClient: jest.Mocked<ActionsClient>;
  let connectorExecutor: ConnectorExecutor;
  const workflowRun = {
    id: 'execution-1',
    workflowId: 'workflow-1',
    executedByUser: { name: 'Alice', username: 'alice', profileUid: 'profile-alice' },
    effectiveIdentity: { type: 'service_account' as const, id: 'kibana/workflow_bot' },
  };

  beforeEach(() => {
    mockActionsClient = {
      execute: jest.fn(),
      resolveConnectorName: jest.fn().mockResolvedValue(undefined),
      get: jest.fn().mockResolvedValue({
        id: '123e4567-e89b-12d3-a456-426614174000',
        name: 'test-connector',
        actionTypeId: 'http',
      } as ConnectorWithExtraFindData),
    } as unknown as jest.Mocked<ActionsClient>;

    connectorExecutor = new ConnectorExecutor(mockActionsClient, workflowRun);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('execute', () => {
    const connectorType = 'http';
    const connectorName = 'test-connector';
    const input = { url: 'https://example.com', method: 'GET' };
    const abortController = new AbortController();

    it('should throw error if connector type is missing', async () => {
      await expect(
        connectorExecutor.execute({
          connectorType: '',
          connectorNameOrId: connectorName,
          input,
          abortController,
        })
      ).rejects.toThrow('Connector type is required');
    });

    it('should execute connector with UUID connector ID', async () => {
      const connectorId = '123e4567-e89b-12d3-a456-426614174000';
      const expectedResult: ActionTypeExecutorResult<unknown> = {
        status: 'ok',
        actionId: connectorId,
        data: { status: 200 },
      };

      mockActionsClient.execute.mockResolvedValue(expectedResult);

      const result = await connectorExecutor.execute({
        connectorType,
        connectorNameOrId: connectorId,
        input,
        abortController,
      });

      expect(mockActionsClient.execute).toHaveBeenCalledWith({
        actionId: connectorId,
        params: input,
        signal: abortController.signal,
        source: asWorkflowExecutionSource({ workflowId: 'workflow-1', executionId: 'execution-1' }),
      });
      expect(result).toEqual(expectedResult);
    });

    it('should resolve connector ID by name and execute', async () => {
      const connectorId = 'resolved-connector-id';
      const name = 'my-connector';
      const expectedResult: ActionTypeExecutorResult<unknown> = {
        status: 'ok',
        actionId: connectorId,
        data: { status: 200 },
      };

      mockActionsClient.resolveConnectorName.mockResolvedValue({
        id: connectorId,
        actionTypeId: connectorType,
      });
      mockActionsClient.get.mockRejectedValue(new Error('Connector not found'));
      mockActionsClient.execute.mockResolvedValue(expectedResult);

      const result = await connectorExecutor.execute({
        connectorType,
        connectorNameOrId: name,
        input,
        abortController,
      });

      expect(mockActionsClient.get).toHaveBeenCalledWith({ id: name });
      expect(mockActionsClient.resolveConnectorName).toHaveBeenCalledWith(name, connectorType);
      expect(mockActionsClient.execute).toHaveBeenCalledWith({
        actionId: connectorId,
        params: input,
        signal: abortController.signal,
        source: asWorkflowExecutionSource({ workflowId: 'workflow-1', executionId: 'execution-1' }),
      });
      expect(result).toEqual(expectedResult);
    });

    it('should throw error if connector not found by name', async () => {
      mockActionsClient.get.mockRejectedValue(new Error('Connector not found'));

      await expect(
        connectorExecutor.execute({
          connectorType,
          connectorNameOrId: 'non-existent',
          input,
          abortController,
        })
      ).rejects.toThrow('Connector non-existent not found');
      expect(mockActionsClient.execute).not.toHaveBeenCalled();
    });

    it('should not resolve a name when the ID lookup finds the connector', async () => {
      const connectorId = '123e4567-e89b-12d3-a456-426614174000';

      await connectorExecutor.execute({
        connectorType,
        connectorNameOrId: connectorId,
        input,
        abortController,
      });

      expect(mockActionsClient.get).toHaveBeenCalledWith({ id: connectorId });
      expect(mockActionsClient.resolveConnectorName).not.toHaveBeenCalled();
    });

    it('should fail without running anything when a name matches several connectors', async () => {
      const ambiguousNameError = new Error(
        'Connector name "shared-name" matches more than one connector; use the connector ID'
      );
      mockActionsClient.get.mockRejectedValue(new Error('Connector not found'));
      mockActionsClient.resolveConnectorName.mockRejectedValue(ambiguousNameError);

      await expect(
        connectorExecutor.execute({
          connectorType,
          connectorNameOrId: 'shared-name',
          input,
          abortController,
        })
      ).rejects.toThrow(ambiguousNameError);
      expect(mockActionsClient.execute).not.toHaveBeenCalled();
    });

    it('should resolve each name once per workflow execution', async () => {
      mockActionsClient.get.mockRejectedValue(new Error('Connector not found'));
      mockActionsClient.resolveConnectorName.mockResolvedValue({
        id: 'resolved-connector-id',
        actionTypeId: connectorType,
      });

      for (let step = 0; step < 2; step++) {
        await connectorExecutor.execute({
          connectorType,
          connectorNameOrId: 'my-connector',
          input,
          abortController,
        });
      }

      expect(mockActionsClient.resolveConnectorName).toHaveBeenCalledTimes(1);
      expect(mockActionsClient.execute).toHaveBeenCalledTimes(2);
      expect(mockActionsClient.execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ actionId: 'resolved-connector-id' })
      );
    });

    it('should execute when the connector type matches the step type with a leading dot', async () => {
      const connectorId = 'slack-connector-id';
      mockActionsClient.get.mockResolvedValue({
        id: connectorId,
        name: 'slack-connector',
        actionTypeId: '.slack',
      } as ConnectorWithExtraFindData);
      mockActionsClient.execute.mockResolvedValue({ status: 'ok', actionId: connectorId });

      await connectorExecutor.execute({
        connectorType: 'slack',
        connectorNameOrId: connectorId,
        input: { message: 'hello' },
        abortController,
      });

      expect(mockActionsClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({ actionId: connectorId })
      );
    });

    it('should not execute when the connector type does not match the step type', async () => {
      mockActionsClient.get.mockResolvedValue({
        id: 'server-log-id',
        name: 'server-log',
        actionTypeId: '.server-log',
      } as ConnectorWithExtraFindData);

      await expect(
        connectorExecutor.execute({
          connectorType: 'slack',
          connectorNameOrId: 'server-log-id',
          input: { message: 'hello' },
          abortController,
        })
      ).rejects.toThrow(
        'Connector server-log-id has type ".server-log", but the step expects type "slack"'
      );
      expect(mockActionsClient.execute).not.toHaveBeenCalled();
    });

    it('should ask for a connector of the step type when resolving a name', async () => {
      mockActionsClient.get.mockRejectedValue(new Error('Connector not found'));
      mockActionsClient.resolveConnectorName.mockResolvedValue({
        id: 'slack-id',
        actionTypeId: '.slack',
      });
      mockActionsClient.execute.mockResolvedValue({ status: 'ok', actionId: 'slack-id' });

      await connectorExecutor.execute({
        connectorType: 'slack',
        connectorNameOrId: 'notify',
        input: { message: 'hello' },
        abortController,
      });

      expect(mockActionsClient.resolveConnectorName).toHaveBeenCalledWith('notify', 'slack');
      expect(mockActionsClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({ actionId: 'slack-id' })
      );
    });

    it('should resolve a name again for a step of another type', async () => {
      mockActionsClient.get.mockRejectedValue(new Error('Connector not found'));
      mockActionsClient.resolveConnectorName
        .mockResolvedValueOnce({ id: 'slack-id', actionTypeId: '.slack' })
        .mockResolvedValueOnce({ id: 'webhook-id', actionTypeId: '.webhook' });
      mockActionsClient.execute.mockResolvedValue({ status: 'ok', actionId: 'any' });

      for (const type of ['slack', 'webhook']) {
        await connectorExecutor.execute({
          connectorType: type,
          connectorNameOrId: 'notify',
          input: { message: 'hello' },
          abortController,
        });
      }

      expect(mockActionsClient.execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ actionId: 'webhook-id' })
      );
    });

    it('should not execute when a connector resolved by name has a different type', async () => {
      mockActionsClient.get.mockRejectedValue(new Error('Connector not found'));
      mockActionsClient.resolveConnectorName.mockResolvedValue({
        id: 'webhook-id',
        actionTypeId: '.webhook',
      });

      await expect(
        connectorExecutor.execute({
          connectorType: 'slack',
          connectorNameOrId: 'my-webhook',
          input: { message: 'hello' },
          abortController,
        })
      ).rejects.toThrow(
        'Connector my-webhook has type ".webhook", but the step expects type "slack"'
      );
      expect(mockActionsClient.execute).not.toHaveBeenCalled();
    });

    it('should pass abort signal to actions client', async () => {
      const connectorId = '123e4567-e89b-12d3-a456-426614174000';
      const expectedResult: ActionTypeExecutorResult<unknown> = {
        status: 'ok',
        actionId: connectorId,
        data: { status: 200 },
      };

      mockActionsClient.execute.mockResolvedValue(expectedResult);

      const testAbortController = new AbortController();
      await connectorExecutor.execute({
        connectorType,
        connectorNameOrId: connectorId,
        input,
        abortController: testAbortController,
      });

      expect(mockActionsClient.execute).toHaveBeenCalledWith({
        actionId: connectorId,
        params: input,
        signal: testAbortController.signal,
        source: asWorkflowExecutionSource({ workflowId: 'workflow-1', executionId: 'execution-1' }),
      });
    });

    it('should execute email connectors as notification-sourced actions', async () => {
      const connectorId = 'email-connector-id';
      const expectedResult: ActionTypeExecutorResult<unknown> = {
        status: 'ok',
        actionId: connectorId,
        data: undefined,
      };

      mockActionsClient.get.mockResolvedValue({
        id: connectorId,
        name: 'stakeholder-email',
        actionTypeId: '.email',
      } as ConnectorWithExtraFindData);
      mockActionsClient.execute.mockResolvedValue(expectedResult);

      await connectorExecutor.execute({
        connectorType: 'email',
        connectorNameOrId: connectorId,
        input: {
          to: ['ops@example.com'],
          subject: 'Daily CSV report',
          message: 'Attached is the generated report.',
          messageHTML: '<p>Attached is the generated report.</p>',
          attachments: [{ filename: 'report.csv', content: 'host,risk\nhost-1,high\n' }],
        },
        abortController,
      });

      expect(mockActionsClient.execute).toHaveBeenCalledWith({
        actionId: connectorId,
        params: expect.objectContaining({
          messageHTML: '<p>Attached is the generated report.</p>',
          attachments: [{ filename: 'report.csv', content: 'host,risk\nhost-1,high\n' }],
        }),
        signal: abortController.signal,
        source: {
          type: 'NOTIFICATION',
          source: {
            requesterId: WORKFLOWS_NOTIFICATION_REQUESTER_ID,
            connectorId,
          },
        },
      });
    });

    it('should execute non-email connectors with the workflow source and no metadata', async () => {
      const connectorId = 'slack-connector-id';
      const expectedResult: ActionTypeExecutorResult<unknown> = {
        status: 'ok',
        actionId: connectorId,
        data: undefined,
      };

      mockActionsClient.get.mockResolvedValue({
        id: connectorId,
        name: 'team-slack',
        actionTypeId: '.slack',
      } as ConnectorWithExtraFindData);
      mockActionsClient.execute.mockResolvedValue(expectedResult);

      await connectorExecutor.execute({
        connectorType: 'slack',
        connectorNameOrId: connectorId,
        input: { text: 'hi' },
        abortController,
      });

      expect(mockActionsClient.execute).toHaveBeenCalledWith({
        actionId: connectorId,
        params: { text: 'hi' },
        signal: abortController.signal,
        source: asWorkflowExecutionSource({
          workflowId: 'workflow-1',
          executionId: 'execution-1',
        }),
      });
      // Only the mcp connector reads `meta`; nothing else should forward run or user details.
      expect(mockActionsClient.execute.mock.calls[0][0].source?.meta).toBeUndefined();
    });

    it('should execute mcp connectors with the workflow source', async () => {
      const connectorId = 'mcp-connector-id';
      mockActionsClient.get.mockResolvedValue({
        id: connectorId,
        name: 'my-mcp',
        actionTypeId: '.mcp',
      } as ConnectorWithExtraFindData);
      mockActionsClient.execute.mockResolvedValue({ status: 'ok', actionId: connectorId });

      await connectorExecutor.execute({
        connectorType: 'mcp',
        connectorNameOrId: connectorId,
        input: { subAction: 'callTool', subActionParams: { name: 'whoami' } },
        abortController,
      });

      expect(mockActionsClient.execute).toHaveBeenCalledWith({
        actionId: connectorId,
        params: { subAction: 'callTool', subActionParams: { name: 'whoami' } },
        signal: abortController.signal,
        source: asWorkflowExecutionSource(
          { workflowId: 'workflow-1', executionId: 'execution-1' },
          {
            'co.elastic.kibana/username': 'alice',
            'co.elastic.kibana/user_profile_uid': 'profile-alice',
            'co.elastic.kibana/workflow_id': 'workflow-1',
            'co.elastic.kibana/workflow_execution_id': 'execution-1',
            'co.elastic.kibana/run_as': 'kibana/workflow_bot',
          }
        ),
      });
    });

    it('should handle abort signal during execution', async () => {
      const connectorId = '123e4567-e89b-12d3-a456-426614174000';
      const testAbortController = new AbortController();

      // Make execute take some time, and abort mid-flight once the listener is registered
      mockActionsClient.execute.mockImplementation(
        () =>
          new Promise<ActionTypeExecutorResult<unknown>>((resolve) => {
            // Abort after a short delay so the abort event listener in runConnector
            // is already registered when the signal fires
            setTimeout(() => testAbortController.abort(), 10);
            setTimeout(() => {
              resolve({
                status: 'ok',
                actionId: connectorId,
                data: { status: 200 },
              });
            }, 100);
          })
      );

      const executePromise = connectorExecutor.execute({
        connectorType,
        connectorNameOrId: connectorId,
        input,
        abortController: testAbortController,
      });

      await expect(executePromise).rejects.toThrow(
        `Action type "${connectorType}" with ID "${connectorId}" execution was aborted`
      );
    });
  });
});
