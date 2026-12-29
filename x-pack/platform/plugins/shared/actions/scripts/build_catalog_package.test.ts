/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  createFakeRegistryReader,
  createTestRegistryClient,
  preloadOpenpgp,
} from '@kbn/package-registry-plugin/server/test_helpers';
import { REPO_ROOT } from '@kbn/repo-info';
import { ToolingLog } from '@kbn/tooling-log';
import { createEprCatalogSource } from '../server/lib/connector_catalog/epr/epr_catalog_source';
import { buildCatalogPackage } from './build_catalog_package';

const SPEC_FIXTURE = join(
  REPO_ROOT,
  'x-pack/platform/plugins/shared/actions/server/lib/declarative_connectors/__fixtures__/abuseipdb-1.1.0.yaml'
);
const PACKAGE_NAME = 'kibana_connector_type_catalog';
const ICON = '<svg xmlns="http://www.w3.org/2000/svg"/>';

describe('buildCatalogPackage', () => {
  // The actions unit tests run under jsdom, where openpgp fails to load without this.
  beforeAll(preloadOpenpgp);

  let root: string;
  let specsDir: string;
  let outDir: string;
  let keyDir: string;

  const build = (version: string) =>
    buildCatalogPackage({
      specsDir,
      outDir,
      keyDir,
      packageName: PACKAGE_NAME,
      version,
      kibanaVersionRange: '^9.5.0',
      log: new ToolingLog(),
    });

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'connector-catalog-package-'));
    specsDir = join(root, 'specs');
    outDir = join(root, 'packages');
    keyDir = join(root, 'key');
    await mkdir(join(specsDir, 'abuseipdb', 'vendor_api'), { recursive: true });
    await writeFile(join(specsDir, 'abuseipdb', '1.1.0.yaml'), await readFile(SPEC_FIXTURE));
    // The spec's metadata.icon.path, next to it.
    await writeFile(join(specsDir, 'abuseipdb', '1.1.svg'), ICON);
    // YAML that is not a spec is skipped.
    await writeFile(join(specsDir, 'abuseipdb', 'vendor_api', 'overlay.yaml'), 'overlay: 1\n');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('builds a signed package that the catalog source reads', async () => {
    const { zipPath, publicKeyPath, connectors } = await build('1.0.0-dev.1');

    expect(connectors).toEqual(['.abuseipdb@1.1.0']);
    const zip = await readFile(zipPath);
    const signature = (await readFile(`${zipPath}.sig`)).toString('utf8');
    const source = createEprCatalogSource({
      client: createTestRegistryClient({
        read: createFakeRegistryReader([
          { name: PACKAGE_NAME, version: '1.0.0-dev.1', zip, signature },
        ]),
        armoredPublicKey: await readFile(publicKeyPath, 'utf8'),
      }),
      packageName: PACKAGE_NAME,
      // Dev builds have a prerelease version.
      includePrerelease: true,
      maxUnpackedBytes: 1024 * 1024,
      logger: loggingSystemMock.createLogger(),
    });

    const manifest = JSON.parse(await source.getManifest());
    expect(manifest.catalogVersion).toBe('1.0.0-dev.1');
    const [{ id, version, definitionUrl, contentHash }] = manifest.connectors;
    expect(definitionUrl).toBe('abuseipdb/1.1.0.yaml');
    // The package keeps the icon next to the definition.
    const definition = await source.getDefinition({
      id,
      version,
      path: definitionUrl,
      contentHash,
    });
    expect(definition).toContain('path: icon.svg');
    const iconPath = manifest.typeMetadata['.abuseipdb'].icon.path;
    expect(iconPath).toBe('abuseipdb/icon.svg');
    // The spec's own icon hash is replaced by the hash of the icon that is packaged.
    expect(manifest.typeMetadata['.abuseipdb'].icon.contentHash).toBe(
      createHash('sha256').update(ICON).digest('hex')
    );
    await expect(source.getAsset({ path: iconPath, sha256: '' })).resolves.toEqual(
      Buffer.from(ICON)
    );
  });

  it('keeps the dev key, and replaces the previous package', async () => {
    const first = await build('1.0.0-dev.1');
    const publicKey = await readFile(first.publicKeyPath, 'utf8');

    await build('1.0.0-dev.2');

    expect(await readFile(first.publicKeyPath, 'utf8')).toBe(publicKey);
    expect((await readdir(outDir)).sort()).toEqual([
      `${PACKAGE_NAME}-1.0.0-dev.2.zip`,
      `${PACKAGE_NAME}-1.0.0-dev.2.zip.sig`,
    ]);
  });

  it('fails on a spec the actions plugin would refuse, naming the file', async () => {
    const path = join(specsDir, 'broken.yaml');
    await writeFile(path, 'schemaVersion: 1\nid: .broken\n');

    await expect(build('1.0.0-dev.1')).rejects.toThrow(path);
  });

  it('packages the icon of the newest version, comparing versions as numbers', async () => {
    const fixture = (await readFile(SPEC_FIXTURE, 'utf8')).replace(
      /^version: 1\.1\.0$/m,
      'version: "{v}"'
    );
    for (const version of ['1.1.9', '1.1.10']) {
      const yaml = fixture.replace('{v}', version).replace('path: 1.1.svg', `path: ${version}.svg`);
      await writeFile(join(specsDir, 'abuseipdb', `${version}.yaml`), yaml);
      await writeFile(join(specsDir, 'abuseipdb', `${version}.svg`), `<svg id="${version}"/>`);
    }

    const { zipPath, publicKeyPath } = await build('1.0.0-dev.1');

    const source = createEprCatalogSource({
      client: createTestRegistryClient({
        read: createFakeRegistryReader([
          {
            name: PACKAGE_NAME,
            version: '1.0.0-dev.1',
            zip: await readFile(zipPath),
            signature: (await readFile(`${zipPath}.sig`)).toString('utf8'),
          },
        ]),
        armoredPublicKey: await readFile(publicKeyPath, 'utf8'),
      }),
      packageName: PACKAGE_NAME,
      includePrerelease: true,
      maxUnpackedBytes: 1024 * 1024,
      logger: loggingSystemMock.createLogger(),
    });
    await source.getManifest();
    await expect(source.getAsset({ path: 'abuseipdb/icon.svg', sha256: '' })).resolves.toEqual(
      Buffer.from('<svg id="1.1.10"/>')
    );
  });

  it('fails on a spec with a 2-part version, naming the file and the format', async () => {
    const path = join(specsDir, 'abuseipdb', 'two_part.yaml');
    await writeFile(
      path,
      (await readFile(SPEC_FIXTURE, 'utf8')).replace('version: 1.1.0', 'version: "1.2"')
    );

    await expect(build('1.0.0-dev.1')).rejects.toThrow(
      new RegExp(`${path}.*Expected a "major.minor.patch" version`)
    );
  });

  it('fails on an id the package spec does not allow, naming the file', async () => {
    const path = join(specsDir, 'abuseipdb', 'dashed.yaml');
    await writeFile(
      path,
      (await readFile(SPEC_FIXTURE, 'utf8')).replace('id: .abuseipdb', 'id: .abuse-ipdb')
    );

    await expect(build('1.0.0-dev.1')).rejects.toThrow(`${path}: the id .abuse-ipdb cannot`);
  });

  it('fails when the folder has no spec', async () => {
    await rm(join(specsDir, 'abuseipdb', '1.1.0.yaml'));

    await expect(build('1.0.0-dev.1')).rejects.toThrow('has no declarative connector spec');
  });
});
