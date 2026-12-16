/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionConnectorWithoutId } from '../../../types';
import { httpServiceMock } from '@kbn/core/public/mocks';
import { updateActionConnector } from '.';
import { createMockActionConnector } from '@kbn/alerts-ui-shared/src/common/test_utils/connector.mock';
import { parseRequestBody } from '../request_body_test_utils';

const http = httpServiceMock.createStartContract();

beforeEach(() => jest.resetAllMocks());

const requestBody = () => parseRequestBody(http.put.mock.calls[0]);

describe('updateActionConnector', () => {
  test('should call the update API', async () => {
    const id = '12/3';
    const apiResponse = {
      connector_type_id: 'te/st',
      is_preconfigured: false,
      is_deprecated: false,
      is_missing_secrets: false,
      is_system_action: false,
      is_connector_type_deprecated: false,
      name: 'My test',
      config: {},
      secrets: {},
      id,
    };
    http.put.mockResolvedValueOnce(apiResponse);

    const connector: ActionConnectorWithoutId<{}, {}> = createMockActionConnector({
      actionTypeId: 'te/st',
      name: 'My test',
      config: {},
      secrets: {},
      isMissingSecrets: false,
    });
    const resolvedValue = { ...connector, id };

    const result = await updateActionConnector({ http, connector, id });
    expect(result).toEqual(resolvedValue);
    expect(http.put.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "/api/actions/connector/12%2F3",
        Object {
          "body": "{\\"name\\":\\"My test\\",\\"config\\":{},\\"secrets\\":{}}",
        },
      ]
    `);
  });

  test('maps spec_version on the update request and response', async () => {
    http.put.mockResolvedValueOnce({
      id: '123',
      name: 'My test',
      connector_type_id: 'test',
      config: {},
      spec_version: '1.3',
    });

    const result = await updateActionConnector({
      http,
      id: '123',
      connector: { name: 'My test', config: {}, secrets: {}, specVersion: '1.3' },
    });

    expect(http.put).toHaveBeenCalledWith('/api/actions/connector/123', {
      body: JSON.stringify({ name: 'My test', config: {}, secrets: {}, spec_version: '1.3' }),
    });
    expect(result.specVersion).toBe('1.3');
    expect(result).not.toHaveProperty('spec_version');
  });

  test('should map auth_mode from the API response to authMode', async () => {
    const id = '123';
    const apiResponse = {
      connector_type_id: 'test',
      is_preconfigured: false,
      is_deprecated: false,
      is_system_action: false,
      is_connector_type_deprecated: false,
      name: 'My test',
      config: {},
      secrets: {},
      id,
      auth_mode: 'shared',
    };
    http.put.mockResolvedValueOnce(apiResponse);

    const connector: ActionConnectorWithoutId<{}, {}> = createMockActionConnector({
      actionTypeId: 'test',
      name: 'My test',
      config: {},
      secrets: {},
    });

    const result = await updateActionConnector({ http, connector, id });
    expect(result).toMatchObject({ authMode: 'shared' });
  });

  test('should map is_inbound_events_enabled on the request and response', async () => {
    const id = '123';
    const apiResponse = {
      connector_type_id: '.dual',
      is_preconfigured: false,
      is_deprecated: false,
      is_system_action: false,
      is_connector_type_deprecated: false,
      name: 'My dual',
      config: {},
      secrets: {},
      id,
      is_inbound_events_enabled: false,
    };
    http.put.mockResolvedValueOnce(apiResponse);

    const connector: ActionConnectorWithoutId<{}, {}> = createMockActionConnector({
      actionTypeId: '.dual',
      name: 'My dual',
      config: {},
      secrets: {},
      isInboundEventsEnabled: false,
    });

    const result = await updateActionConnector({ http, connector, id });
    expect(result).toMatchObject({ isInboundEventsEnabled: false });
    expect(http.put.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "/api/actions/connector/123",
        Object {
          "body": "{\\"name\\":\\"My dual\\",\\"config\\":{},\\"secrets\\":{},\\"is_inbound_events_enabled\\":false}",
        },
      ]
    `);
  });

  test('maps is_outbound_actions_enabled on the request and response', async () => {
    http.put.mockResolvedValueOnce({
      connector_type_id: '.dual',
      name: 'My dual',
      config: {},
      id: '123',
      is_outbound_actions_enabled: false,
    });

    const result = await updateActionConnector({
      http,
      id: '123',
      connector: {
        name: 'My dual',
        config: {},
        secrets: {},
        isOutboundActionsEnabled: false,
      },
    });

    expect(result).toMatchObject({ isOutboundActionsEnabled: false });
    expect(result).not.toHaveProperty('is_outbound_actions_enabled');
    expect(http.put).toHaveBeenCalledWith('/api/actions/connector/123', {
      body: JSON.stringify({
        name: 'My dual',
        config: {},
        secrets: {},
        is_outbound_actions_enabled: false,
      }),
    });
  });

  test('sends saved config and no secrets when outbound is off', async () => {
    http.put.mockResolvedValueOnce({
      connector_type_id: '.dual',
      name: 'My dual',
      config: { site: 'datadoghq.com' },
      id: '123',
      is_outbound_actions_enabled: false,
    });

    await updateActionConnector({
      http,
      id: '123',
      connector: {
        name: 'My dual',
        config: { site: 'datadoghq.com' },
        secrets: {},
        isOutboundActionsEnabled: false,
      },
    });

    const body = requestBody();
    expect(body.config).toEqual({ site: 'datadoghq.com' });
    expect(body.secrets).toEqual({});
  });

  test('leaves is_outbound_actions_enabled out of the request when it is undefined', async () => {
    http.put.mockResolvedValueOnce({
      connector_type_id: 'test',
      name: 'My test',
      config: {},
      id: '123',
    });

    const result = await updateActionConnector({
      http,
      id: '123',
      connector: { name: 'My test', config: {}, secrets: {} },
    });

    expect(requestBody()).not.toHaveProperty('is_outbound_actions_enabled');
    expect(result).not.toHaveProperty('isOutboundActionsEnabled');
  });
});
