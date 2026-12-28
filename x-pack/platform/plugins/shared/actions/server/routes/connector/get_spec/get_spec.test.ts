/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { httpServiceMock } from '@kbn/core/server/mocks';
import { licenseStateMock } from '../../../lib/license_state.mock';
import { mockHandlerArguments } from '../../_mock_handler_arguments';
import { verifyAccessAndContext } from '../../verify_access_and_context';
import { getConnectorSpecRoute } from './get_spec';
import type { ActionsConfigurationUtilities } from '../../../actions_config';
import { DEFAULT_ACTION_ROUTE_SECURITY } from '../../constants';
import { actionsClientMock } from '../../../mocks';
import { getConnectorSpecQuerySchemaV1 } from '../../../../common/routes/connector/apis/get_spec';
import { CONNECTOR_SPEC_VERSION_MAX_LENGTH } from '../../../../common';
import type { GetConnectorSpecResponseV1 } from '../../../../common/routes/connector/response';
import type { Type } from '@kbn/config-schema';
import type { CloudSetup } from '@kbn/cloud-plugin/server';

jest.mock('../../verify_access_and_context', () => ({
  verifyAccessAndContext: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  (verifyAccessAndContext as jest.Mock).mockImplementation((license, handler) => handler);
});

const createActionsConfigUtilsMock = (
  overrides: Partial<{
    pfxEnabled: boolean;
    earsEnabled: boolean;
    catalogEnabled: boolean;
    awsIdentityFederationTemplateUrl: string;
  }> = {}
): ActionsConfigurationUtilities =>
  ({
    getWebhookSettings: jest.fn(() => ({
      ssl: { pfx: { enabled: overrides.pfxEnabled ?? true } },
    })),
    isEarsEnabled: jest.fn(() => overrides.earsEnabled ?? false),
    isCatalogEnabled: jest.fn(() => overrides.catalogEnabled ?? false),
    getAwsIdentityFederationCloudFormationTemplateUrl: jest.fn(
      () => overrides.awsIdentityFederationTemplateUrl
    ),
  }) as unknown as ActionsConfigurationUtilities;

// Without a cloud plugin there is no Workload Identity Issuer, so the auth type is off.
const awsIdentityFederationDisabled = { awsIdentityFederation: { enabled: false } };

const createConnectorSpecResponseBody = (
  includeSpecVersion: boolean
): GetConnectorSpecResponseV1 => ({
  metadata: {
    id: 'test-connector',
    display_name: 'Test Connector',
    description: 'A test connector',
    minimum_license: 'basic',
    supported_feature_ids: ['alerting'],
    ...(includeSpecVersion && { spec_version: '1.3' }),
  },
  schema: {},
  is_testable: true,
  actions: [],
});

describe('getConnectorSpecRoute', () => {
  it('registers the route with correct path', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    getConnectorSpecRoute(router, licenseState, createActionsConfigUtilsMock());

    expect(router.get).toHaveBeenCalledTimes(1);
    const [config] = router.get.mock.calls[0];
    expect(config.path).toBe('/internal/actions/connector_types/{id}/spec');
  });

  it('registers the route with access internal', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    getConnectorSpecRoute(router, licenseState, createActionsConfigUtilsMock());

    const [config] = router.get.mock.calls[0];
    expect(config.options?.access).toBe('internal');
  });

  it('registers the route with default actions route security', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    getConnectorSpecRoute(router, licenseState, createActionsConfigUtilsMock());

    const [config] = router.get.mock.calls[0];
    expect(config.security).toEqual(DEFAULT_ACTION_ROUTE_SECURITY);
  });

  it('returns 200 with body from actionsClient.getConnectorSpec', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    const actionsConfigUtils = createActionsConfigUtilsMock({ catalogEnabled: true });
    const actionsClient = actionsClientMock.create();
    const clientResult = {
      metadata: {
        specVersion: '1.3',
        id: 'test-connector',
        displayName: 'Test Connector',
        description: 'A test connector',
        minimumLicense: 'basic' as const,
        supportedFeatureIds: ['alerting'] as const,
        isTechnicalPreview: true,
      },
      schema: {
        type: 'object',
        properties: {
          config: { type: 'object', properties: {} },
          secrets: { type: 'object', properties: {} },
        },
      },
      isTestable: true,
      actions: [{ name: 'listIncidents', description: 'List incidents', isTool: true }],
    };
    const responseBody = {
      metadata: {
        spec_version: '1.3',
        id: 'test-connector',
        display_name: 'Test Connector',
        description: 'A test connector',
        minimum_license: 'basic',
        supported_feature_ids: ['alerting'],
        is_technical_preview: true,
      },
      schema: clientResult.schema,
      is_testable: true,
      actions: [{ name: 'listIncidents', description: 'List incidents', is_tool: true }],
    };
    actionsClient.getConnectorSpec.mockResolvedValue(clientResult as never);

    getConnectorSpecRoute(router, licenseState, actionsConfigUtils);

    const [, handler] = router.get.mock.calls[0];

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: 'test-connector' }, query: { version: '1.3' } },
      ['ok', 'notFound']
    );

    const result = await handler(context, req, res);

    expect(result).toEqual({ body: responseBody });
    expect(res.ok).toHaveBeenCalled();
    expect(actionsClient.getConnectorSpec).toHaveBeenCalledWith({
      id: 'test-connector',
      specVersion: '1.3',
      configurationUtilities: actionsConfigUtils,
      ...awsIdentityFederationDisabled,
    });
  });

  it('maps isTestable false to is_testable false in the response body', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    const actionsConfigUtils = createActionsConfigUtilsMock();
    const actionsClient = actionsClientMock.create();
    actionsClient.getConnectorSpec.mockResolvedValue({
      metadata: {
        id: 'test-connector',
        displayName: 'Test Connector',
        description: 'A test connector',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
      },
      schema: {},
      isTestable: false,
      actions: [],
    } as never);

    getConnectorSpecRoute(router, licenseState, actionsConfigUtils);

    const [, handler] = router.get.mock.calls[0];

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: 'test-connector' }, query: {} },
      ['ok', 'notFound']
    );

    const result = await handler(context, req, res);

    expect(result).toEqual({
      body: expect.objectContaining({ is_testable: false }),
    });
  });

  it('passes configuration utilities from route registration to getConnectorSpec', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    const actionsConfigUtils = createActionsConfigUtilsMock({
      pfxEnabled: false,
      earsEnabled: true,
    });
    const actionsClient = actionsClientMock.create();
    actionsClient.getConnectorSpec.mockResolvedValue({
      metadata: {
        id: 'test-connector',
        displayName: 'Test',
        description: 'Test',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
      },
      schema: {},
      actions: [],
    } as never);

    getConnectorSpecRoute(router, licenseState, actionsConfigUtils);

    const [, handler] = router.get.mock.calls[0];

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: 'test-connector' }, query: {} },
      ['ok', 'notFound']
    );

    await handler(context, req, res);

    expect(actionsClient.getConnectorSpec).toHaveBeenCalledWith({
      id: 'test-connector',
      configurationUtilities: actionsConfigUtils,
      ...awsIdentityFederationDisabled,
    });
  });

  it('offers aws_identity_federation with a CloudFormation launch link when cloud has an issuer client and a template is configured', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    const actionsConfigUtils = createActionsConfigUtilsMock({
      awsIdentityFederationTemplateUrl: 'https://bucket.s3.amazonaws.com/wii.yml',
    });
    const cloud = {
      isCloudEnabled: true,
      isServerlessEnabled: true,
      organizationId: '928646217',
      csp: 'aws',
      region: 'eu-west-1',
      cloudHost: 'eu-west-1.aws.qa.elastic.cloud',
      serverless: { projectId: 'de04b3ad9c4b4bb2afcb88c1ee596516' },
      workloadIdentity: { getToken: jest.fn() },
    } as unknown as CloudSetup;
    getConnectorSpecRoute(router, licenseState, actionsConfigUtils, cloud);
    const [, handler] = router.get.mock.calls[0];
    const actionsClient = actionsClientMock.create();
    actionsClient.getConnectorSpec.mockResolvedValue({
      metadata: {
        id: 'test-connector',
        displayName: 'Test Connector',
        description: 'A test connector',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
      },
      schema: {},
      isTestable: true,
      actions: [],
    } as never);
    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: 'test-connector' }, query: {} },
      ['ok', 'notFound']
    );

    await handler(context, req, res);

    expect(actionsClient.getConnectorSpec).toHaveBeenCalledWith({
      id: 'test-connector',
      configurationUtilities: actionsConfigUtils,
      awsIdentityFederation: {
        enabled: true,
        launchUrl: expect.stringMatching(
          /^https:\/\/console\.aws\.amazon\.com\/cloudformation\/home#\/stacks\/quickcreate\?templateURL=.*&param_ElasticResourceType=project&param_ElasticResourceId=de04b3ad9c4b4bb2afcb88c1ee596516$/
        ),
      },
    });
  });

  it('propagates Boom notFound from getConnectorSpec (wrapped by handleLegacyErrors in production)', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    const actionsClient = actionsClientMock.create();
    actionsClient.getConnectorSpec.mockRejectedValue(
      Boom.notFound('Spec for connector type "unknown-connector" not found.')
    );

    getConnectorSpecRoute(router, licenseState, createActionsConfigUtilsMock());

    const [, handler] = router.get.mock.calls[0];

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: 'unknown-connector' }, query: {} },
      ['ok', 'customError']
    );

    await expect(handler(context, req, res)).rejects.toMatchObject({
      output: {
        statusCode: 404,
        payload: expect.objectContaining({
          message: 'Spec for connector type "unknown-connector" not found.',
        }),
      },
    });
  });

  it('ensures the license allows getting connector spec', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    const actionsClient = actionsClientMock.create();
    actionsClient.getConnectorSpec.mockResolvedValue({
      metadata: {
        id: 'test-connector',
        displayName: 'Test',
        description: 'Test',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
      },
      schema: {},
      actions: [],
    } as never);

    getConnectorSpecRoute(router, licenseState, createActionsConfigUtilsMock());

    const [, handler] = router.get.mock.calls[0];

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: 'test-connector' }, query: {} },
      ['ok']
    );

    await handler(context, req, res);

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  it('ensures the license check prevents getting connector spec', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    (verifyAccessAndContext as jest.Mock).mockImplementation(() => async () => {
      throw new Error('License check failed');
    });

    getConnectorSpecRoute(router, licenseState, createActionsConfigUtilsMock());

    const [, handler] = router.get.mock.calls[0];

    const [context, req, res] = mockHandlerArguments({}, { params: { id: 'test-connector' } }, [
      'ok',
    ]);

    await expect(handler(context, req, res)).rejects.toThrow('License check failed');

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  it('propagates serialization failure from getConnectorSpec', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    const actionsClient = actionsClientMock.create();
    actionsClient.getConnectorSpec.mockRejectedValue(
      new Error('Failed to serialize connector spec: Serialization error')
    );

    getConnectorSpecRoute(router, licenseState, createActionsConfigUtilsMock());

    const [, handler] = router.get.mock.calls[0];

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: 'test-connector' }, query: {} },
      ['ok']
    );

    await expect(handler(context, req, res)).rejects.toThrow(
      'Failed to serialize connector spec: Serialization error'
    );
  });

  it('omits the query schema when catalog is not enabled', () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    getConnectorSpecRoute(
      router,
      licenseState,
      createActionsConfigUtilsMock({ catalogEnabled: false })
    );

    const [config] = router.get.mock.calls[0];
    const validateConfig = config.validate as { request?: { query?: Type<unknown> } };

    expect(config.validate).toBeDefined();
    expect(validateConfig.request?.query).toBeUndefined();
  });

  it('accepts the version query when catalog is enabled', () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    getConnectorSpecRoute(
      router,
      licenseState,
      createActionsConfigUtilsMock({ catalogEnabled: true })
    );

    const [config] = router.get.mock.calls[0];

    expect(config.validate).toBeDefined();
    const validateConfig = config.validate as { request?: { query?: Type<unknown> } };
    expect(validateConfig.request?.query).toBeDefined();
    expect(validateConfig.request?.query!.validate({ version: '1.0' })).toEqual({
      version: '1.0',
    });
  });

  it('rejects an oversized version query', () => {
    expect(() =>
      getConnectorSpecQuerySchemaV1.validate({
        version: '1'.repeat(CONNECTOR_SPEC_VERSION_MAX_LENGTH + 1),
      })
    ).toThrow('maximum length');
  });

  it('propagates an invalid version as a bad request', async () => {
    const router = httpServiceMock.createRouter();
    const actionsClient = actionsClientMock.create();
    actionsClient.getConnectorSpec.mockRejectedValue(Boom.badRequest('Invalid spec_version'));
    getConnectorSpecRoute(
      router,
      licenseStateMock.create(),
      createActionsConfigUtilsMock({ catalogEnabled: true })
    );
    const [, handler] = router.get.mock.calls[0];
    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      { params: { id: 'test-connector' }, query: { version: 'invalid' } },
      ['ok']
    );

    await expect(handler(context, req, res)).rejects.toMatchObject({
      output: { statusCode: 400 },
    });
    expect(res.ok).not.toHaveBeenCalled();
  });

  it('validates request params and query schema', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    getConnectorSpecRoute(
      router,
      licenseState,
      createActionsConfigUtilsMock({ catalogEnabled: true })
    );

    const [config] = router.get.mock.calls[0];

    expect(config.validate).toBeDefined();
    const validateConfig = config.validate as { request?: { params?: unknown; query?: unknown } };
    expect(validateConfig.request?.params).toBeDefined();
    expect(validateConfig.request?.query).toBeDefined();
  });

  it('registers a response schema that includes optional spec_version when catalog is enabled', () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    getConnectorSpecRoute(
      router,
      licenseState,
      createActionsConfigUtilsMock({ catalogEnabled: true })
    );

    const [config] = router.get.mock.calls[0];
    const validateConfig = config.validate as {
      response?: Record<number, { body?: () => Type<GetConnectorSpecResponseV1> }>;
    };
    const responseSchema = validateConfig.response?.[200].body?.();
    expect(validateConfig.response?.[400]).toBeDefined();
    expect(validateConfig.response?.[404]).toBeDefined();
    expect(validateConfig.response?.[500]).toBeDefined();

    expect(responseSchema!.validate(createConnectorSpecResponseBody(true))).toEqual(
      createConnectorSpecResponseBody(true)
    );
    expect(responseSchema!.validate(createConnectorSpecResponseBody(false))).toEqual(
      createConnectorSpecResponseBody(false)
    );
  });

  it('registers a response schema that omits spec_version when catalog is disabled', () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    getConnectorSpecRoute(
      router,
      licenseState,
      createActionsConfigUtilsMock({ catalogEnabled: false })
    );

    const [config] = router.get.mock.calls[0];
    const validateConfig = config.validate as {
      response?: Record<number, { body?: () => Type<GetConnectorSpecResponseV1> }>;
    };
    const responseSchema = validateConfig.response?.[200].body?.();
    expect(responseSchema!.validate(createConnectorSpecResponseBody(false))).toEqual(
      createConnectorSpecResponseBody(false)
    );
    expect(() => responseSchema!.validate(createConnectorSpecResponseBody(true))).toThrow(
      'spec_version'
    );
  });
});
