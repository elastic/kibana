/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { join } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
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

  it('registers the EPR source and its update check', () => {
    const { actions } = setupPlugin({ enabled: true });

    expect(actions.registerConnectorCatalogSource).toHaveBeenCalledWith({
      name: 'EPR package kibana_connector_specs at https://epr.elastic.co',
      createSource: expect.any(Function),
      checkManifestUpdate: checkEprManifestUpdate,
    });
  });

  it("checks the package with Fleet's Elastic GPG key by default", () => {
    expect(config.schema.validate({}).gpgKeyPath).toBe(
      join(REPO_ROOT, 'x-pack/platform/plugins/shared/fleet/target/keys/GPG-KEY-elasticsearch')
    );
  });

  it('refuses the catalog when the GPG key file is missing', async () => {
    const { actions } = setupPlugin({ enabled: true, gpgKeyPath: '/missing/GPG-KEY' });
    const [[{ createSource }]] = actions.registerConnectorCatalogSource.mock.calls;
    const read = jest.fn().mockResolvedValue(
      Buffer.from(
        JSON.stringify([
          {
            name: 'kibana_connector_specs',
            version: '1.0.0',
            download: '/epr/kibana_connector_specs/kibana_connector_specs-1.0.0.zip',
            signature_path: '/epr/kibana_connector_specs/kibana_connector_specs-1.0.0.zip.sig',
          },
        ])
      )
    );

    await expect(createSource({ read }).getManifest()).rejects.toThrow(
      'Unable to read the GPG key that checks the EPR package signature at /missing/GPG-KEY (xpack.connectorCatalogEpr.gpgKeyPath): ENOENT'
    );
  });
});
