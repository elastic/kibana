/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { actionsConfigMock } from '@kbn/actions-plugin/server/actions_config.mock';
import type { ActionType } from '@kbn/actions-plugin/common';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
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
