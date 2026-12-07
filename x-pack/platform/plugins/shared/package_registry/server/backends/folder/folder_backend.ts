/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdir, readFile, stat } from 'fs/promises';
import { join } from 'path';
import semver from 'semver';
import { toPackageKibanaVersion } from '../../kibana_version';
import type { RegistryBackendFactory, RegistryPackageVersion } from '../../types';
import { checkZipSignature } from '../zip_package/check_signature';
import { openPackageZip } from '../zip_package/package_zip';

const MAX_SIGNATURE_BYTES = 64 * 1024;

const readBounded = async (path: string, maxBytes: number): Promise<Buffer> => {
  const { size } = await stat(path);
  if (size > maxBytes) {
    throw new Error(`${path} is larger than ${maxBytes} bytes`);
  }
  const content = await readFile(path);
  // The file may have grown since the stat.
  if (content.length > maxBytes) {
    throw new Error(`${path} is larger than ${maxBytes} bytes`);
  }
  return content;
};

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  );

/**
 * A folder on the Kibana host at xpack.packageRegistry.packagesPath, for air-gapped installs.
 * It holds the files EPR serves, as downloaded from it: `<name>-<version>.zip` and its detached
 * signature `<name>-<version>.zip.sig`. They are checked as packages from EPR are.
 */
export const createFolderBackend: RegistryBackendFactory = (
  { packagesPath },
  { kibanaVersion, readPublicKey, maxPackageBytes }
) => {
  if (!packagesPath) {
    throw new Error('The folder backend needs xpack.packageRegistry.packagesPath');
  }
  const folder = packagesPath;

  const listFolder = async (): Promise<string[]> => {
    try {
      return await readdir(folder);
    } catch (error) {
      throw new Error(
        `Unable to read the package folder ${folder} (xpack.packageRegistry.packagesPath): ${error.code ?? error.message}`
      );
    }
  };

  // EPR filters its search on the Kibana version. Here the range in each package is read first,
  // without checking the signature: this only filters, and the client checks the range again
  // in the verified package. A package that cannot be read stays listed, so opening it reports why.
  const supportsKibana = async (pkg: RegistryPackageVersion): Promise<boolean> => {
    let range: unknown;
    try {
      const zip = await readBounded(join(folder, pkg.locator.file), maxPackageBytes);
      ({ kibanaVersionRange: range } = await openPackageZip({
        zip,
        name: pkg.name,
        version: pkg.version,
        verification: { status: 'unknown', reason: 'not checked when listing' },
      }));
    } catch {
      return true;
    }
    return (
      typeof range !== 'string' ||
      semver.validRange(range) === null ||
      semver.satisfies(toPackageKibanaVersion(kibanaVersion), range)
    );
  };

  return {
    location: folder,

    listVersions: async (name, { signal }) => {
      const prefix = `${name}-`;
      const listed: RegistryPackageVersion[] = [];
      for (const file of await listFolder()) {
        if (!file.startsWith(prefix) || !file.endsWith('.zip')) {
          continue;
        }
        const version = file.slice(prefix.length, -'.zip'.length);
        if (semver.valid(version) !== version) {
          continue;
        }
        signal?.throwIfAborted();
        const pkg = { name, version, locator: { file } };
        if (await supportsKibana(pkg)) {
          listed.push(pkg);
        }
      }
      return listed.sort((a, b) => semver.rcompare(a.version, b.version));
    },

    open: async ({ name, version, locator }, { verification: policy, signal }) => {
      const label = `${name}-${version}`;
      // Only the file named after the package, in the folder itself.
      const file = `${label}.zip`;
      if (locator.file !== file) {
        throw new Error(`${label} is not a package file of ${folder}`);
      }
      const zipPath = join(folder, file);
      const signaturePath = `${zipPath}.sig`;
      const hasSignature = await exists(signaturePath);
      signal?.throwIfAborted();
      const zip = await readBounded(zipPath, maxPackageBytes);
      // Checked before the zip is parsed.
      const verification = await checkZipSignature({
        label,
        zip,
        readSignature: hasSignature
          ? async () => (await readBounded(signaturePath, MAX_SIGNATURE_BYTES)).toString('utf8')
          : undefined,
        missingSignatureReason: `the folder has no ${file}.sig`,
        policy,
        readPublicKey,
      });
      return openPackageZip({ zip, name, version, verification });
    },
  };
};
