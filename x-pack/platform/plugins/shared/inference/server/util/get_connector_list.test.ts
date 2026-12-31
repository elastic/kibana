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
import { getConnectorList } from './get_connector_list';
import { getInferenceEndpoints } from './get_inference_endpoints';

jest.mock('./get_inference_endpoints');

const getInferenceEndpointsMock = getInferenceEndpoints as jest.MockedFn<
  typeof getInferenceEndpoints
>;

describe('getConnectorList', () => {
  let actions: ReturnType<typeof actionsMock.createStart>;
  let actionsClient: ReturnType<typeof actionsClientMock.create>;
  let request: ReturnType<typeof httpServerMock.createKibanaRequest>;
  const esClient = {} as any;
  const logger = loggerMock.create();

  beforeEach(() => {
    actions = actionsMock.createStart();
    actionsClient = actionsClientMock.create();
    request = httpServerMock.createKibanaRequest();
    actions.getActionsClientWithRequest.mockResolvedValue(actionsClient);
    actionsClient.getAll.mockResolvedValue([]);
    getInferenceEndpointsMock.mockResolvedValue([]);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('returns stack connectors from the actions plugin', async () => {
    actionsClient.getAll.mockResolvedValue([
      {
        id: 'connector-1',
        actionTypeId: InferenceConnectorType.OpenAI,
        name: 'My OpenAI Connector',
        config: { apiProvider: 'OpenAI' },
        isPreconfigured: false,
        isSystemAction: false,
        isDeprecated: false,
        referencedByCount: 0,
        isMissingSecrets: false,
      },
    ] as any);

    const result = await getConnectorList({ actions, request, esClient, logger });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      connectorId: 'connector-1',
      name: 'My OpenAI Connector',
      type: InferenceConnectorType.OpenAI,
      isInferenceEndpoint: false,
    });
  });

  it('returns native inference endpoints with display.name when available', async () => {
    getInferenceEndpointsMock.mockResolvedValue([
      {
        inferenceId: 'my-endpoint',
        taskType: 'chat_completion',
        service: 'openai',
        serviceSettings: {
          model_id: 'gpt-4',
          api_key: 'secret-key',
          url: 'https://example.invalid/v1/chat/completions',
        },
        metadata: { display: { name: 'My Preconfigured Endpoint' } },
      },
    ]);

    const result = await getConnectorList({ actions, request, esClient, logger });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      connectorId: 'my-endpoint',
      name: 'My Preconfigured Endpoint',
      type: InferenceConnectorType.Inference,
      isInferenceEndpoint: true,
      isPreconfigured: true,
      isEis: false,
      config: {
        inferenceId: 'my-endpoint',
        providerConfig: { model_id: 'gpt-4' },
        taskType: 'chat_completion',
        service: 'openai',
      },
    });
    expect(result[0]).not.toHaveProperty('serviceSettings');
    expect(result[0].config).not.toHaveProperty('serviceSettings');
    expect(result[0].config.providerConfig).toEqual({ model_id: 'gpt-4' });
  });

  it('uses the matching stack connector name when the endpoint has no display.name', async () => {
    actionsClient.getAll.mockResolvedValue([
      {
        id: 'stack-connector-id',
        actionTypeId: InferenceConnectorType.Inference,
        name: 'My Named Connector',
        config: { inferenceId: 'my-endpoint', taskType: 'chat_completion' },
        isPreconfigured: false,
        isSystemAction: false,
        isDeprecated: false,
        referencedByCount: 0,
        isMissingSecrets: false,
      },
    ] as any);

    getInferenceEndpointsMock.mockResolvedValue([
      {
        inferenceId: 'my-endpoint',
        taskType: 'chat_completion',
        service: 'openai',
        serviceSettings: {},
        metadata: {},
      },
    ]);

    const result = await getConnectorList({ actions, request, esClient, logger });

    const endpoint = result.find((c) => c.isInferenceEndpoint);
    expect(endpoint).toMatchObject({
      connectorId: 'my-endpoint',
      name: 'My Named Connector',
      isInferenceEndpoint: true,
      isPreconfigured: false,
      isEis: false,
    });
  });

  it('carries the stack connector maxTokens ceiling onto the endpoint representation', async () => {
    actionsClient.getAll.mockResolvedValue([
      {
        id: 'stack-connector-id',
        actionTypeId: InferenceConnectorType.Inference,
        name: 'Capped',
        config: { inferenceId: 'my-endpoint', taskType: 'chat_completion', maxTokens: 2048 },
        isPreconfigured: false,
        isSystemAction: false,
        isDeprecated: false,
        referencedByCount: 0,
        isMissingSecrets: false,
      },
    ] as any);
    getInferenceEndpointsMock.mockResolvedValue([
      {
        inferenceId: 'my-endpoint',
        taskType: 'chat_completion',
        service: 'openai',
        serviceSettings: {},
        metadata: {},
      },
    ]);

    const result = await getConnectorList({ actions, request, esClient, logger });

    expect(result.find((c) => c.isInferenceEndpoint)?.config?.maxTokens).toBe(2048);
  });

  it('falls back to inferenceId as name when no display.name and no matching stack connector', async () => {
    getInferenceEndpointsMock.mockResolvedValue([
      {
        inferenceId: 'my-endpoint',
        taskType: 'chat_completion',
        service: 'openai',
        serviceSettings: {},
        metadata: {},
      },
    ]);

    const result = await getConnectorList({ actions, request, esClient, logger });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      connectorId: 'my-endpoint',
      name: 'my-endpoint',
      isInferenceEndpoint: true,
    });
  });

  it('deduplicates: excludes the .inference stack connector when a matching ES endpoint exists', async () => {
    actionsClient.getAll.mockResolvedValue([
      {
        id: 'stack-connector-id',
        actionTypeId: InferenceConnectorType.Inference,
        name: 'My Custom Connector',
        config: { inferenceId: 'my-endpoint', taskType: 'chat_completion' },
        isPreconfigured: false,
        isSystemAction: false,
        isDeprecated: false,
        referencedByCount: 0,
        isMissingSecrets: false,
      },
    ] as any);

    getInferenceEndpointsMock.mockResolvedValue([
      {
        inferenceId: 'my-endpoint',
        taskType: 'chat_completion',
        service: 'openai',
        serviceSettings: {},
        metadata: {},
      },
    ]);

    const result = await getConnectorList({ actions, request, esClient, logger });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      connectorId: 'my-endpoint',
      isInferenceEndpoint: true,
    });
    expect(result.find((c) => !c.isInferenceEndpoint)).toBeUndefined();
  });

  it('prefers display.name over stack connector name', async () => {
    actionsClient.getAll.mockResolvedValue([
      {
        id: 'stack-connector-id',
        actionTypeId: InferenceConnectorType.Inference,
        name: 'Stack Connector Name',
        config: { inferenceId: 'my-endpoint', taskType: 'chat_completion' },
        isPreconfigured: false,
        isSystemAction: false,
        isDeprecated: false,
        referencedByCount: 0,
        isMissingSecrets: false,
      },
    ] as any);

    getInferenceEndpointsMock.mockResolvedValue([
      {
        inferenceId: 'my-endpoint',
        taskType: 'chat_completion',
        service: 'openai',
        serviceSettings: {},
        metadata: { display: { name: 'Display Name Takes Priority' } },
      },
    ]);

    const result = await getConnectorList({ actions, request, esClient, logger });

    const endpoint = result.find((c) => c.isInferenceEndpoint);
    expect(endpoint?.name).toBe('Display Name Takes Priority');
  });

  it('lists chat completion endpoints by default', async () => {
    await getConnectorList({ actions, request, esClient, logger });

    expect(getInferenceEndpointsMock).toHaveBeenCalledWith({
      esClient,
      taskType: 'chat_completion',
    });
  });

  it('lists only the inference endpoints of another task type, without stack connectors', async () => {
    getInferenceEndpointsMock.mockResolvedValue([
      {
        inferenceId: '.jev-decision',
        taskType: 'decision',
        service: 'elastic',
        metadata: { display: { name: 'Jev' } },
      },
    ] as any);

    const result = await getConnectorList({
      actions,
      request,
      esClient,
      logger,
      taskType: 'decision',
    });

    expect(getInferenceEndpointsMock).toHaveBeenCalledWith({ esClient, taskType: 'decision' });
    expect(actions.getActionsClientWithRequest).not.toHaveBeenCalled();
    expect(result).toEqual([
      expect.objectContaining({
        connectorId: '.jev-decision',
        name: 'Jev',
        isInferenceEndpoint: true,
        config: expect.objectContaining({ taskType: 'decision' }),
      }),
    ]);
  });

  it('throws when the inference endpoints of another task type cannot be retrieved', async () => {
    getInferenceEndpointsMock.mockRejectedValue(new Error('forbidden'));

    await expect(
      getConnectorList({ actions, request, esClient, logger, taskType: 'decision' })
    ).rejects.toThrow('forbidden');
  });

  it('omits ocr-only inference endpoints from the connector list', async () => {
    getInferenceEndpointsMock.mockResolvedValue([
      {
        inferenceId: '.jina-ocr-v1',
        taskType: 'chat_completion',
        service: 'elastic',
        serviceSettings: { model_id: 'jina-ocr-v1' },
        metadata: {
          display: { name: 'Jina OCR v1' },
          heuristics: { properties: ['ocr-only'] },
        },
      },
      {
        inferenceId: '.claude-sonnet',
        taskType: 'chat_completion',
        service: 'elastic',
        serviceSettings: { model_id: 'claude-sonnet' },
        metadata: {
          display: { name: 'Claude Sonnet' },
          heuristics: { properties: ['kibana-connector'] },
        },
      },
    ]);

    const result = await getConnectorList({ actions, request, esClient, logger });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      connectorId: '.claude-sonnet',
      name: 'Claude Sonnet',
      isInferenceEndpoint: true,
    });
  });
});
