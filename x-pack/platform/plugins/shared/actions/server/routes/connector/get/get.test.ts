/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Type } from '@kbn/config-schema';
import type { RouteValidatorRequestAndResponses } from '@kbn/core-http-server';
import { getConnectorRoute } from './get';
import { httpServiceMock } from '@kbn/core/server/mocks';
import { licenseStateMock } from '../../../lib/license_state.mock';
import { mockHandlerArguments } from '../../_mock_handler_arguments';
import { actionsClientMock } from '../../../actions_client/actions_client.mock';
import { verifyAccessAndContext } from '../../verify_access_and_context';
import { createMockConnector } from '../../../application/connector/mocks';
import { actionsConfigMock } from '../../../actions_config.mock';

const actionsConfigUtils = (inboundEventsFeatureEnabled = false, catalogEnabled = false) => {
  const utils = actionsConfigMock.create();
  utils.isInboundEventsEnabled.mockReturnValue(inboundEventsFeatureEnabled);
  utils.isCatalogEnabled.mockReturnValue(catalogEnabled);
  return utils;
};

jest.mock('../../verify_access_and_context', () => ({
  verifyAccessAndContext: jest.fn(),
}));

const getRegisteredResponseSchema = (catalogEnabled: boolean): Type<unknown> => {
  const licenseState = licenseStateMock.create();
  const router = httpServiceMock.createRouter();
  getConnectorRoute(router, licenseState, actionsConfigUtils(false, catalogEnabled));
  const [config] = router.get.mock.calls[0];

  const { response } = (
    config.validate as () => RouteValidatorRequestAndResponses<unknown, unknown, unknown>
  )();
  return (response?.[200].body as () => Type<unknown>)();
};

beforeEach(() => {
  jest.resetAllMocks();
  (verifyAccessAndContext as jest.Mock).mockImplementation((license, handler) => handler);
});

describe('getConnectorRoute', () => {
  it('gets an action with proper parameters', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    getConnectorRoute(router, licenseState, actionsConfigUtils());

    const [config, handler] = router.get.mock.calls[0];

    expect(config.path).toMatchInlineSnapshot(`"/api/actions/connector/{id}"`);

    const getResult = createMockConnector({
      id: '1',
      actionTypeId: '2',
      name: 'action name',
      isMissingSecrets: false,
      authMode: 'per-user',
    });

    const actionsClient = actionsClientMock.create();
    actionsClient.get.mockResolvedValueOnce(getResult);

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: { id: '1' },
      },
      ['ok']
    );

    expect(await handler(context, req, res)).toMatchInlineSnapshot(`
      Object {
        "body": Object {
          "auth_mode": "per-user",
          "config": Object {},
          "connector_type_id": "2",
          "id": "1",
          "is_connector_type_deprecated": false,
          "is_deprecated": false,
          "is_missing_secrets": false,
          "is_preconfigured": false,
          "is_system_action": false,
          "name": "action name",
        },
      }
    `);

    expect(actionsClient.get).toHaveBeenCalledTimes(1);
    expect(actionsClient.get.mock.calls[0][0].id).toEqual('1');

    expect(res.ok).toHaveBeenCalledWith({
      body: {
        id: '1',
        connector_type_id: '2',
        name: 'action name',
        config: {},
        is_preconfigured: false,
        is_deprecated: false,
        is_missing_secrets: false,
        is_system_action: false,
        is_connector_type_deprecated: false,
        auth_mode: 'per-user',
      },
    });
  });

  it('ensures the license allows getting actions', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    getConnectorRoute(router, licenseState, actionsConfigUtils());

    const [, handler] = router.get.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.get.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '2',
        name: 'action name',
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: { id: '1' },
      },
      ['ok']
    );

    await handler(context, req, res);

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  it('maps isInboundEventsEnabled to is_inbound_events_enabled when the inbound events flag is on', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    getConnectorRoute(router, licenseState, actionsConfigUtils(true));
    const [, handler] = router.get.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.get.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '.inboundWebhook',
        name: 'inbound',
        isInboundEventsEnabled: true,
      })
    );

    const [context, req, res] = mockHandlerArguments({ actionsClient }, { params: { id: '1' } }, [
      'ok',
    ]);

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        is_inbound_events_enabled: true,
      }),
    });
  });

  it('omits is_inbound_events_enabled from the response when the inbound events flag is off', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    getConnectorRoute(router, licenseState, actionsConfigUtils());
    const [, handler] = router.get.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.get.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '.inboundWebhook',
        name: 'inbound',
        isInboundEventsEnabled: true,
      })
    );

    const [context, req, res] = mockHandlerArguments({ actionsClient }, { params: { id: '1' } }, [
      'ok',
    ]);

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith({
      body: expect.not.objectContaining({ is_inbound_events_enabled: expect.anything() }),
    });
  });

  it.each([
    { catalogEnabled: true, expected: { spec_version: '1.3.0' } },
    { catalogEnabled: false, expected: {} },
  ])(
    'returns spec_version only when catalog connectors are enabled (catalogEnabled: $catalogEnabled)',
    async ({ catalogEnabled, expected }) => {
      const licenseState = licenseStateMock.create();
      const router = httpServiceMock.createRouter();
      getConnectorRoute(router, licenseState, actionsConfigUtils(false, catalogEnabled));
      const [, handler] = router.get.mock.calls[0];

      const actionsClient = actionsClientMock.create();
      actionsClient.get.mockResolvedValueOnce(
        createMockConnector({
          id: '1',
          actionTypeId: '.abuseipdb',
          name: 'action name',
          specVersion: '1.3.0',
        })
      );

      const [context, req, res] = mockHandlerArguments({ actionsClient }, { params: { id: '1' } }, [
        'ok',
      ]);
      await handler(context, req, res);

      expect(res.ok).toHaveBeenCalledWith({
        body: {
          id: '1',
          connector_type_id: '.abuseipdb',
          name: 'action name',
          config: {},
          is_preconfigured: false,
          is_deprecated: false,
          is_system_action: false,
          is_connector_type_deprecated: false,
          ...expected,
        },
      });
    }
  );

  it('omits spec_version for connectors without a pinned version', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    getConnectorRoute(router, licenseState, actionsConfigUtils(false, true));
    const [, handler] = router.get.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.get.mockResolvedValueOnce(createMockConnector({ id: '1' }));

    const [context, req, res] = mockHandlerArguments({ actionsClient }, { params: { id: '1' } }, [
      'ok',
    ]);
    await handler(context, req, res);

    const [{ body }] = (res.ok as jest.Mock).mock.calls[0];
    expect(body).not.toHaveProperty('spec_version');
  });

  it.each([{ specVersion: '1.3.0' }, { specVersion: undefined }])(
    'declares spec_version in the registered 200 response schema when catalog connectors are enabled, specVersion: $specVersion',
    ({ specVersion }) => {
      const responseSchema = getRegisteredResponseSchema(true);

      expect(
        responseSchema.validate({
          id: '1',
          name: 'Versioned connector',
          connector_type_id: '.abuseipdb',
          config: {},
          is_preconfigured: false,
          is_deprecated: false,
          is_system_action: false,
          is_connector_type_deprecated: false,
          spec_version: specVersion,
        })
      ).toMatchObject({
        spec_version: specVersion,
      });
    }
  );

  it('rejects spec_version in the registered 200 response schema when catalog connectors are disabled', () => {
    const responseSchema = getRegisteredResponseSchema(false);

    expect(() =>
      responseSchema.validate({
        id: '1',
        name: 'Versioned connector',
        connector_type_id: '.abuseipdb',
        config: {},
        is_preconfigured: false,
        is_deprecated: false,
        is_system_action: false,
        is_connector_type_deprecated: false,
        spec_version: '1.0.0',
      })
    ).toThrow(
      "[spec_version]: Additional properties are not allowed ('spec_version' was unexpected)"
    );
  });

  it('ensures the license check prevents getting actions', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    (verifyAccessAndContext as jest.Mock).mockImplementation(() => async () => {
      throw new Error('OMG');
    });

    getConnectorRoute(router, licenseState, actionsConfigUtils());

    const [, handler] = router.get.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.get.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '2',
        name: 'action name',
      })
    );

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      {
        params: { id: '1' },
      },
      ['ok']
    );

    await expect(handler(context, req, res)).rejects.toMatchInlineSnapshot(`[Error: OMG]`);

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  it('maps isOutboundActionsEnabled to is_outbound_actions_enabled and hides config.outboundEnabled', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    getConnectorRoute(router, licenseState, actionsConfigUtils(true));
    const [, handler] = router.get.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.get.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '.dual',
        name: 'Datadog prod',
        config: { site: 'datadoghq.com', outboundEnabled: false },
        isOutboundActionsEnabled: false,
      })
    );

    const [context, req, res] = mockHandlerArguments({ actionsClient }, { params: { id: '1' } }, [
      'ok',
    ]);

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        is_outbound_actions_enabled: false,
        config: { site: 'datadoghq.com' },
      }),
    });
  });

  it('omits is_outbound_actions_enabled from the response when the inbound events flag is off', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    getConnectorRoute(router, licenseState, actionsConfigUtils());
    const [, handler] = router.get.mock.calls[0];

    const actionsClient = actionsClientMock.create();
    actionsClient.get.mockResolvedValueOnce(
      createMockConnector({
        id: '1',
        actionTypeId: '.dual',
        name: 'Datadog prod',
        config: { outboundEnabled: false },
        isOutboundActionsEnabled: false,
      })
    );

    const [context, req, res] = mockHandlerArguments({ actionsClient }, { params: { id: '1' } }, [
      'ok',
    ]);

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith({
      body: expect.not.objectContaining({ is_outbound_actions_enabled: expect.anything() }),
    });
    expect(res.ok).toHaveBeenCalledWith({ body: expect.objectContaining({ config: {} }) });
  });
});
