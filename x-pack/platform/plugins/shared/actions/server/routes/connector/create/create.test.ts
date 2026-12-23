/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { createConnectorRoute } from './create';
import { httpServiceMock } from '@kbn/core/server/mocks';
import { licenseStateMock } from '../../../lib/license_state.mock';
import { mockHandlerArguments } from '../../_mock_handler_arguments';
import { verifyAccessAndContext } from '../../verify_access_and_context';
import { errors as esErrors } from '@elastic/elasticsearch';
import { type DiagnosticResult } from '@elastic/elasticsearch';
import { omit } from 'lodash';
import { actionsClientMock } from '../../../actions_client/actions_client.mock';
import {
  createConnectorRequestBodySchemaV1,
  getCreateConnectorRequestBodySchemaV1,
} from '../../../../common/routes/connector/apis/create';
import { createMockConnector } from '../../../application/connector/mocks';
import { actionsConfigMock } from '../../../actions_config.mock';

jest.mock('../../verify_access_and_context', () => ({
  verifyAccessAndContext: jest.fn(),
}));

beforeEach(() => {
  jest.resetAllMocks();
  (verifyAccessAndContext as jest.Mock).mockImplementation((license, handler) => handler);
});

const setupRoute = ({ inboundEventsFeatureEnabled = false, catalogEnabled = false } = {}) => {
  const licenseState = licenseStateMock.create();
  const router = httpServiceMock.createRouter();
  const actionsConfigUtils = actionsConfigMock.create();
  actionsConfigUtils.isInboundEventsEnabled.mockReturnValue(inboundEventsFeatureEnabled);
  actionsConfigUtils.isCatalogEnabled.mockReturnValue(catalogEnabled);
  createConnectorRoute(router, licenseState, actionsConfigUtils);
  const [config, handler] = router.post.mock.calls[0];
  return { licenseState, router, config, handler };
};

describe('createConnectorRoute', () => {
  it('creates an action with proper parameters', async () => {
    const { config, handler } = setupRoute();

    expect(config.path).toMatchInlineSnapshot(`"/api/actions/connector/{id?}"`);

    const createResult = createMockConnector({
      id: '1',
      name: 'My name',
      actionTypeId: 'abc',
      config: { foo: true },
    });

    const createApiResult = {
      ...omit(createResult, [
        'actionTypeId',
        'isPreconfigured',
        'isDeprecated',
        'isMissingSecrets',
        'isSystemAction',
        'isConnectorTypeDeprecated',
      ]),
      connector_type_id: createResult.actionTypeId,
      is_preconfigured: createResult.isPreconfigured,
      is_deprecated: createResult.isDeprecated,
      is_missing_secrets: createResult.isMissingSecrets,
      is_system_action: createResult.isSystemAction,
      is_connector_type_deprecated: createResult.isConnectorTypeDeprecated,
    };

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(createResult);

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        body: {
          name: 'My name',
          connector_type_id: 'abc',
          config: { foo: true },
          secrets: {},
        },
      },
      ['ok']
    );

    expect(await handler(context, req, res)).toEqual({ body: createApiResult });

    expect(actionsClient.create).toHaveBeenCalledTimes(1);
    expect(actionsClient.create.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Object {
          "action": Object {
            "actionTypeId": "abc",
            "config": Object {
              "foo": true,
            },
            "name": "My name",
            "secrets": Object {},
          },
          "options": undefined,
        },
      ]
    `);

    expect(res.ok).toHaveBeenCalledWith({
      body: createApiResult,
    });
  });

  it.each(['1', '1.3.0'])(
    'forwards spec_version %s and returns the exact version from the application',
    async (specVersion) => {
      const { handler } = setupRoute({ catalogEnabled: true });
      const actionsClient = actionsClientMock.create();
      actionsClient.create.mockResolvedValueOnce(createMockConnector({ specVersion: '1.3.0' }));

      const body = createConnectorRequestBodySchemaV1.validate({
        name: 'Versioned connector',
        connector_type_id: '.test-connector-type',
        config: {},
        secrets: {},
        spec_version: specVersion,
      });
      const [context, req, res] = mockHandlerArguments(
        { actionsClient, isCatalogFeatureFlagEnabled: jest.fn().mockReturnValue(true) },
        { body, params: { id: 'custom-id' } },
        ['ok']
      );

      await handler(context, req, res);

      expect(actionsClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: {
            actionTypeId: '.test-connector-type',
            name: 'Versioned connector',
            config: {},
            secrets: {},
            specVersion,
          },
        })
      );
      expect(res.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({ spec_version: '1.3.0' }),
      });
    }
  );

  it('sets a default spec_version when it is not sent and catalog connectors are enabled', async () => {
    const { handler } = setupRoute({ catalogEnabled: true });
    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(createMockConnector({ specVersion: '1.3.0' }));
    const body = createConnectorRequestBodySchemaV1.validate({
      name: 'Versioned connector',
      connector_type_id: '.test-connector-type',
      config: {},
      secrets: {},
    });
    const [context, req, res] = mockHandlerArguments(
      { actionsClient, isCatalogFeatureFlagEnabled: jest.fn().mockReturnValue(true) },
      { body },
      ['ok']
    );

    await handler(context, req, res);

    expect(actionsClient.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: {
          actionTypeId: '.test-connector-type',
          name: 'Versioned connector',
          config: {},
          secrets: {},
        },
        options: undefined,
      })
    );
    expect(res.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({ spec_version: '1.3.0' }),
    });
  });

  it('rejects a spec_version past the max length', () => {
    expect(() =>
      createConnectorRequestBodySchemaV1.validate({
        name: 'Versioned connector',
        connector_type_id: '.test-connector-type',
        config: {},
        secrets: {},
        spec_version: '1'.repeat(17),
      })
    ).toThrow('[spec_version]: value has length [17] but it must have a maximum length of [16].');
  });

  it('Returns error message to kibana on error', async () => {
    const { config, handler } = setupRoute();
    expect(config.path).toMatchInlineSnapshot(`"/api/actions/connector/{id?}"`);

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockRejectedValueOnce(
      new esErrors.ResponseError({
        statusCode: 400,
        body: {
          error: {
            type: 'Bad request',
            reason: 'error_reason',
          },
        },
        warnings: [],
        headers: {},
        meta: {} as DiagnosticResult['meta'],
      })
    );
    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        body: {
          name: 'My name',
          connector_type_id: 'abc',
          config: { foo: true },
          secrets: {},
        },
      },
      ['customError', 'forbidden', 'badRequest', 'notFound']
    );

    expect(await handler(context, req, res)).toEqual({ body: { message: 'Bad request' } });
    expect(actionsClient.create).toHaveBeenCalledTimes(1);
    expect(actionsClient.create.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Object {
          "action": Object {
            "actionTypeId": "abc",
            "config": Object {
              "foo": true,
            },
            "name": "My name",
            "secrets": Object {},
          },
          "options": undefined,
        },
      ]
    `);
  });

  it('ensures the license allows creating actions', async () => {
    const { licenseState, handler } = setupRoute();

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        name: 'My name',
        actionTypeId: 'abc',
        config: { foo: true },
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        body: {
          name: 'My name',
          connector_type_id: 'abc',
          config: { foo: true },
          secrets: {},
        },
      }
    );

    await handler(context, req, res);

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  it('ensures the license check prevents creating actions', async () => {
    (verifyAccessAndContext as jest.Mock).mockImplementation(() => async () => {
      throw new Error('OMG');
    });

    const { handler } = setupRoute();

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        name: 'My name',
        actionTypeId: 'abc',
        config: { foo: true },
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        body: {
          name: 'My name',
          connector_type_id: 'abc',
          config: { foo: true },
          secrets: {},
        },
      }
    );

    await expect(handler(context, req, res)).rejects.toMatchInlineSnapshot(`[Error: OMG]`);
  });

  it('forwards is_inbound_events_enabled when the inbound events flag is on', async () => {
    const { handler } = setupRoute({ inboundEventsFeatureEnabled: true });

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        name: 'Datadog prod',
        actionTypeId: '.dual',
        isInboundEventsEnabled: true,
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        body: {
          name: 'Datadog prod',
          connector_type_id: '.dual',
          config: {},
          secrets: {},
          is_inbound_events_enabled: true,
        },
      },
      ['ok']
    );

    await handler(context, req, res);

    expect(actionsClient.create).toHaveBeenCalledWith({
      action: expect.objectContaining({ isInboundEventsEnabled: true }),
      options: undefined,
    });
    expect(res.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({ is_inbound_events_enabled: true }),
    });
  });

  it('rejects is_inbound_events_enabled as unknown when the inbound events flag is off', () => {
    expect(() =>
      getCreateConnectorRequestBodySchemaV1(false, false).validate({
        name: 'Datadog prod',
        connector_type_id: '.dual',
        config: {},
        secrets: {},
        is_inbound_events_enabled: true,
      })
    ).toThrow(
      /\[is_inbound_events_enabled\]: Additional properties are not allowed \('is_inbound_events_enabled' was unexpected\)/
    );
  });

  it('omits is_inbound_events_enabled from the response when the inbound events flag is off', async () => {
    const { handler } = setupRoute();

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        name: 'Datadog prod',
        actionTypeId: '.dual',
        isInboundEventsEnabled: true,
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        body: {
          name: 'Datadog prod',
          connector_type_id: '.dual',
          config: {},
          secrets: {},
        },
      },
      ['ok']
    );

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith({
      body: expect.not.objectContaining({ is_inbound_events_enabled: expect.anything() }),
    });
  });

  it('maps is_outbound_actions_enabled in and out and hides config.outboundEnabled', async () => {
    const { handler } = setupRoute({ inboundEventsFeatureEnabled: true });

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        name: 'Datadog prod',
        actionTypeId: '.dual',
        config: { site: 'datadoghq.com', outboundEnabled: false },
        isInboundEventsEnabled: true,
        isOutboundActionsEnabled: false,
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        body: {
          name: 'Datadog prod',
          connector_type_id: '.dual',
          config: {},
          secrets: {},
          is_inbound_events_enabled: true,
          is_outbound_actions_enabled: false,
        },
      },
      ['ok']
    );

    await handler(context, req, res);

    expect(actionsClient.create).toHaveBeenCalledWith({
      action: expect.objectContaining({ isOutboundActionsEnabled: false }),
      options: undefined,
    });
    expect(res.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        is_outbound_actions_enabled: false,
        config: { site: 'datadoghq.com' },
      }),
    });
  });

  it('does not forward an omitted is_outbound_actions_enabled', async () => {
    const { handler } = setupRoute({ inboundEventsFeatureEnabled: true });

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(
      createMockConnector({ id: '1', name: 'Datadog prod', actionTypeId: '.dual' })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { body: { name: 'Datadog prod', connector_type_id: '.dual', config: {}, secrets: {} } },
      ['ok']
    );

    await handler(context, req, res);

    expect(actionsClient.create).toHaveBeenCalledWith({
      action: expect.not.objectContaining({ isOutboundActionsEnabled: expect.anything() }),
      options: undefined,
    });
  });

  it('rejects is_outbound_actions_enabled as unknown when the inbound events flag is off', () => {
    expect(() =>
      getCreateConnectorRequestBodySchemaV1(false, false).validate({
        name: 'Datadog prod',
        connector_type_id: '.dual',
        config: {},
        secrets: {},
        is_outbound_actions_enabled: false,
      })
    ).toThrow(
      /\[is_outbound_actions_enabled\]: Additional properties are not allowed \('is_outbound_actions_enabled' was unexpected\)/
    );
  });

  it('omits is_outbound_actions_enabled from the response when the inbound events flag is off', async () => {
    const { handler } = setupRoute();

    const actionsClient = actionsClientMock.create();
    actionsClient.create.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        name: 'Datadog prod',
        actionTypeId: '.dual',
        config: { outboundEnabled: false },
        isOutboundActionsEnabled: false,
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { body: { name: 'Datadog prod', connector_type_id: '.dual', config: {}, secrets: {} } },
      ['ok']
    );

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith({
      body: expect.not.objectContaining({ is_outbound_actions_enabled: expect.anything() }),
    });
    expect(res.ok).toHaveBeenCalledWith({ body: expect.objectContaining({ config: {} }) });
  });

  test('validates body to prevent empty strings', async () => {
    const body = {
      name: 'My name',
      connector_type_id: 'abc',
      config: { foo: ' ' },
      secrets: {},
    };
    expect(() =>
      createConnectorRequestBodySchemaV1.validate(body)
    ).toThrowErrorMatchingInlineSnapshot(`"[config.foo]: value '' is not valid"`);
  });

  test('rejects names and config keys past the max length', () => {
    expect(() =>
      createConnectorRequestBodySchemaV1.validate({
        name: 'a'.repeat(1025),
        connector_type_id: '.webhook',
        config: {},
        secrets: {},
      })
    ).toThrow(/maximum length/);
    expect(() =>
      createConnectorRequestBodySchemaV1.validate({
        name: 'ok',
        connector_type_id: 'a'.repeat(65),
        config: {},
        secrets: {},
      })
    ).toThrow(/maximum length/);
    expect(() =>
      createConnectorRequestBodySchemaV1.validate({
        name: 'ok',
        connector_type_id: '.webhook',
        config: { ['a'.repeat(1025)]: 'value' },
        secrets: {},
      })
    ).toThrow(/maximum length/);
  });

  it('rejects create when OAuth URLs fail allowedHosts validation (validation error)', async () => {
    const { handler } = setupRoute();

    const actionsClient = actionsClientMock.create();
    const validationMessage =
      'error validating connector type secrets: target url "https://not-allowed.example.com/token" is not added to the Kibana config xpack.actions.allowedHosts';
    actionsClient.create.mockRejectedValueOnce(Boom.badRequest(validationMessage));

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        body: {
          name: 'OAuth connector',
          connector_type_id: '.google_drive',
          config: {},
          secrets: {
            authType: 'oauth_authorization_code',
            authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
            tokenUrl: 'https://not-allowed.example.com/token',
            clientId: 'client-id',
            clientSecret: 'client-secret',
          },
        },
      },
      ['customError', 'forbidden', 'badRequest', 'notFound']
    );

    await expect(handler(context, req, res)).rejects.toEqual(
      expect.objectContaining({
        output: expect.objectContaining({
          statusCode: 400,
          payload: expect.objectContaining({
            message: validationMessage,
          }),
        }),
      })
    );
  });
});
