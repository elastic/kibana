/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v5 } from 'uuid';
import type { ToolingLog } from '@kbn/tooling-log';
import type { EsClient } from '@kbn/scout';
import { INFERENCE_ENDPOINT_INTERNAL_API_VERSION } from '@kbn/inference-common';
import { KbnClientRequesterError } from '@kbn/kbn-client';
import type { InferenceEndpointDefinition } from './inference_endpoint_definition';
import type { StackConnectorDefinition } from './eval_connector';
import { createConnectorFixture } from './create_connector_fixture';

describe('createConnectorFixture', () => {
  let mockFetch: jest.Mock;
  let mockLog: jest.Mocked<ToolingLog>;
  let mockUse: jest.Mock;
  let mockGetInferenceEndpoint: jest.Mock;
  let mockEsClient: EsClient;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetInferenceEndpoint = jest.fn();
    mockEsClient = { inference: { get: mockGetInferenceEndpoint } } as unknown as EsClient;
    delete process.env.KBN_EVALS_SKIP_CONNECTOR_SETUP;
    mockFetch = jest.fn().mockResolvedValue(undefined);
    mockLog = {
      info: jest.fn(),
      debug: jest.fn(),
      warning: jest.fn(),
      error: jest.fn(),
    } as any;
    mockUse = jest.fn().mockResolvedValue(undefined);
  });

  afterEach(() => {
    delete process.env.KBN_EVALS_SKIP_CONNECTOR_SETUP;
  });

  describe('delegation to createStackConnectorFixture', () => {
    it('delegates non-.inference connectors to the stack connector path', async () => {
      const emailConnector: StackConnectorDefinition = {
        type: 'stack_connector',
        id: 'my-email',
        name: 'Email',
        actionTypeId: '.email',
        config: { from: 'test@example.com' },
        secrets: {},
      };
      const uuid = v5(emailConnector.id, v5.DNS);

      mockFetch.mockResolvedValueOnce({ is_preconfigured: false }).mockResolvedValueOnce(undefined);

      await createConnectorFixture({
        predefinedConnector: emailConnector,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch.mock.calls.some(([a]: [any]) => a.path?.startsWith('/api/actions'))).toBe(
        true
      );
      expect(mockUse).toHaveBeenCalledWith({ ...emailConnector, id: uuid });
    });

    it('delegates a StackConnectorDefinition with actionTypeId .inference to the stack path', async () => {
      const stackInference: StackConnectorDefinition = {
        type: 'stack_connector',
        id: 'local-inference',
        name: 'Local Inference',
        actionTypeId: '.inference',
        config: { provider: 'openai', taskType: 'chat_completion' },
        secrets: {},
      };
      const uuid = v5(stackInference.id, v5.DNS);

      mockFetch.mockResolvedValueOnce({ is_preconfigured: false }).mockResolvedValueOnce(undefined);

      await createConnectorFixture({
        predefinedConnector: stackInference,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).toHaveBeenNthCalledWith(2, {
        path: `/api/actions/connector/${uuid}`,
        method: 'POST',
        body: JSON.stringify({
          config: stackInference.config,
          connector_type_id: stackInference.actionTypeId,
          name: stackInference.name,
          secrets: stackInference.secrets,
        }),
      });
      expect(mockUse).toHaveBeenCalledWith({ ...stackInference, id: uuid });
    });
  });

  describe('with an EIS InferenceEndpointDefinition', () => {
    const eisEndpoint: InferenceEndpointDefinition = {
      type: 'inference_endpoint',
      id: 'eis-gpt-4o',
      name: 'EIS GPT-4o',
      inferenceId: '.openai-gpt-4o-chat_completion',
      provider: 'elastic',
      taskType: 'chat_completion',
      providerConfig: { model_id: 'openai-gpt-4o' },
    };

    it('binds to the inference endpoint without creating a stack connector', async () => {
      mockFetch.mockResolvedValueOnce({ isEndpointExists: true });

      await createConnectorFixture({
        predefinedConnector: eisEndpoint,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith({
        path: `/internal/_inference/_exists/${encodeURIComponent(
          '.openai-gpt-4o-chat_completion'
        )}`,
        method: 'GET',
        headers: { 'elastic-api-version': INFERENCE_ENDPOINT_INTERNAL_API_VERSION },
      });

      // No Actions API calls at all
      const actionsCalls = mockFetch.mock.calls.filter(([arg]: [{ path: string }]) =>
        arg.path.startsWith('/api/actions')
      );
      expect(actionsCalls).toHaveLength(0);

      // Bound as the endpoint definition itself, with `id` resolved to the inference ID —
      // no synthetic stack connector is fabricated.
      expect(mockUse).toHaveBeenCalledWith({
        ...eisEndpoint,
        id: '.openai-gpt-4o-chat_completion',
      });
    });

    it('throws a clear error when the endpoint does not exist, without falling back to Actions', async () => {
      mockFetch.mockResolvedValueOnce({ isEndpointExists: false });

      await expect(
        createConnectorFixture({
          predefinedConnector: eisEndpoint,
          fetch: mockFetch,
          log: mockLog,
          esClient: mockEsClient,
          use: mockUse,
        })
      ).rejects.toThrow(
        /Inference endpoint \[\.openai-gpt-4o-chat_completion\] for EIS connector \[eis-gpt-4o\] is not available/
      );

      const actionsCalls = mockFetch.mock.calls.filter(([arg]: [{ path: string }]) =>
        arg.path.startsWith('/api/actions')
      );
      expect(actionsCalls).toHaveLength(0);
      expect(mockUse).not.toHaveBeenCalled();
    });

    it('aborts immediately on 403 from the exists check (permanent auth error)', async () => {
      const authError = Object.assign(new Error('Forbidden'), { status: 403 });
      mockFetch.mockRejectedValueOnce(authError);

      await expect(
        createConnectorFixture({
          predefinedConnector: eisEndpoint,
          fetch: mockFetch,
          log: mockLog,
          esClient: mockEsClient,
          use: mockUse,
        })
      ).rejects.toThrow(/is not available/);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockUse).not.toHaveBeenCalled();
    });

    it('uses the predefined connector as-is (skips provisioning)', async () => {
      process.env.KBN_EVALS_SKIP_CONNECTOR_SETUP = 'true';

      await createConnectorFixture({
        predefinedConnector: eisEndpoint,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockUse).toHaveBeenCalledWith({ ...eisEndpoint, id: eisEndpoint.inferenceId });
    });
  });

  describe('with an EIS reasoning effort variant', () => {
    const variant: InferenceEndpointDefinition = {
      type: 'inference_endpoint',
      id: 'eis-google-gemini-3-0-pro-effort-low',
      name: 'EIS google-gemini-3.0-pro (low reasoning)',
      inferenceId: 'kbn-evals-google-gemini-3-0-pro-effort-low',
      provider: 'elastic',
      taskType: 'chat_completion',
      providerConfig: { model_id: 'google-gemini-3.0-pro' },
      taskTypeConfig: { reasoning: { effort: 'low' } },
    };

    const eisModelConnector = (supportedLevels?: string[]) => ({
      connectorId: '.google-gemini-3.0-pro-chat_completion',
      name: 'Gemini 3.0 Pro',
      isEis: true,
      config: { providerConfig: { model_id: 'google-gemini-3.0-pro' } },
      ...(supportedLevels
        ? {
            metadata: { capabilities: { reasoning: { supported_effort_levels: supportedLevels } } },
          }
        : {}),
    });

    const storedEndpoint = (effort?: string) => ({
      endpoints: [
        {
          inference_id: variant.inferenceId,
          task_settings: effort ? { reasoning: { effort } } : {},
        },
      ],
    });

    const run = () =>
      createConnectorFixture({
        predefinedConnector: variant,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

    const addCalls = () =>
      mockFetch.mock.calls.filter(([arg]: [{ path: string }]) => arg.path.endsWith('/_add'));

    it('creates the endpoint with the effort in its task settings, then binds to it', async () => {
      mockFetch
        .mockResolvedValueOnce({ connectors: [eisModelConnector(['low', 'medium', 'high'])] })
        .mockResolvedValueOnce({ isEndpointExists: false })
        .mockResolvedValueOnce(undefined);
      mockGetInferenceEndpoint.mockResolvedValueOnce(storedEndpoint('low'));

      await run();

      expect(addCalls()).toHaveLength(1);
      expect(JSON.parse(addCalls()[0][0].body)).toEqual({
        config: {
          inferenceId: variant.inferenceId,
          provider: 'elastic',
          taskType: 'chat_completion',
          providerConfig: { model_id: 'google-gemini-3.0-pro' },
          taskTypeConfig: { reasoning: { effort: 'low' } },
        },
        secrets: { providerSecrets: {} },
      });
      expect(mockGetInferenceEndpoint).toHaveBeenCalledWith({ inference_id: variant.inferenceId });
      expect(mockUse).toHaveBeenCalledWith({ ...variant, id: variant.inferenceId });
    });

    it('reuses an existing endpoint that holds the effort', async () => {
      mockFetch
        .mockResolvedValueOnce({ connectors: [eisModelConnector()] })
        .mockResolvedValueOnce({ isEndpointExists: true });
      mockGetInferenceEndpoint.mockResolvedValueOnce(storedEndpoint('low'));

      await run();

      expect(addCalls()).toHaveLength(0);
      expect(mockUse).toHaveBeenCalledWith({ ...variant, id: variant.inferenceId });
    });

    it('throws when the endpoint holds another effort, without binding', async () => {
      mockFetch
        .mockResolvedValueOnce({ connectors: [eisModelConnector()] })
        .mockResolvedValueOnce({ isEndpointExists: true });
      mockGetInferenceEndpoint.mockResolvedValueOnce(storedEndpoint('high'));

      await expect(run()).rejects.toThrow(
        'Inference endpoint [kbn-evals-google-gemini-3-0-pro-effort-low] holds reasoning effort "high", not the "low"'
      );
      expect(mockUse).not.toHaveBeenCalled();
    });

    it('throws when Elasticsearch stored the endpoint without the effort', async () => {
      mockFetch
        .mockResolvedValueOnce({ connectors: [eisModelConnector()] })
        .mockResolvedValueOnce({ isEndpointExists: false })
        .mockResolvedValueOnce(undefined);
      mockGetInferenceEndpoint.mockResolvedValueOnce(storedEndpoint());

      await expect(run()).rejects.toThrow('holds reasoning effort "unset", not the "low"');
      expect(mockUse).not.toHaveBeenCalled();
    });

    it('throws before creating anything when EIS does not advertise the effort for the model', async () => {
      mockFetch.mockResolvedValueOnce({ connectors: [eisModelConnector(['medium', 'high'])] });

      await expect(run()).rejects.toThrow(
        'Reasoning effort "low" of variant [eis-google-gemini-3-0-pro-effort-low] is not supported by model [google-gemini-3.0-pro]. Supported levels: medium, high'
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockUse).not.toHaveBeenCalled();
    });

    it('throws when the definition names no model', async () => {
      const { providerConfig, ...withoutModel } = variant;

      await expect(
        createConnectorFixture({
          predefinedConnector: withoutModel,
          fetch: mockFetch,
          log: mockLog,
          esClient: mockEsClient,
          use: mockUse,
        })
      ).rejects.toThrow('is missing "providerConfig.model_id"');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('throws when EIS does not serve the model', async () => {
      mockFetch.mockResolvedValueOnce({ connectors: [] });

      await expect(run()).rejects.toThrow('EIS serves no model [google-gemini-3.0-pro]');
      expect(mockUse).not.toHaveBeenCalled();
    });
  });

  describe('with an OpenRouter InferenceEndpointDefinition', () => {
    const openRouterEndpoint: InferenceEndpointDefinition = {
      type: 'inference_endpoint',
      id: 'openrouter-anthropic-claude-sonnet-4-6',
      name: 'OpenRouter anthropic/claude-sonnet-4.6',
      inferenceId: 'openrouter-anthropic-claude-sonnet-4-6',
      provider: 'openai',
      taskType: 'chat_completion',
      providerConfig: {
        model_id: 'anthropic/claude-sonnet-4.6',
        url: 'https://openrouter.ai/api/v1/chat/completions',
      },
      secrets: {
        providerSecrets: { api_key: 'openrouter-key' },
      },
    };

    const expectNoActionsCalls = () => {
      const actionsCalls = mockFetch.mock.calls.filter(([arg]: [{ path: string }]) =>
        arg.path.startsWith('/api/actions')
      );
      expect(actionsCalls).toHaveLength(0);
    };

    it('binds to the existing inference endpoint without creating anything', async () => {
      mockFetch.mockResolvedValueOnce({ isEndpointExists: true });

      await createConnectorFixture({
        predefinedConnector: openRouterEndpoint,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith({
        path: `/internal/_inference/_exists/${encodeURIComponent(openRouterEndpoint.inferenceId)}`,
        method: 'GET',
        headers: { 'elastic-api-version': INFERENCE_ENDPOINT_INTERNAL_API_VERSION },
      });

      expectNoActionsCalls();
      expect(mockUse).toHaveBeenCalledWith({
        ...openRouterEndpoint,
        id: openRouterEndpoint.inferenceId,
      });
    });

    it('creates the inference endpoint from the definition when missing, then binds to it', async () => {
      mockFetch.mockResolvedValueOnce({ isEndpointExists: false }).mockResolvedValueOnce(undefined);

      await createConnectorFixture({
        predefinedConnector: openRouterEndpoint,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch).toHaveBeenNthCalledWith(2, {
        path: '/internal/_inference/_add',
        method: 'POST',
        headers: { 'elastic-api-version': INFERENCE_ENDPOINT_INTERNAL_API_VERSION },
        body: JSON.stringify({
          config: {
            inferenceId: openRouterEndpoint.inferenceId,
            provider: openRouterEndpoint.provider,
            taskType: openRouterEndpoint.taskType,
            providerConfig: openRouterEndpoint.providerConfig,
          },
          secrets: openRouterEndpoint.secrets,
        }),
      });

      expectNoActionsCalls();
      expect(mockUse).toHaveBeenCalledWith({
        ...openRouterEndpoint,
        id: openRouterEndpoint.inferenceId,
      });
    });

    it('forwards optional headers on _add', async () => {
      const endpointWithHeaders: InferenceEndpointDefinition = {
        ...openRouterEndpoint,
        headers: { 'HTTP-Referer': 'https://elastic.co' },
      };

      mockFetch.mockResolvedValueOnce({ isEndpointExists: false }).mockResolvedValueOnce(undefined);

      await createConnectorFixture({
        predefinedConnector: endpointWithHeaders,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).toHaveBeenNthCalledWith(2, {
        path: '/internal/_inference/_add',
        method: 'POST',
        headers: { 'elastic-api-version': INFERENCE_ENDPOINT_INTERNAL_API_VERSION },
        body: JSON.stringify({
          config: {
            inferenceId: endpointWithHeaders.inferenceId,
            provider: endpointWithHeaders.provider,
            taskType: endpointWithHeaders.taskType,
            providerConfig: endpointWithHeaders.providerConfig,
            headers: endpointWithHeaders.headers,
          },
          secrets: endpointWithHeaders.secrets,
        }),
      });
    });

    it('sends the required _add fields even when the definition omits providerConfig and secrets', async () => {
      const minimalEndpoint: InferenceEndpointDefinition = {
        type: 'inference_endpoint',
        id: 'openrouter-minimal',
        name: 'OpenRouter minimal',
        inferenceId: 'openrouter-minimal',
        provider: 'openai',
        taskType: 'chat_completion',
      };

      mockFetch.mockResolvedValueOnce({ isEndpointExists: false }).mockResolvedValueOnce(undefined);

      await createConnectorFixture({
        predefinedConnector: minimalEndpoint,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).toHaveBeenNthCalledWith(2, {
        path: '/internal/_inference/_add',
        method: 'POST',
        headers: { 'elastic-api-version': INFERENCE_ENDPOINT_INTERNAL_API_VERSION },
        body: JSON.stringify({
          config: {
            inferenceId: minimalEndpoint.inferenceId,
            provider: minimalEndpoint.provider,
            taskType: minimalEndpoint.taskType,
            providerConfig: {},
          },
          secrets: { providerSecrets: {} },
        }),
      });
    });

    it('treats an already-exists error on create as success (parallel workers)', async () => {
      const existsError = new KbnClientRequesterError(
        `[POST http://localhost:5620/internal/_inference/_add] 400 Bad Request -- ${JSON.stringify({
          statusCode: 400,
          error: 'Bad Request',
          message: `Inference endpoint [${openRouterEndpoint.inferenceId}] already exists`,
        })}`,
        { status: 400 }
      );

      mockFetch
        .mockResolvedValueOnce({ isEndpointExists: false })
        .mockRejectedValueOnce(existsError);

      await createConnectorFixture({
        predefinedConnector: openRouterEndpoint,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expectNoActionsCalls();
      expect(mockUse).toHaveBeenCalledWith({
        ...openRouterEndpoint,
        id: openRouterEndpoint.inferenceId,
      });
    });

    it('also recognizes an already-exists error carrying the body on `response.data`', async () => {
      const existsError = Object.assign(new Error('Bad Request'), {
        status: 400,
        response: {
          data: {
            statusCode: 400,
            error: 'Bad Request',
            message: `Inference endpoint [${openRouterEndpoint.inferenceId}] already exists`,
          },
        },
      });

      mockFetch
        .mockResolvedValueOnce({ isEndpointExists: false })
        .mockRejectedValueOnce(existsError);

      await createConnectorFixture({
        predefinedConnector: openRouterEndpoint,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expectNoActionsCalls();
      expect(mockUse).toHaveBeenCalledWith({
        ...openRouterEndpoint,
        id: openRouterEndpoint.inferenceId,
      });
    });

    it('throws other errors on create and does not bind', async () => {
      const serverError = Object.assign(new Error('Internal Server Error'), { status: 500 });

      mockFetch
        .mockResolvedValueOnce({ isEndpointExists: false })
        .mockRejectedValueOnce(serverError);

      await expect(
        createConnectorFixture({
          predefinedConnector: openRouterEndpoint,
          fetch: mockFetch,
          log: mockLog,
          esClient: mockEsClient,
          use: mockUse,
        })
      ).rejects.toThrow('Internal Server Error');

      expectNoActionsCalls();
      expect(mockUse).not.toHaveBeenCalled();
    });

    it('is bypassed by KBN_EVALS_SKIP_CONNECTOR_SETUP (binds to the endpoint as-is)', async () => {
      process.env.KBN_EVALS_SKIP_CONNECTOR_SETUP = 'true';

      await createConnectorFixture({
        predefinedConnector: openRouterEndpoint,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockUse).toHaveBeenCalledWith({
        ...openRouterEndpoint,
        id: openRouterEndpoint.inferenceId,
      });
    });
  });

  describe('when KBN_EVALS_SKIP_CONNECTOR_SETUP is set', () => {
    const predefinedConnector: StackConnectorDefinition = {
      type: 'stack_connector',
      id: 'my-test-connector',
      name: 'Test Connector',
      actionTypeId: '.email',
      config: { from: 'test@example.com' },
      secrets: { user: 'user', password: 'pass' },
    };

    beforeEach(() => {
      process.env.KBN_EVALS_SKIP_CONNECTOR_SETUP = 'true';
    });

    it('skips setup/teardown and calls use() with the predefined connector as-is', async () => {
      await createConnectorFixture({
        predefinedConnector,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockUse).toHaveBeenCalledWith(predefinedConnector);
    });

    it('logs a message indicating connector setup is being skipped', async () => {
      await createConnectorFixture({
        predefinedConnector,
        fetch: mockFetch,
        log: mockLog,
        esClient: mockEsClient,
        use: mockUse,
      });

      expect(mockLog.info).toHaveBeenCalledWith(
        expect.stringContaining('Skipping connector setup/teardown')
      );
      expect(mockLog.info).toHaveBeenCalledWith(expect.stringContaining(predefinedConnector.id));
    });
  });
});
