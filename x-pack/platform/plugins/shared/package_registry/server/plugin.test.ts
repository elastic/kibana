/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import { coreMock } from '@kbn/core/server/mocks';
import { REPO_ROOT } from '@kbn/repo-info';
import type { PackageRegistryConfig } from './config';
import { config } from './config';
import { PackageRegistryPlugin } from './plugin';

const createPlugin = (rawConfig: Record<string, unknown> = {}) =>
  new PackageRegistryPlugin(
    coreMock.createPluginInitializerContext<PackageRegistryConfig>(
      config.schema.validate(rawConfig)
    )
  );

describe('PackageRegistryPlugin', () => {
  it('defaults to the public registry and to the GPG key the build downloads for this plugin', () => {
    const { registryUrl, gpgKeyPath, isAirGapped } = config.schema.validate({});

    expect(registryUrl).toBe('https://epr.elastic.co');
    expect(gpgKeyPath).toBe(
      join(
        REPO_ROOT,
        'x-pack/platform/plugins/shared/package_registry/target/keys/GPG-KEY-elasticsearch'
      )
    );
    expect(isAirGapped).toBe(false);
  });

  it('gives the same contract at setup and start', () => {
    const plugin = createPlugin({ registryUrl: 'http://registry.test' });

    expect(plugin.setup().registryUrl).toBe('http://registry.test');
    expect(plugin.start()).toBe(plugin.setup());
  });

  it('leaves the user name and password out of the registry URL it shows', () => {
    const plugin = createPlugin({ registryUrl: 'https://user:secret@mirror.test/epr' });

    expect(plugin.setup().registryUrl).toBe('https://mirror.test/epr');
    expect(plugin.setup().createClient().registryUrl).toBe('https://mirror.test/epr');
  });

  it('uses the reader a consumer passes', async () => {
    const read = jest.fn().mockResolvedValue(Buffer.from('[]'));
    const client = createPlugin({ registryUrl: 'http://registry.test' })
      .setup()
      .createClient({ read });

    await expect(client.listVersions('some_content')).resolves.toEqual([]);
    expect(read).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/registry\.test\/search\?/), {
      signal: undefined,
    });
  });

  it('names the setting when the GPG key file is missing', async () => {
    const client = createPlugin({ gpgKeyPath: '/missing/GPG-KEY' }).setup().createClient();

    await expect(client.verifyPackageSignature(Buffer.from(''), '')).rejects.toThrow(
      'Unable to read the GPG key that checks package signatures at /missing/GPG-KEY (xpack.packageRegistry.gpgKeyPath): ENOENT'
    );
  });
});
