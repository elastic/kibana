/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TEST_CONNECTOR_SUB_ACTION } from '@kbn/connector-specs';
import { getInitialSandboxConnector } from './initial_sandbox_connector';

describe('getInitialSandboxConnector', () => {
  it('limits other spec connectors to shared auth and the test sub-action', () => {
    expect(getInitialSandboxConnector({ id: '.github', source: 'spec' })).toEqual({
      actionTypeId: '.github',
      authMode: 'shared',
      config: { selectedActions: [TEST_CONNECTOR_SUB_ACTION] },
    });
  });

  it('also enables read-only search for Elasticsearch spec connectors', () => {
    expect(getInitialSandboxConnector({ id: '.elasticsearch', source: 'spec' })).toEqual({
      actionTypeId: '.elasticsearch',
      authMode: 'shared',
      config: { selectedActions: [TEST_CONNECTOR_SUB_ACTION, 'search'] },
    });
  });

  it.each([
    ['stack', 'stack' as const],
    ['yml', 'yml' as const],
    ['unset', undefined],
  ])('sets shared auth and leaves the config unset for %s connector types', (_label, source) => {
    expect(getInitialSandboxConnector({ id: '.http', source })).toEqual({
      actionTypeId: '.http',
      authMode: 'shared',
    });
  });
});
