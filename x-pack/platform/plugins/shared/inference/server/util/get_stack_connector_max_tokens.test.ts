/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { actionsClientMock, actionsMock } from '@kbn/actions-plugin/server/mocks';
import { httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { InferenceConnectorType } from '@kbn/inference-common';
import { getStackConnectorMaxTokens } from './get_stack_connector_max_tokens';

describe('getStackConnectorMaxTokens', () => {
  const actions = actionsMock.createStart();
  const actionsClient = actionsClientMock.create();
  const request = httpServerMock.createKibanaRequest();
  const logger = loggerMock.create();

  const connector = (actionTypeId: string, config: Record<string, unknown>) => ({
    actionTypeId,
    config,
  });
  const run = (inferenceId = 'my-endpoint') =>
    getStackConnectorMaxTokens({ inferenceId, actions, request, logger });

  beforeEach(() => {
    jest.clearAllMocks();
    actions.getActionsClientWithRequest.mockResolvedValue(actionsClient);
  });

  it('returns the ceiling of the .inference connector that owns the endpoint', async () => {
    actionsClient.getAll.mockResolvedValue([
      connector(InferenceConnectorType.Inference, { inferenceId: 'other', maxTokens: 10 }),
      connector(InferenceConnectorType.Inference, { inferenceId: 'my-endpoint', maxTokens: 2048 }),
      connector('.gen-ai', { inferenceId: 'my-endpoint', maxTokens: 5 }),
    ] as any);
    expect(await run()).toBe(2048);
  });

  it('returns the lowest valid ceiling when several connectors share the endpoint', async () => {
    actionsClient.getAll.mockResolvedValue([
      connector(InferenceConnectorType.Inference, { inferenceId: 'my-endpoint', maxTokens: 4096 }),
      connector(InferenceConnectorType.Inference, { inferenceId: 'my-endpoint', maxTokens: 512 }),
      connector(InferenceConnectorType.Inference, { inferenceId: 'my-endpoint', maxTokens: 0 }),
    ] as any);
    expect(await run()).toBe(512);
  });

  it('returns undefined when no connector sets a ceiling', async () => {
    actionsClient.getAll.mockResolvedValue([
      connector(InferenceConnectorType.Inference, { inferenceId: 'my-endpoint' }),
    ] as any);
    expect(await run()).toBeUndefined();
  });

  it('returns undefined when the lookup fails', async () => {
    actionsClient.getAll.mockRejectedValue(new Error('boom'));
    expect(await run()).toBeUndefined();
  });
});
