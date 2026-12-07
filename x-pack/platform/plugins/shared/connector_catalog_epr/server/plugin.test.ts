/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import type { ConnectorCatalogEprConfig } from './config';
import { config } from './config';
import { checkEprManifestUpdate } from './check_manifest_update';
import { ConnectorCatalogEprPlugin } from './plugin';

const setupPlugin = (rawConfig: Record<string, unknown>) => {
  const context = coreMock.createPluginInitializerContext<ConnectorCatalogEprConfig>(
    config.schema.validate(rawConfig)
  );
  const actions = actionsMock.createSetup();
  new ConnectorCatalogEprPlugin(context).setup(coreMock.createSetup(), { actions });
  return { actions, logger: context.logger.get() };
};

describe('ConnectorCatalogEprPlugin', () => {
  it('registers nothing by default', () => {
    const { actions } = setupPlugin({});

    expect(actions.registerConnectorCatalogSource).not.toHaveBeenCalled();
  });

  it.each([
    ['with', { publicKeyPath: '/keys/epr.asc' }],
    ['without', {}],
  ])('registers the EPR source and its update check %s a package key', (_, keyConfig) => {
    const { actions } = setupPlugin({ enabled: true, ...keyConfig });

    expect(actions.registerConnectorCatalogSource).toHaveBeenCalledWith({
      name: 'EPR package kibana_connector_specs at https://epr.elastic.co',
      createSource: expect.any(Function),
      checkManifestUpdate: checkEprManifestUpdate,
    });
    const [[{ createSource }]] = actions.registerConnectorCatalogSource.mock.calls;
    expect(createSource({ read: jest.fn() })).toEqual(
      expect.objectContaining({ getManifestSignature: expect.any(Function) })
    );
  });
});
