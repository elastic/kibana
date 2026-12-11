/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createEprBackend } from './backends/epr/epr_backend';
import { config } from './config';
import { createRegistryClient } from './registry_client';
import type { ServedPackage, SigningKey } from './test_helpers';
import {
  buildPackageZip,
  createFakeRegistryReader,
  generateSigningKey,
  signZip,
} from './test_helpers';
import { PackageSizeLimitError } from './errors';
import type { BackendPackage, GetPackageOptions, RegistryBackend, RegistryReader } from './types';

const REGISTRY_URL = 'http://registry.test';
const NAME = 'some_content';
const KIBANA_VERSION = '9.5.0';

describe('createRegistryClient', () => {
  let keys: SigningKey;
  let served: ServedPackage[];
  let read: jest.MockedFunction<RegistryReader>;

  const servePackage = async (
    version: string,
    {
      signer = keys,
      kibanaVersionRange,
      manifestYaml,
    }: { signer?: SigningKey; kibanaVersionRange?: string | null; manifestYaml?: string } = {}
  ): Promise<ServedPackage> => {
    const zip = await buildPackageZip({
      name: NAME,
      version,
      kibanaVersionRange,
      manifestYaml,
      files: { 'content/a.txt': 'abcdefghijklmnopqrstuvwxyz', 'docs/README.md': 'docs' },
    });
    const pkg = { name: NAME, version, zip, signature: await signZip(zip, signer) };
    served.push(pkg);
    return pkg;
  };

  // The client over the EPR backend, as the plugin builds it.
  const createClient = ({
    registryUrl = REGISTRY_URL,
    kibanaVersion = KIBANA_VERSION,
    readPublicKey = async () => keys.publicKey.armor(),
    allowUnverified = true,
  }: {
    registryUrl?: string;
    kibanaVersion?: string;
    readPublicKey?: () => Promise<string>;
    allowUnverified?: boolean;
  } = {}) =>
    createRegistryClient({
      kibanaVersion,
      readPublicKey,
      allowUnverified,
      backend: createEprBackend(config.schema.validate({ registryUrl }), {
        kibanaVersion,
        read,
        readPublicKey,
        maxPackageBytes: 1024 * 1024,
      }),
    });

  const options = (overrides: Partial<GetPackageOptions> = {}): GetPackageOptions => ({
    include: (path) => path.startsWith('content/'),
    maxUnpackedBytes: 1024 * 1024,
    verification: 'required',
    ...overrides,
  });

  const getLatest = async (
    client = createClient(),
    getOptions: Partial<GetPackageOptions> = {}
  ) => {
    const [latest] = await client.listVersions(NAME);
    return client.getPackage(latest, options(getOptions));
  };

  beforeAll(async () => {
    keys = await generateSigningKey();
  });

  beforeEach(() => {
    served = [];
    read = jest.fn(createFakeRegistryReader(served));
  });

  describe('listVersions', () => {
    it('lists the versions highest first, filtered by the Kibana version', async () => {
      await servePackage('1.2.0');
      await servePackage('1.10.0');
      await servePackage('1.9.0');

      const versions = await createClient().listVersions(NAME);

      expect(versions.map(({ version }) => version)).toEqual(['1.10.0', '1.9.0', '1.2.0']);
      const searchUrl = new URL(read.mock.calls[0][0]);
      expect(searchUrl.searchParams.get('package')).toBe(NAME);
      expect(searchUrl.searchParams.get('kibana.version')).toBe(KIBANA_VERSION);
    });

    it('sends the Kibana version without a build suffix, as Fleet does', async () => {
      await createClient({ kibanaVersion: `${KIBANA_VERSION}-SNAPSHOT` }).listVersions(NAME);

      const searchUrl = new URL(read.mock.calls[0][0]);
      expect(searchUrl.searchParams.get('kibana.version')).toBe(KIBANA_VERSION);
    });

    it.each([
      ['not JSON', 'not json'],
      ['not a list', '{"name":"x"}'],
      ['a result without a download path', '[{"name":"x","version":"1.0.0"}]'],
      ['a download path that is not a string', '[{"name":"x","version":"1.0.0","download":7}]'],
    ])('rejects a search response that is %s', async (_, body) => {
      read.mockResolvedValue(Buffer.from(body));

      await expect(createClient().listVersions(NAME)).rejects.toThrow(
        `The package search ${REGISTRY_URL}/search?`
      );
    });
  });

  describe('getPackage', () => {
    it('returns the manifest, the selected files and the signing key', async () => {
      await servePackage('1.0.0');

      const pkg = await getLatest();

      expect(pkg.version).toBe('1.0.0');
      expect([...pkg.files.keys()]).toEqual(['content/a.txt']);
      expect(pkg.verification).toEqual({
        status: 'verified',
        keyId: keys.publicKey.getKeyID().toHex(),
      });
    });

    it('lists prerelease versions only when asked', async () => {
      await servePackage('1.9.0');
      await servePackage('2.0.0-beta.1');
      await servePackage('0.5.0');
      const client = createClient();

      expect((await client.listVersions(NAME)).map(({ version }) => version)).toEqual([
        '1.9.0',
        '0.5.0',
      ]);
      expect(
        (await client.listVersions(NAME, { includePrerelease: true })).map(({ version }) => version)
      ).toEqual(['2.0.0-beta.1', '1.9.0', '0.5.0']);
    });

    it('reads the signature path from the package info when the search leaves it out', async () => {
      (await servePackage('1.0.0')).omitSignatureFromSearch = true;

      await expect(getLatest()).resolves.toEqual(
        expect.objectContaining({ verification: expect.objectContaining({ status: 'verified' }) })
      );
      expect(read).toHaveBeenCalledWith(
        `${REGISTRY_URL}/package/${NAME}/1.0.0/`,
        expect.anything()
      );
    });

    it('rejects a package signed by another key, in both policies', async () => {
      await servePackage('1.0.0', { signer: await generateSigningKey() });

      await expect(getLatest()).rejects.toThrow(`The signature of ${NAME}-1.0.0 does not verify`);
      await expect(getLatest(createClient(), { verification: 'optional' })).rejects.toThrow(
        'does not verify'
      );
    });

    it('rejects a package changed after signing', async () => {
      const pkg = await servePackage('1.0.0');
      pkg.zip = Buffer.concat([pkg.zip, Buffer.from([0])]);

      await expect(getLatest()).rejects.toThrow('does not verify');
    });

    describe('when the package cannot be verified', () => {
      it('refuses a package without a signature before downloading it, with the required policy', async () => {
        delete (await servePackage('1.0.0')).signature;

        await expect(getLatest()).rejects.toThrow(`${NAME}-1.0.0 has no signature file`);
        expect(read).not.toHaveBeenCalledWith(expect.stringMatching(/\.zip$/), expect.anything());
      });

      it('refuses when the key cannot be read, with the required policy', async () => {
        await servePackage('1.0.0');
        const client = createClient({
          readPublicKey: async () => {
            throw new Error('Unable to read the GPG key');
          },
        });

        await expect(getLatest(client)).rejects.toThrow('Unable to read the GPG key');
      });

      it('returns it as unknown with the optional policy, as Fleet does', async () => {
        delete (await servePackage('1.0.0')).signature;

        await expect(getLatest(createClient(), { verification: 'optional' })).resolves.toEqual(
          expect.objectContaining({
            verification: { status: 'unknown', reason: 'the registry has no signature for it' },
          })
        );

        const noKey = createClient({
          readPublicKey: async () => {
            throw new Error('Unable to read the GPG key');
          },
        });
        served.length = 0;
        await servePackage('1.0.0');
        await expect(getLatest(noKey, { verification: 'optional' })).resolves.toEqual(
          expect.objectContaining({
            verification: { status: 'unknown', reason: 'Unable to read the GPG key' },
          })
        );
      });

      it('refuses it with the optional policy outside dev mode', async () => {
        delete (await servePackage('1.0.0')).signature;
        const production = createClient({ allowUnverified: false });

        await expect(getLatest(production, { verification: 'optional' })).rejects.toThrow(
          `${NAME}-1.0.0 has no signature file`
        );
        expect(read).not.toHaveBeenCalledWith(expect.stringMatching(/\.zip$/), expect.anything());
      });
    });

    it('checks the Kibana version range in the signed package again', async () => {
      // EPR listed it, but the package manifest does not support this Kibana.
      await servePackage('1.0.0', { kibanaVersionRange: '^9.6.0' });

      await expect(getLatest()).rejects.toThrow(
        `${NAME}-1.0.0 supports Kibana ^9.6.0, not ${KIBANA_VERSION}`
      );
    });

    it('rejects a package without a Kibana version range', async () => {
      await servePackage('1.0.0', { kibanaVersionRange: null });

      await expect(getLatest()).rejects.toThrow(
        `${NAME}-1.0.0 has no valid Kibana version range in conditions.kibana.version`
      );
    });

    it('rejects a package whose manifest names another package or version', async () => {
      await servePackage('1.0.0', {
        manifestYaml: `name: ${NAME}\nversion: 0.9.0\nconditions:\n  kibana:\n    version: "^9.5.0"\n`,
      });

      await expect(getLatest()).rejects.toThrow(
        `The manifest.yml of ${NAME}-1.0.0 names ${NAME}-0.9.0`
      );
    });

    it('rejects a package with a manifest.yml over 1 MiB', async () => {
      await servePackage('1.0.0', {
        manifestYaml: `name: ${NAME}\nversion: 1.0.0\n# ${'x'.repeat(1024 * 1024)}\n`,
      });

      await expect(getLatest()).rejects.toThrow(`The manifest.yml of ${NAME}-1.0.0 is too large`);
    });

    it('does not download a package outside the registry path', async () => {
      const client = createClient({ registryUrl: `${REGISTRY_URL}/epr` });
      const pkg = { name: NAME, version: '1.0.0', locator: { download: '../other.zip' } };

      await expect(client.getPackage(pkg, options({ verification: 'optional' }))).rejects.toThrow(
        'Package path "../other.zip" is outside the registry'
      );
      expect(read).not.toHaveBeenCalled();
    });

    it('downloads from a registry URL that is not in canonical form', async () => {
      await servePackage('1.0.0');
      const client = createClient({ registryUrl: 'https://REGISTRY.test:443' });

      await expect(getLatest(client)).resolves.toEqual(
        expect.objectContaining({ version: '1.0.0' })
      );
      expect(read).toHaveBeenCalledWith(
        `https://registry.test/epr/${NAME}/${NAME}-1.0.0.zip`,
        expect.anything()
      );
    });

    it('does not download a package from another host', async () => {
      (await servePackage('1.0.0')).download = 'https://elsewhere.test/package.zip';

      await expect(getLatest()).rejects.toThrow('is outside the registry');
      expect(read).not.toHaveBeenCalledWith(
        'https://elsewhere.test/package.zip',
        expect.anything()
      );
    });

    it('rejects a package whose selected files unpack over the size limit', async () => {
      await servePackage('1.0.0');

      await expect(getLatest(createClient(), { maxUnpackedBytes: 10 })).rejects.toThrow(
        'The package files exceed the limit of 10 bytes'
      );
    });

    it('passes the abort signal to every read', async () => {
      await servePackage('1.0.0');
      const { signal } = new AbortController();
      const client = createClient();

      const [latest] = await client.listVersions(NAME, { signal });
      await client.getPackage(latest, options({ signal }));

      expect(read.mock.calls.length).toBe(3);
      for (const [, readOptions] of read.mock.calls) {
        expect(readOptions).toEqual({ signal });
      }
    });
  });

  it('checks the signature of a zip the consumer already holds', async () => {
    const zip = await buildPackageZip({ name: NAME, version: '1.0.0' });
    const client = createClient();

    await expect(client.verifyPackageSignature(zip, await signZip(zip, keys))).resolves.toEqual({
      verified: true,
      keyId: keys.publicKey.getKeyID().toHex(),
    });
    await expect(
      client.verifyPackageSignature(zip, await signZip(zip, await generateSigningKey()))
    ).resolves.toEqual(expect.objectContaining({ verified: false }));
  });

  describe('with any backend', () => {
    const backendPackage = (overrides: Partial<BackendPackage> = {}): BackendPackage => {
      const files = new Map([
        ['a.txt', Buffer.from('12345')],
        ['b.txt', Buffer.from('67890')],
      ]);
      return {
        verification: { status: 'verified', keyId: 'abc' },
        kibanaVersionRange: '^9.5.0',
        listFiles: () => [...files.keys()],
        readFile: async (path, maxBytes) => {
          const content = files.get(path) ?? Buffer.from('');
          if (content.length > maxBytes) {
            throw new PackageSizeLimitError();
          }
          return content;
        },
        ...overrides,
      };
    };
    const stubClient = (opened: BackendPackage) => {
      const backend: RegistryBackend = {
        location: 'stub',
        listVersions: async () => [],
        open: jest.fn(async () => opened),
      };
      return createRegistryClient({
        backend,
        kibanaVersion: KIBANA_VERSION,
        readPublicKey: async () => '',
        allowUnverified: true,
      });
    };
    const pkg = { name: NAME, version: '1.0.0', locator: {} };

    it('refuses an unverified package with the required policy, whatever the backend says', async () => {
      const client = stubClient(
        backendPackage({ verification: { status: 'unknown', reason: 'not signed' } })
      );

      await expect(client.openPackage(pkg, options())).rejects.toThrow(
        `${NAME}-1.0.0 cannot be verified: not signed`
      );
      await expect(client.openPackage(pkg, options({ verification: 'optional' }))).resolves.toEqual(
        expect.objectContaining({ verification: expect.anything() })
      );
    });

    it('applies the optional policy as required outside dev mode', async () => {
      const backend: RegistryBackend = {
        location: 'stub',
        listVersions: async () => [],
        open: jest.fn(async () =>
          backendPackage({ verification: { status: 'unknown', reason: 'not signed' } })
        ),
      };
      const client = createRegistryClient({
        backend,
        kibanaVersion: KIBANA_VERSION,
        readPublicKey: async () => '',
        allowUnverified: false,
      });

      await expect(client.openPackage(pkg, options({ verification: 'optional' }))).rejects.toThrow(
        `${NAME}-1.0.0 cannot be verified: not signed`
      );
      expect(backend.open).toHaveBeenCalledWith(
        pkg,
        expect.objectContaining({ verification: 'required' })
      );
    });

    it('checks the Kibana version range the backend reports', async () => {
      const client = stubClient(backendPackage({ kibanaVersionRange: '^10.0.0' }));

      await expect(client.openPackage(pkg, options())).rejects.toThrow(
        `${NAME}-1.0.0 supports Kibana ^10.0.0, not ${KIBANA_VERSION}`
      );
    });

    it('bounds the total size of the files read, across reads', async () => {
      const opened = await stubClient(backendPackage()).openPackage(
        pkg,
        options({ maxUnpackedBytes: 8 })
      );

      await expect(opened.readFile('a.txt')).resolves.toEqual(Buffer.from('12345'));
      await expect(opened.readFile('b.txt')).rejects.toThrow(
        'The package files exceed the limit of 8 bytes'
      );
    });

    it('bounds the total size of files read in parallel', async () => {
      const opened = await stubClient(backendPackage()).openPackage(
        pkg,
        options({ maxUnpackedBytes: 8 })
      );

      const results = await Promise.allSettled([
        opened.readFile('a.txt'),
        opened.readFile('b.txt'),
      ]);

      expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    });
  });
});
