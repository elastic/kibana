/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { InferenceConnectorType, type InferenceConnector } from '@kbn/inference-common';
import {
  getConnectorsByIds,
  getConnectorById,
  getConnectorByIdWithoutClientRequest,
} from './get_connector_by_id';
import { getConnectorList } from './get_connector_list';
import { httpServerMock } from '@kbn/core/server/mocks';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

jest.mock('./get_connector_list');

const getConnectorListMock = getConnectorList as jest.MockedFn<typeof getConnectorList>;

describe('getConnectorById', () => {
  let actions: ReturnType<typeof actionsMock.createStart>;
  let request: ReturnType<typeof httpServerMock.createKibanaRequest>;
  const esClient = {} as any;
  const connectorId = 'my-connector-id';

  const createMockInferenceConnector = (
    parts: Partial<InferenceConnector> = {}
  ): InferenceConnector => ({
    connectorId: 'mock',
    name: 'Mock',
    type: InferenceConnectorType.OpenAI,
    config: {},
    isInferenceEndpoint: false,
    isPreconfigured: false,
    capabilities: {},
    ...parts,
  });

  const logger = loggerMock.create();

  beforeEach(() => {
    actions = actionsMock.createStart();
    request = httpServerMock.createKibanaRequest();
    getConnectorListMock.mockResolvedValue([]);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('returns the matching connector from the list', async () => {
    const expected = createMockInferenceConnector({
      connectorId,
      name: 'My Connector',
      type: InferenceConnectorType.OpenAI,
      config: { propA: 'foo' },
    });
    getConnectorListMock.mockResolvedValue([
      createMockInferenceConnector({ connectorId: 'other' }),
      expected,
    ]);

    const result = await getConnectorById({ actions, request, connectorId, esClient, logger });

    expect(result).toEqual(expected);
    expect(getConnectorListMock).toHaveBeenCalledTimes(1);
    expect(getConnectorListMock).toHaveBeenCalledWith({ actions, request, esClient, logger });
  });

  it('returns an inference endpoint from the list', async () => {
    const expected = createMockInferenceConnector({
      connectorId: 'my-endpoint',
      name: 'my-endpoint',
      type: InferenceConnectorType.Inference,
      isInferenceEndpoint: true,
    });
    getConnectorListMock.mockResolvedValue([expected]);

    const result = await getConnectorById({
      actions,
      request,
      connectorId: 'my-endpoint',
      esClient,
      logger,
    });

    expect(result).toEqual(expected);
  });

  it('looks the id up among the inference endpoints of the given task type', async () => {
    const expected = createMockInferenceConnector({
      connectorId: 'decision-endpoint',
      type: InferenceConnectorType.Inference,
      isInferenceEndpoint: true,
    });
    getConnectorListMock.mockResolvedValue([expected]);

    const result = await getConnectorById({
      actions,
      request,
      connectorId: 'decision-endpoint',
      esClient,
      logger,
      taskType: 'decision',
    });

    expect(result).toEqual(expected);
    expect(getConnectorListMock).toHaveBeenCalledWith({
      actions,
      request,
      esClient,
      logger,
      taskType: 'decision',
    });
  });

  it('resolves a stack connector ID to its superseding inference endpoint', async () => {
    const inferenceEndpoint = createMockInferenceConnector({
      connectorId: 'my-inference-id',
      name: 'My EIS Endpoint',
      type: InferenceConnectorType.Inference,
      isInferenceEndpoint: true,
    });
    // The filtered list only contains the endpoint, not the stack connector
    getConnectorListMock.mockResolvedValue([inferenceEndpoint]);

    const actionsClient = await actions.getActionsClientWithRequest(request);
    (actionsClient.getAll as jest.Mock).mockResolvedValue([
      {
        id: connectorId,
        actionTypeId: InferenceConnectorType.Inference,
        name: 'My Stack Connector',
        config: { inferenceId: 'my-inference-id' },
        isPreconfigured: true,
      },
    ]);

    const result = await getConnectorById({ actions, request, connectorId, esClient, logger });

    expect(result).toEqual(inferenceEndpoint);
  });

  it('throws if no connector matches the id', async () => {
    getConnectorListMock.mockResolvedValue([
      createMockInferenceConnector({ connectorId: 'other' }),
    ]);
    const actionsClient = await actions.getActionsClientWithRequest(request);
    (actionsClient.getAll as jest.Mock).mockResolvedValue([]);

    await expect(
      getConnectorById({ actions, request, connectorId, esClient, logger })
    ).rejects.toThrow("No connector or inference endpoint found for ID 'my-connector-id'");
  });

  it('throws if the connector list is empty', async () => {
    getConnectorListMock.mockResolvedValue([]);
    const actionsClient = await actions.getActionsClientWithRequest(request);
    (actionsClient.getAll as jest.Mock).mockResolvedValue([]);

    await expect(
      getConnectorById({ actions, request, connectorId, esClient, logger })
    ).rejects.toThrow("No connector or inference endpoint found for ID 'my-connector-id'");
  });

  it('does not create an actions client or list stack connectors when the id matches directly', async () => {
    const expected = createMockInferenceConnector({ connectorId });
    getConnectorListMock.mockResolvedValue([expected]);
    const actionsClient = await actions.getActionsClientWithRequest(request);
    (actions.getActionsClientWithRequest as jest.Mock).mockClear();

    const result = await getConnectorById({ actions, request, connectorId, esClient, logger });

    expect(result).toEqual(expected);
    expect(actions.getActionsClientWithRequest).not.toHaveBeenCalled();
    expect(actionsClient.getAll).not.toHaveBeenCalled();
  });

  it('resolves an inference endpoint when the user cannot list stack connectors', async () => {
    const inferenceEndpoint = createMockInferenceConnector({
      connectorId: 'my-inference-id',
      type: InferenceConnectorType.Inference,
      isInferenceEndpoint: true,
    });
    getConnectorListMock.mockResolvedValue([inferenceEndpoint]);
    const actionsClient = await actions.getActionsClientWithRequest(request);
    (actionsClient.getAll as jest.Mock).mockRejectedValue(
      Boom.forbidden('Unauthorized to get actions')
    );

    const result = await getConnectorById({
      actions,
      request,
      connectorId: 'my-inference-id',
      esClient,
      logger,
    });

    expect(result).toEqual(inferenceEndpoint);
  });

  it('throws not found instead of the authorization error when alias lookup is forbidden', async () => {
    getConnectorListMock.mockResolvedValue([]);
    const actionsClient = await actions.getActionsClientWithRequest(request);
    (actionsClient.getAll as jest.Mock).mockRejectedValue(
      Boom.forbidden('Unauthorized to get actions')
    );

    await expect(
      getConnectorById({ actions, request, connectorId, esClient, logger })
    ).rejects.toThrow("No connector or inference endpoint found for ID 'my-connector-id'");
  });

  it('propagates non-authorization errors from the alias lookup', async () => {
    getConnectorListMock.mockResolvedValue([]);
    const actionsClient = await actions.getActionsClientWithRequest(request);
    (actionsClient.getAll as jest.Mock).mockRejectedValue(new Error('saved objects unavailable'));

    await expect(
      getConnectorById({ actions, request, connectorId, esClient, logger })
    ).rejects.toThrow('saved objects unavailable');
  });

  it('throws not found when the actions client cannot be created during the alias lookup', async () => {
    getConnectorListMock.mockResolvedValue([]);
    (actions.getActionsClientWithRequest as jest.Mock).mockRejectedValue(
      new Error('missing encryption key')
    );

    await expect(
      getConnectorById({ actions, request, connectorId, esClient, logger })
    ).rejects.toThrow("No connector or inference endpoint found for ID 'my-connector-id'");
  });

  describe('getConnectorByIdWithoutClientRequest', () => {
    it('resolves a stack connector ID to its superseding inference endpoint', async () => {
      const inferenceEndpoint = createMockInferenceConnector({
        connectorId: 'my-inference-id',
        type: InferenceConnectorType.Inference,
        isInferenceEndpoint: true,
      });
      getConnectorListMock.mockResolvedValue([inferenceEndpoint]);
      const actionsClient = await actions.getActionsClientWithRequest(request);
      (actionsClient.getAll as jest.Mock).mockResolvedValue([
        {
          id: connectorId,
          actionTypeId: InferenceConnectorType.Inference,
          name: 'My Stack Connector',
          config: { inferenceId: 'my-inference-id' },
          isPreconfigured: true,
        },
      ]);

      const result = await getConnectorByIdWithoutClientRequest({
        actionsClient,
        connectorId,
        esClient,
        logger,
      });

      expect(result).toEqual(inferenceEndpoint);
    });

    it('resolves an inference endpoint when stack connectors cannot be listed', async () => {
      const inferenceEndpoint = createMockInferenceConnector({
        connectorId: 'my-inference-id',
        type: InferenceConnectorType.Inference,
        isInferenceEndpoint: true,
      });
      getConnectorListMock.mockResolvedValue([inferenceEndpoint]);
      const actionsClient = await actions.getActionsClientWithRequest(request);
      (actionsClient.getAll as jest.Mock).mockRejectedValue(
        Boom.forbidden('Unauthorized to get actions')
      );

      const result = await getConnectorByIdWithoutClientRequest({
        actionsClient,
        connectorId: 'my-inference-id',
        esClient,
        logger,
      });

      expect(result).toEqual(inferenceEndpoint);
    });
  });

  describe('getConnectorsByIds', () => {
    it('lists connectors and stack connectors once while resolving several aliases', async () => {
      const firstEndpoint = createMockInferenceConnector({
        connectorId: 'first-inference-id',
        type: InferenceConnectorType.Inference,
        isInferenceEndpoint: true,
      });
      const secondEndpoint = createMockInferenceConnector({
        connectorId: 'second-inference-id',
        type: InferenceConnectorType.Inference,
        isInferenceEndpoint: true,
      });
      getConnectorListMock.mockResolvedValue([firstEndpoint, secondEndpoint]);
      const actionsClient = await actions.getActionsClientWithRequest(request);
      (actions.getActionsClientWithRequest as jest.Mock).mockClear();
      (actionsClient.getAll as jest.Mock).mockResolvedValue([
        {
          id: 'first-alias',
          actionTypeId: InferenceConnectorType.Inference,
          name: 'First Stack Connector',
          config: { inferenceId: 'first-inference-id' },
          isPreconfigured: true,
        },
        {
          id: 'second-alias',
          actionTypeId: InferenceConnectorType.Inference,
          name: 'Second Stack Connector',
          config: { inferenceId: 'second-inference-id' },
          isPreconfigured: true,
        },
      ]);
      const result = await getConnectorsByIds({
        connectorIds: ['first-alias', 'second-alias', 'first-inference-id'],
        actions,
        request,
        esClient,
        logger,
      });

      expect(result).toEqual(
        new Map([
          ['first-alias', firstEndpoint],
          ['second-alias', secondEndpoint],
          ['first-inference-id', firstEndpoint],
        ])
      );
      expect(getConnectorListMock).toHaveBeenCalledTimes(1);
      expect(actions.getActionsClientWithRequest).toHaveBeenCalledTimes(1);
      expect(actionsClient.getAll).toHaveBeenCalledTimes(1);
    });

    it('does not list stack connectors when every id matches directly', async () => {
      const endpoint = createMockInferenceConnector({ connectorId });
      getConnectorListMock.mockResolvedValue([endpoint]);
      const actionsClient = await actions.getActionsClientWithRequest(request);
      (actions.getActionsClientWithRequest as jest.Mock).mockClear();
      const result = await getConnectorsByIds({
        connectorIds: [connectorId],
        actions,
        request,
        esClient,
        logger,
      });

      expect(result).toEqual(new Map([[connectorId, endpoint]]));
      expect(actions.getActionsClientWithRequest).not.toHaveBeenCalled();
      expect(actionsClient.getAll).not.toHaveBeenCalled();
    });

    it('leaves out ids that are neither a connector nor an alias', async () => {
      const endpoint = createMockInferenceConnector({ connectorId });
      getConnectorListMock.mockResolvedValue([endpoint]);
      const actionsClient = await actions.getActionsClientWithRequest(request);
      (actionsClient.getAll as jest.Mock).mockResolvedValue([]);

      const result = await getConnectorsByIds({
        connectorIds: [connectorId, 'missing-id'],
        actions,
        request,
        esClient,
        logger,
      });

      expect(result).toEqual(new Map([[connectorId, endpoint]]));
    });

    it('does not list connectors when no ids are requested', async () => {
      const result = await getConnectorsByIds({
        connectorIds: [],
        actions,
        request,
        esClient,
        logger,
      });

      expect(result).toEqual(new Map());
      expect(getConnectorListMock).not.toHaveBeenCalled();
    });
  });
});
