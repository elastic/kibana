/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { actionsConfigMock } from '@kbn/actions-plugin/server/actions_config.mock';
import type { ActionType } from '@kbn/actions-plugin/common';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { ALERTING_ERROR_CODES } from '../../errors/error_codes';
import { ExternalSourceTypesService } from './external_source_types_service';

const createConnectorType = (overrides: Partial<ActionType> = {}): ActionType => ({
  id: '.datadog',
  name: 'Datadog',
  enabled: true,
  enabledInConfig: true,
  enabledInLicense: true,
  minimumLicenseRequired: 'enterprise',
  supportedFeatureIds: ['workflows'],
  isSystemActionType: false,
  isDeprecated: false,
  ...overrides,
});

describe('ExternalSourceTypesService', () => {
  let actionsSetup: ReturnType<typeof actionsMock.createSetup>;
  let actionsStart: ReturnType<typeof actionsMock.createStart>;
  let actionsConfig: ReturnType<typeof actionsConfigMock.create>;
  let service: ExternalSourceTypesService;

  beforeEach(() => {
    actionsConfig = actionsConfigMock.create();
    actionsConfig.isInboundEventsEnabled.mockReturnValue(true);
    actionsSetup = actionsMock.createSetup();
    actionsSetup.getActionsConfigurationUtilities.mockReturnValue(actionsConfig);
    actionsStart = actionsMock.createStart();
    actionsStart.listTypes.mockReturnValue([
      createConnectorType({ id: '.slack' }),
      createConnectorType(),
    ]);
    service = new ExternalSourceTypesService(actionsSetup, actionsStart);
  });

  it('reports a type as available when its connector type is enabled and inbound events are on', () => {
    expect(service.listTypes()).toEqual({
      inbound_events_enabled: true,
      types: [
        {
          type: 'datadog',
          connector_type_id: '.datadog',
          available: true,
          minimum_license_required: 'enterprise',
          checks: {
            connector_type_registered: true,
            enabled_in_config: true,
            enabled_in_license: true,
          },
        },
      ],
    });
  });

  it('passes through the license check and minimum license from the actions plugin', () => {
    actionsStart.listTypes.mockReturnValue([
      createConnectorType({
        enabled: false,
        enabledInLicense: false,
        minimumLicenseRequired: 'gold',
      }),
    ]);

    const [datadog] = service.listTypes().types;

    expect(datadog).toMatchObject({
      available: false,
      minimum_license_required: 'gold',
      checks: { enabled_in_config: true, enabled_in_license: false },
    });
  });

  it('reports a type disabled in the Kibana configuration as unavailable', () => {
    actionsStart.listTypes.mockReturnValue([
      createConnectorType({ enabled: false, enabledInConfig: false }),
    ]);

    const [datadog] = service.listTypes().types;

    expect(datadog).toMatchObject({
      available: false,
      checks: { enabled_in_config: false, enabled_in_license: true },
    });
  });

  it('reports a type whose connector type is not registered as unavailable, without a license', () => {
    actionsStart.listTypes.mockReturnValue([createConnectorType({ id: '.slack' })]);

    expect(service.listTypes().types).toEqual([
      {
        type: 'datadog',
        connector_type_id: '.datadog',
        available: false,
        checks: {
          connector_type_registered: false,
          enabled_in_config: false,
          enabled_in_license: false,
        },
      },
    ]);
  });

  describe('assertTypeAvailable', () => {
    const getError = (fn: () => void): unknown => {
      try {
        fn();
      } catch (e) {
        return e;
      }
      return undefined;
    };

    it('does not throw when the type is available', () => {
      expect(() => service.assertTypeAvailable('datadog')).not.toThrow();
    });

    it('throws EXTERNAL_SOURCE_TYPE_UNAVAILABLE when the license does not allow the connector type', () => {
      actionsStart.listTypes.mockReturnValue([
        createConnectorType({ enabled: false, enabledInLicense: false }),
      ]);

      const error = getError(() => service.assertTypeAvailable('datadog'));

      expect(Boom.isBoom(error) && error.output.statusCode).toBe(403);
      expect(Boom.isBoom(error) && error.data).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_TYPE_UNAVAILABLE,
        details: {
          type: 'datadog',
          connector_type_id: '.datadog',
          inbound_events_enabled: true,
          minimum_license_required: 'enterprise',
          checks: {
            connector_type_registered: true,
            enabled_in_config: true,
            enabled_in_license: false,
          },
        },
      });
    });

    it('throws EXTERNAL_SOURCE_TYPE_UNAVAILABLE when the connector type is disabled in config', () => {
      actionsStart.listTypes.mockReturnValue([
        createConnectorType({ enabled: false, enabledInConfig: false }),
      ]);

      const error = getError(() => service.assertTypeAvailable('datadog'));

      expect(Boom.isBoom(error) && error.data).toMatchObject({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_TYPE_UNAVAILABLE,
        details: { checks: { enabled_in_config: false } },
      });
    });

    it('throws EXTERNAL_SOURCE_TYPE_UNAVAILABLE without a license when the connector type is not registered', () => {
      actionsStart.listTypes.mockReturnValue([createConnectorType({ id: '.slack' })]);

      const error = getError(() => service.assertTypeAvailable('datadog'));

      expect(Boom.isBoom(error) && error.data).toMatchObject({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_TYPE_UNAVAILABLE,
        details: { checks: { connector_type_registered: false } },
      });
      expect(Boom.isBoom(error) && error.data?.details).not.toHaveProperty(
        'minimum_license_required'
      );
    });

    it('throws EXTERNAL_SOURCE_TYPE_UNAVAILABLE when inbound events are off', () => {
      actionsConfig.isInboundEventsEnabled.mockReturnValue(false);

      const error = getError(() => service.assertTypeAvailable('datadog'));

      expect(Boom.isBoom(error) && error.data).toMatchObject({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_TYPE_UNAVAILABLE,
        details: { inbound_events_enabled: false },
      });
    });
  });

  it('creates the type unavailable error with the current availability', () => {
    const error = service.createTypeUnavailableError('datadog');

    expect(error.output.statusCode).toBe(403);
    expect(error.data).toMatchObject({
      code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_TYPE_UNAVAILABLE,
      details: { type: 'datadog', connector_type_id: '.datadog', inbound_events_enabled: true },
    });
  });

  it('reports every type as unavailable when inbound events are off', () => {
    actionsConfig.isInboundEventsEnabled.mockReturnValue(false);

    const response = service.listTypes();

    expect(response.inbound_events_enabled).toBe(false);
    expect(response.types).toEqual([
      expect.objectContaining({
        type: 'datadog',
        available: false,
        checks: {
          connector_type_registered: true,
          enabled_in_config: true,
          enabled_in_license: true,
        },
      }),
    ]);
  });
});
