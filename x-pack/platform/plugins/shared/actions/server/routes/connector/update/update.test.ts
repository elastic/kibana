/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { updateConnectorRoute } from './update';
import { httpServiceMock } from '@kbn/core/server/mocks';
import { licenseStateMock } from '../../../lib/license_state.mock';
import { mockHandlerArguments } from '../../_mock_handler_arguments';
import { actionsClientMock } from '../../../actions_client/actions_client.mock';
import { verifyAccessAndContext } from '../../verify_access_and_context';
import {
  getUpdateConnectorBodySchema,
  updateConnectorBodySchema,
  updateConnectorParamsSchema,
} from '../../../../common/routes/connector/apis/update';
import { createMockConnector } from '../../../application/connector/mocks';
import { actionsConfigMock } from '../../../actions_config.mock';
import Boom from '@hapi/boom';
import type { Type } from '@kbn/config-schema';

const actionsConfigUtils = ({
  inboundEventsFeatureEnabled = false,
  catalogEnabled = false,
}: {
  inboundEventsFeatureEnabled?: boolean;
  catalogEnabled?: boolean;
} = {}) => {
  const utils = actionsConfigMock.create();
  utils.isInboundEventsEnabled.mockReturnValue(inboundEventsFeatureEnabled);
  utils.isCatalogEnabled.mockReturnValue(catalogEnabled);
  return utils;
};

jest.mock('../../verify_access_and_context', () => ({
  verifyAccessAndContext: jest.fn(),
}));

beforeEach(() => {
  jest.resetAllMocks();
  (verifyAccessAndContext as jest.Mock).mockImplementation((license, handler) => handler);
});

describe('updateConnectorRoute', () => {
  it('updates an action with proper parameters', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    updateConnectorRoute(router, licenseState, actionsConfigUtils());

    const [config, handler] = router.put.mock.calls[0];

    expect(config.path).toMatchInlineSnapshot(`"/api/actions/connector/{id}"`);

    const updateResult = createMockConnector({
      id: '1',
      actionTypeId: 'my-action-type-id',
      name: 'My name',
      config: { foo: true },
    });

    const actionsClient = actionsClientMock.create();
    actionsClient.update.mockResolvedValueOnce(updateResult);

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: {
          id: '1',
        },
        body: {
          name: 'My name',
          config: { foo: true },
          secrets: { key: 'i8oh34yf9783y39' },
        },
      },
      ['ok']
    );

    expect(await handler(context, req, res)).toEqual({
      body: {
        id: '1',
        connector_type_id: 'my-action-type-id',
        name: 'My name',
        config: { foo: true },
        is_preconfigured: false,
        is_deprecated: false,
        is_system_action: false,
        is_connector_type_deprecated: false,
      },
    });

    expect(actionsClient.update).toHaveBeenCalledTimes(1);
    expect(actionsClient.update.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        Object {
          "action": Object {
            "config": Object {
              "foo": true,
            },
            "name": "My name",
            "secrets": Object {
              "key": "i8oh34yf9783y39",
            },
            "specVersion": undefined,
          },
          "id": "1",
        },
      ]
    `);

    expect(res.ok).toHaveBeenCalled();
  });

  it.each(['1', '1.3.0'])(
    'forwards spec_version %s and returns the exact version from the application',
    async (specVersion) => {
      const licenseState = licenseStateMock.create();
      const router = httpServiceMock.createRouter();
      updateConnectorRoute(router, licenseState, actionsConfigUtils({ catalogEnabled: true }));
      const [, handler] = router.put.mock.calls[0];
      const actionsClient = actionsClientMock.create();
      actionsClient.update.mockResolvedValueOnce(createMockConnector({ specVersion: '1.3.0' }));

      const body = updateConnectorBodySchema.validate({
        name: 'Versioned connector',
        config: {},
        secrets: {},
        spec_version: specVersion,
      });
      const [context, req, res] = mockHandlerArguments(
        { actionsClient, isCatalogFeatureFlagEnabled: jest.fn().mockReturnValue(true) },
        { body, params: { id: '1' } },
        ['ok']
      );

      await handler(context, req, res);

      expect(actionsClient.update).toHaveBeenCalledWith({
        id: '1',
        action: {
          name: 'Versioned connector',
          config: {},
          secrets: {},
          specVersion,
        },
      });
      expect(res.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({ spec_version: '1.3.0' }),
      });
    }
  );

  it('forwards omitted config and secrets as empty objects alongside spec_version', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    updateConnectorRoute(router, licenseState, actionsConfigUtils({ catalogEnabled: true }));
    const [, handler] = router.put.mock.calls[0];
    const actionsClient = actionsClientMock.create();
    actionsClient.update.mockResolvedValueOnce(createMockConnector({ specVersion: '2.0.0' }));

    const body = updateConnectorBodySchema.validate({
      name: 'Versioned connector',
      spec_version: '2',
    });
    const [context, req, res] = mockHandlerArguments(
      { actionsClient, isCatalogFeatureFlagEnabled: jest.fn().mockReturnValue(true) },
      { body, params: { id: '1' } },
      ['ok']
    );

    await handler(context, req, res);

    expect(actionsClient.update).toHaveBeenCalledWith({
      id: '1',
      action: { name: 'Versioned connector', config: {}, secrets: {}, specVersion: '2' },
    });
  });

  it('rejects spec_version when the connector catalog is disabled', () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    updateConnectorRoute(router, licenseState, actionsConfigUtils({ catalogEnabled: false }));

    const [config] = router.put.mock.calls[0];
    const validateConfig = config.validate as { request?: { body?: Type<unknown> } };

    expect(config.validate).toBeDefined();
    expect(validateConfig.request?.body).toBeDefined();
    expect(() =>
      validateConfig.request?.body!.validate({
        name: 'Versioned connector',
        config: {},
        secrets: {},
        spec_version: '1.0.0',
      })
    ).toThrow(
      "[spec_version]: Additional properties are not allowed ('spec_version' was unexpected)"
    );
  });

  it('rejects a spec_version past the max length', () => {
    expect(() =>
      updateConnectorBodySchema.validate({
        name: 'Versioned connector',
        config: {},
        secrets: {},
        spec_version: '1'.repeat(33),
      })
    ).toThrow(/maximum length/);
  });

  it('forwards is_inbound_events_enabled when the inbound events flag is on', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    updateConnectorRoute(
      router,
      licenseState,
      actionsConfigUtils({ inboundEventsFeatureEnabled: true })
    );
    const [, handler] = router.put.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.update.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '.dual',
        name: 'Datadog prod',
        isInboundEventsEnabled: true,
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: { id: '1' },
        body: {
          name: 'Datadog prod',
          config: {},
          secrets: {},
          is_inbound_events_enabled: true,
        },
      },
      ['ok']
    );

    await handler(context, req, res);

    expect(actionsClient.update).toHaveBeenCalledWith({
      id: '1',
      action: expect.objectContaining({ isInboundEventsEnabled: true }),
    });
    expect(res.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({ is_inbound_events_enabled: true }),
    });
  });

  it('rejects is_inbound_events_enabled as unknown when the inbound events flag is off', () => {
    expect(() =>
      getUpdateConnectorBodySchema(false, false).validate({
        name: 'Datadog prod',
        config: {},
        secrets: {},
        is_inbound_events_enabled: true,
      })
    ).toThrow(
      /\[is_inbound_events_enabled\]: Additional properties are not allowed \('is_inbound_events_enabled' was unexpected\)/
    );
  });

  it('omits is_inbound_events_enabled from the response when the inbound events flag is off', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    updateConnectorRoute(
      router,
      licenseState,
      actionsConfigUtils({ inboundEventsFeatureEnabled: false })
    );
    const [, handler] = router.put.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.update.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '.dual',
        name: 'Datadog prod',
        isInboundEventsEnabled: true,
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: { id: '1' },
        body: {
          name: 'Datadog prod',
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
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    updateConnectorRoute(
      router,
      licenseState,
      actionsConfigUtils({ inboundEventsFeatureEnabled: true })
    );
    const [, handler] = router.put.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.update.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '.dual',
        name: 'Datadog prod',
        config: { outboundEnabled: false },
        isOutboundActionsEnabled: false,
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: { id: '1' },
        body: {
          name: 'Datadog prod',
          config: {},
          secrets: {},
          is_outbound_actions_enabled: false,
        },
      },
      ['ok']
    );

    await handler(context, req, res);

    expect(actionsClient.update).toHaveBeenCalledWith({
      id: '1',
      action: expect.objectContaining({ isOutboundActionsEnabled: false }),
    });
    expect(res.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({ is_outbound_actions_enabled: false, config: {} }),
    });
  });

  it('does not forward an omitted is_outbound_actions_enabled', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    updateConnectorRoute(
      router,
      licenseState,
      actionsConfigUtils({ inboundEventsFeatureEnabled: true })
    );
    const [, handler] = router.put.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.update.mockResolvedValueOnce(
      createMockConnector({ id: '1', actionTypeId: '.dual', name: 'Datadog prod' })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: '1' }, body: { name: 'Datadog prod', config: {}, secrets: {} } },
      ['ok']
    );

    await handler(context, req, res);

    expect(actionsClient.update).toHaveBeenCalledWith({
      id: '1',
      action: expect.not.objectContaining({ isOutboundActionsEnabled: expect.anything() }),
    });
  });

  it('rejects is_outbound_actions_enabled as unknown when the inbound events flag is off', () => {
    expect(() =>
      getUpdateConnectorBodySchema(false, false).validate({
        name: 'Datadog prod',
        config: {},
        secrets: {},
        is_outbound_actions_enabled: false,
      })
    ).toThrow(
      /\[is_outbound_actions_enabled\]: Additional properties are not allowed \('is_outbound_actions_enabled' was unexpected\)/
    );
  });

  it('ensures the license allows deleting actions', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    updateConnectorRoute(router, licenseState, actionsConfigUtils());

    const [, handler] = router.put.mock.calls[0];

    const updateResult = createMockConnector({
      id: '1',
      actionTypeId: 'my-action-type-id',
      name: 'My name',
      config: { foo: true },
    });

    const actionsClient = actionsClientMock.create();
    actionsClient.update.mockResolvedValueOnce(updateResult);

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: {
          id: '1',
        },
        body: {
          name: 'My name',
          config: { foo: true },
          secrets: { key: 'i8oh34yf9783y39' },
        },
      },
      ['ok']
    );

    await handler(context, req, res);

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  it('ensures the license check prevents deleting actions', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    (verifyAccessAndContext as jest.Mock).mockImplementation(() => async () => {
      throw new Error('OMG');
    });

    updateConnectorRoute(router, licenseState, actionsConfigUtils());

    const [, handler] = router.put.mock.calls[0];

    const updateResult = createMockConnector({
      id: '1',
      actionTypeId: 'my-action-type-id',
      name: 'My name',
      config: { foo: true },
    });

    const actionsClient = actionsClientMock.create();
    actionsClient.update.mockResolvedValueOnce(updateResult);

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: {
          id: '1',
        },
        body: {
          name: 'My name',
          config: { foo: true },
          secrets: { key: 'i8oh34yf9783y39' },
        },
      },
      ['ok']
    );

    await expect(handler(context, req, res)).rejects.toMatchInlineSnapshot(`[Error: OMG]`);

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  test('validates body to prevent empty strings', async () => {
    const body = {
      name: ' ',
      config: { foo: true },
      secrets: { key: 'i8oh34yf9783y39' },
    };
    expect(() => updateConnectorBodySchema.validate(body)).toThrowErrorMatchingInlineSnapshot(
      `"[name]: value '' is not valid"`
    );
  });

  test('rejects names, ids, and config keys past the max length', () => {
    expect(() =>
      updateConnectorBodySchema.validate({
        name: 'a'.repeat(1025),
        config: {},
        secrets: {},
      })
    ).toThrow(/maximum length/);
    expect(() =>
      updateConnectorBodySchema.validate({
        name: 'ok',
        config: { ['a'.repeat(1025)]: true },
        secrets: {},
      })
    ).toThrow(/maximum length/);
    expect(() => updateConnectorParamsSchema.validate({ id: 'a'.repeat(37) })).toThrow(
      /maximum length/
    );
  });

  it('rejects update when OAuth URLs fail allowedHosts validation (validation error)', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    updateConnectorRoute(router, licenseState, actionsConfigUtils());
    const [, handler] = router.put.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    const validationMessage =
      'error validating connector type secrets: target url "https://not-allowed.example.com/token" is not added to the Kibana config xpack.actions.allowedHosts';
    actionsClient.update.mockRejectedValueOnce(Boom.badRequest(validationMessage));

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: {
          id: '1',
        },
        body: {
          name: 'OAuth connector',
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
