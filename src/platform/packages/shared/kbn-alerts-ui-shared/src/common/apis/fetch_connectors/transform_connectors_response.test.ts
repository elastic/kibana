/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { transformConnectorResponse } from './transform_connectors_response';

describe('transformConnectorsResponse', () => {
  test('should transform connectors response', () => {
    const result = transformConnectorResponse([
      {
        id: 'test-connector-1',
        name: 'Test-1',
        spec_version: '1.3',
        connector_type_id: 'test-1',
        is_preconfigured: false,
        is_deprecated: false,
        is_missing_secrets: false,
        is_system_action: false,
        referenced_by_count: 0,
        secrets: {},
        config: {},
        is_connector_type_deprecated: false,
      },
      {
        id: 'test-connector-2',
        name: 'Test-2',
        connector_type_id: 'test-2',
        is_preconfigured: true,
        is_deprecated: true,
        is_missing_secrets: true,
        is_system_action: true,
        referenced_by_count: 0,
        secrets: {},
        config: {},
        is_connector_type_deprecated: true,
        is_inbound_events_enabled: true,
      },
    ]);

    expect(result).toEqual([
      {
        actionTypeId: 'test-1',
        config: {},
        id: 'test-connector-1',
        isDeprecated: false,
        isMissingSecrets: false,
        isPreconfigured: false,
        isSystemAction: false,
        name: 'Test-1',
        specVersion: '1.3',
        referencedByCount: 0,
        secrets: {},
        isConnectorTypeDeprecated: false,
      },
      {
        actionTypeId: 'test-2',
        config: {},
        id: 'test-connector-2',
        isDeprecated: true,
        isMissingSecrets: true,
        isPreconfigured: true,
        isSystemAction: true,
        name: 'Test-2',
        referencedByCount: 0,
        secrets: {},
        isConnectorTypeDeprecated: true,
        isInboundEventsEnabled: true,
      },
    ]);
  });

  test('should map is_outbound_actions_enabled to isOutboundActionsEnabled', () => {
    const base = {
      is_preconfigured: false,
      is_deprecated: false,
      is_missing_secrets: false,
      is_system_action: false,
      referenced_by_count: 0,
      secrets: {},
      config: {},
      is_connector_type_deprecated: false,
    };

    const result = transformConnectorResponse([
      {
        ...base,
        id: 'off',
        name: 'Off',
        connector_type_id: '.dual',
        is_outbound_actions_enabled: false,
      },
      {
        ...base,
        id: 'on',
        name: 'On',
        connector_type_id: '.dual',
        is_outbound_actions_enabled: true,
      },
      { ...base, id: 'unset', name: 'Unset', connector_type_id: 'test' },
    ]);

    expect(result[0]).toMatchObject({ id: 'off', isOutboundActionsEnabled: false });
    expect(result[1]).toMatchObject({ id: 'on', isOutboundActionsEnabled: true });
    expect(result[2]).not.toHaveProperty('isOutboundActionsEnabled');
    expect(result[0]).not.toHaveProperty('is_outbound_actions_enabled');
  });
});
