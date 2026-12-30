/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatConnectorSpecAction } from './format_connector_spec_action';

describe('formatConnectorSpecAction', () => {
  it('maps the fields in the current API response', () => {
    expect(
      formatConnectorSpecAction({
        name: 'listIncidents',
        description: 'List incidents',
        isTool: true,
        scope: 'read',
      })
    ).toEqual({
      name: 'listIncidents',
      description: 'List incidents',
      is_tool: true,
      scope: 'read',
    });
  });

  it('includes the auth types that can run the action', () => {
    expect(
      formatConnectorSpecAction({
        name: 'sendEvent',
        isTool: true,
        scope: 'destroy',
        supportedAuthTypes: ['integration_key'],
      })
    ).toEqual({
      name: 'sendEvent',
      is_tool: true,
      scope: 'destroy',
      supported_auth_types: ['integration_key'],
    });
  });

  it('omits description when undefined', () => {
    expect(formatConnectorSpecAction({ name: 'ping', isTool: false, scope: 'read' })).toEqual({
      name: 'ping',
      is_tool: false,
      scope: 'read',
    });
  });
});
