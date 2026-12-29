/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import { coreMock } from '@kbn/core/server/mocks';
import { CA_CERT_PATH } from '@kbn/dev-utils';
import { REPO_ROOT } from '@kbn/repo-info';
import type { PackageRegistryConfig } from './config';
import { config } from './config';
import { PackageRegistryPlugin } from './plugin';
import { buildPackageZip, createFakeRegistryReader } from './test_helpers';

const createPlugin = (rawConfig: Record<string, unknown> = {}, { devMode = false } = {}) => {
  const context = coreMock.createPluginInitializerContext<PackageRegistryConfig>(
    config.schema.validate(rawConfig)
  );
  context.env.mode = devMode
    ? { name: 'development', dev: true, prod: false }
    : { name: 'production', dev: false, prod: true };
  context.env.packageInfo = { ...context.env.packageInfo, version: '9.5.0' };
  return new PackageRegistryPlugin(context);
};

describe('PackageRegistryPlugin', () => {
  it('defaults to the public registry and to the GPG key committed with this plugin', () => {
    const { registryUrl, gpgKeyPath, isAirGapped } = config.schema.validate({});

    expect(registryUrl).toBe('https://epr.elastic.co');
    expect(gpgKeyPath).toBe(
      join(
        REPO_ROOT,
        'x-pack/platform/plugins/shared/package_registry/server/keys/gpg_key_elasticsearch'
      )
    );
    expect(isAirGapped).toBe(false);
  });

  describe('ssl', () => {
    it('verifies fully with the default trust store, and takes one authority or a list', () => {
      expect(config.schema.validate({}).ssl).toEqual({ verificationMode: 'full' });
      expect(
        config.schema.validate({ ssl: { certificateAuthorities: '/ca.pem' } }).ssl
          .certificateAuthorities
      ).toBe('/ca.pem');
      expect(
        config.schema.validate({ ssl: { certificateAuthorities: ['/a.pem', '/b.pem'] } }).ssl
          .certificateAuthorities
      ).toEqual(['/a.pem', '/b.pem']);
    });

    it('rejects an unknown verification mode and an empty list of authorities', () => {
      expect(() => config.schema.validate({ ssl: { verificationMode: 'partial' } })).toThrow();
      expect(() => config.schema.validate({ ssl: { certificateAuthorities: [] } })).toThrow();
    });

    it('stops at start when an authority file cannot be read', () => {
      expect(() =>
        createPlugin({ ssl: { certificateAuthorities: '/does/not/exist.pem' } })
      ).toThrow(
        'Unable to read the certificate authority at /does/not/exist.pem (xpack.packageRegistry.ssl.certificateAuthorities): ENOENT'
      );
    });

    it('starts with a readable authority file', () => {
      expect(() => createPlugin({ ssl: { certificateAuthorities: [CA_CERT_PATH] } })).not.toThrow();
    });
  });

  it('gives the same contract at setup and start', () => {
    const plugin = createPlugin({ registryUrl: 'http://registry.test' });

    expect(plugin.setup().location).toBe('http://registry.test');
    expect(plugin.start()).toBe(plugin.setup());
  });

  it('leaves the user name and password out of the registry URL it shows', () => {
    const plugin = createPlugin({ registryUrl: 'https://user:secret@mirror.test/epr' });

    expect(plugin.setup().location).toBe('https://mirror.test/epr');
    expect(plugin.setup().createClient().location).toBe('https://mirror.test/epr');
  });

  it('sends no request when air-gapped, through any reader', async () => {
    const read = jest.fn();
    const client = createPlugin({ isAirGapped: true }).setup().createClient({ read });

    await expect(client.listVersions('some_content')).rejects.toThrow(
      'No request is sent: xpack.packageRegistry.isAirGapped is true'
    );
    expect(read).not.toHaveBeenCalled();
  });

  it('reads from a folder with the folder backend, also when air-gapped', () => {
    const plugin = createPlugin({
      backend: 'folder',
      packagesPath: '/packages',
      isAirGapped: true,
    });

    expect(plugin.setup().location).toBe('/packages');
  });

  it('allows only the EPR backend on serverless, without air-gapped or folder settings', () => {
    const serverless = { serverless: true };

    expect(config.schema.validate({}, serverless)).toEqual(
      expect.objectContaining({ backend: 'epr', isAirGapped: false })
    );
    expect(() =>
      config.schema.validate({ backend: 'folder', packagesPath: '/packages' }, serverless)
    ).toThrow('[backend]');
    expect(() => config.schema.validate({ packagesPath: '/packages' }, serverless)).toThrow(
      '[packagesPath]'
    );
    expect(() => config.schema.validate({ isAirGapped: true }, serverless)).toThrow(
      '[isAirGapped]'
    );
  });

  it('needs packagesPath for the folder backend', () => {
    expect(() => config.schema.validate({ backend: 'folder' })).toThrow(
      'packagesPath is required when backend is "folder"'
    );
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

  it('accepts an unsigned package with the optional policy in dev mode only', async () => {
    const pkg = { name: 'some_content', version: '1.0.0' };
    const read = createFakeRegistryReader([{ ...pkg, zip: await buildPackageZip(pkg) }]);
    const open = async (devMode: boolean) => {
      const client = createPlugin({ registryUrl: 'http://registry.test' }, { devMode })
        .setup()
        .createClient({ read });
      const [latest] = await client.listVersions(pkg.name);
      return client.openPackage(latest, {
        verification: 'optional',
        maxUnpackedBytes: 1024 * 1024,
      });
    };

    await expect(open(true)).resolves.toEqual(
      expect.objectContaining({ verification: expect.objectContaining({ status: 'unknown' }) })
    );
    await expect(open(false)).rejects.toThrow('some_content-1.0.0 has no signature file');
  });

  it('names the setting when the GPG key file is missing', async () => {
    const client = createPlugin({ gpgKeyPath: '/missing/GPG-KEY' }).setup().createClient();

    await expect(client.verifyPackageSignature(Buffer.from(''), '')).rejects.toThrow(
      'Unable to read the GPG key that checks package signatures at /missing/GPG-KEY (xpack.packageRegistry.gpgKeyPath): ENOENT'
    );
  });
});
