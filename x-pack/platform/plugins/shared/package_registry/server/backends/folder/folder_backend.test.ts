/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { appendFile, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { config } from '../../config';
import { createRegistryClient } from '../../registry_client';
import type { SigningKey } from '../../test_helpers';
import { buildPackageZip, generateSigningKey, signZip } from '../../test_helpers';
import type { OpenPackageOptions } from '../../types';
import { createFolderBackend } from './folder_backend';

const NAME = 'some_content';
const KIBANA_VERSION = '9.5.0';

describe('createFolderBackend', () => {
  let keys: SigningKey;
  let folder: string;
  const read = jest.fn(async () => {
    throw new Error('no network');
  });

  const addPackage = async (
    version: string,
    {
      signer = keys,
      kibanaVersionRange,
      name = NAME,
    }: { signer?: SigningKey | null; kibanaVersionRange?: string; name?: string } = {}
  ) => {
    const zip = await buildPackageZip({
      name,
      version,
      kibanaVersionRange,
      files: { 'content/a.txt': 'a' },
    });
    const file = join(folder, `${name}-${version}.zip`);
    await writeFile(file, zip);
    if (signer) {
      await writeFile(`${file}.sig`, await signZip(zip, signer));
    }
    return file;
  };

  const createClient = ({
    packagesPath = folder,
    maxPackageBytes = 1024 * 1024,
  }: { packagesPath?: string; maxPackageBytes?: number } = {}) => {
    const readPublicKey = async () => keys.publicKey.armor();
    return createRegistryClient({
      kibanaVersion: KIBANA_VERSION,
      readPublicKey,
      allowUnverified: true,
      backend: createFolderBackend(config.schema.validate({ backend: 'folder', packagesPath }), {
        kibanaVersion: KIBANA_VERSION,
        read,
        readPublicKey,
        maxPackageBytes,
      }),
    });
  };

  const options = (overrides: Partial<OpenPackageOptions> = {}): OpenPackageOptions => ({
    verification: 'required',
    maxUnpackedBytes: 1024 * 1024,
    ...overrides,
  });

  const openLatest = async (client = createClient(), openOptions?: Partial<OpenPackageOptions>) => {
    const [latest] = await client.listVersions(NAME);
    return client.openPackage(latest, options(openOptions));
  };

  beforeAll(async () => {
    keys = await generateSigningKey();
  });

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'package-registry-folder-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('lists the versions that support this Kibana, highest first', async () => {
    await addPackage('1.2.0');
    await addPackage('1.10.0');
    await addPackage('2.0.0', { kibanaVersionRange: '^9.6.0' });
    await addPackage('1.0.0', { name: 'other_content' });
    await writeFile(join(folder, `${NAME}-latest.zip`), 'not a version');
    await writeFile(join(folder, 'README.md'), 'not a package');

    const versions = await createClient().listVersions(NAME);

    expect(versions.map(({ version }) => version)).toEqual(['1.10.0', '1.2.0']);
  });

  it('opens a signed package and reads its files, without any network request', async () => {
    await addPackage('1.0.0');

    const opened = await openLatest();

    expect(opened.verification).toEqual({
      status: 'verified',
      keyId: keys.publicKey.getKeyID().toHex(),
    });
    await expect(opened.readFile('content/a.txt')).resolves.toEqual(Buffer.from('a'));
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses a package without a signature file, unless the policy is optional', async () => {
    await addPackage('1.0.0', { signer: null });

    await expect(openLatest()).rejects.toThrow(`${NAME}-1.0.0 has no signature file`);
    await expect(openLatest(createClient(), { verification: 'optional' })).resolves.toEqual(
      expect.objectContaining({
        verification: { status: 'unknown', reason: `the folder has no ${NAME}-1.0.0.zip.sig` },
      })
    );
  });

  it('refuses a package signed by another key, or changed after signing', async () => {
    await addPackage('1.0.0', { signer: await generateSigningKey() });
    await expect(openLatest()).rejects.toThrow(`The signature of ${NAME}-1.0.0 does not verify`);

    const file = await addPackage('1.0.0');
    await appendFile(file, Buffer.from([0]));
    await expect(openLatest()).rejects.toThrow('does not verify');
  });

  it('opens only the package file named after the version, in the folder', async () => {
    await addPackage('1.0.0');
    const client = createClient();

    await expect(
      client.openPackage(
        { name: NAME, version: '1.0.0', locator: { file: '../some_content-1.0.0.zip' } },
        options()
      )
    ).rejects.toThrow(`${NAME}-1.0.0 is not a package file of ${folder}`);
  });

  it('refuses a package zip over the size limit', async () => {
    await addPackage('1.0.0');

    await expect(openLatest(createClient({ maxPackageBytes: 10 }))).rejects.toThrow(
      'is larger than 10 bytes'
    );
  });

  it('names the setting when the folder cannot be read', async () => {
    await expect(
      createClient({ packagesPath: join(folder, 'missing') }).listVersions(NAME)
    ).rejects.toThrow(
      `Unable to read the package folder ${join(folder, 'missing')} (xpack.packageRegistry.packagesPath): ENOENT`
    );
  });
});
