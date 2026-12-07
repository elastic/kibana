/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import type { PackageRegistryClient } from '@kbn/package-registry-plugin/server';
import type { ConnectorCatalogEprConfig } from './config';
import { config } from './config';
import { checkEprManifestUpdate } from './check_manifest_update';
import { ConnectorCatalogEprPlugin } from './plugin';

const setupPlugin = (rawConfig: Record<string, unknown>) => {
  const context = coreMock.createPluginInitializerContext<ConnectorCatalogEprConfig>(
    config.schema.validate(rawConfig)
  );
  const actions = actionsMock.createSetup();
  const client: PackageRegistryClient = {
    location: 'https://epr.elastic.co',
    listVersions: jest.fn().mockResolvedValue([]),
    openPackage: jest.fn(),
    getPackage: jest.fn(),
    verifyPackageSignature: jest.fn(),
  };
  const packageRegistry = {
    location: 'https://epr.elastic.co',
    createClient: jest.fn(() => client),
  };
  new ConnectorCatalogEprPlugin(context).setup(coreMock.createSetup(), {
    actions,
    packageRegistry,
  });
  return { actions, packageRegistry, client };
};

describe('ConnectorCatalogEprPlugin', () => {
  it('registers nothing by default', () => {
    const { actions } = setupPlugin({});

    expect(actions.registerConnectorCatalogSource).not.toHaveBeenCalled();
  });

  it('registers the EPR source and its update check', () => {
    const { actions } = setupPlugin({ enabled: true });

    expect(actions.registerConnectorCatalogSource).toHaveBeenCalledWith({
      name: 'Package kibana_connector_specs from https://epr.elastic.co',
      createSource: expect.any(Function),
      checkManifestUpdate: checkEprManifestUpdate,
    });
  });

  it('reads the package through the package registry, with the actions reader', async () => {
    const { actions, packageRegistry, client } = setupPlugin({ enabled: true });
    const [[{ createSource }]] = actions.registerConnectorCatalogSource.mock.calls;
    const read = jest.fn();

    await expect(createSource({ read }).getManifest()).rejects.toThrow(
      'No version of kibana_connector_specs in https://epr.elastic.co supports this Kibana'
    );
    expect(packageRegistry.createClient).toHaveBeenCalledWith({ read });
    // Prereleases are left out by default.
    expect(client.listVersions).toHaveBeenCalledWith('kibana_connector_specs', {
      signal: undefined,
      includePrerelease: false,
    });
  });
});
