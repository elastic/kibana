/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { listPackageVersions, readZipFiles, verifyZipSignature } from './epr_client';
import {
  PACKAGE_MANIFEST_PATH,
  assertSupportsKibanaVersion,
  toPackageKibanaVersion,
} from './package_manifest';
import type {
  GetPackageOptions,
  PackageRegistryClient,
  PackageVerification,
  RegistryPackageVersion,
  RegistryReader,
  RegistryRequestOptions,
} from './types';

export interface RegistryClientOptions {
  registryUrl: string;
  kibanaVersion: string;
  isAirGapped: boolean;
  read: RegistryReader;
  /** Reads Elastic's armored OpenPGP public key. */
  readPublicKey: () => Promise<string>;
}

/** Talks to one registry for one Kibana version. Holds no state between calls. */
export const createRegistryClient = ({
  registryUrl,
  kibanaVersion,
  isAirGapped,
  read,
  readPublicKey,
}: RegistryClientOptions): PackageRegistryClient => {
  const registryRoot = `${registryUrl.replace(/\/+$/, '')}/`;

  const assertReachable = () => {
    if (isAirGapped) {
      throw new Error(
        'The package registry is not used: xpack.packageRegistry.isAirGapped is true'
      );
    }
  };

  // Paths from the registry are resolved against it, never against another host.
  const toRegistryUrl = (path: string): string => {
    const url = new URL(path.replace(/^\/+/, ''), registryRoot);
    if (!url.href.startsWith(registryRoot)) {
      throw new Error(`Package path "${path}" is outside the registry`);
    }
    return url.href;
  };

  const verifyPackageSignature: PackageRegistryClient['verifyPackageSignature'] = async (
    zip,
    armoredSignature
  ) => verifyZipSignature({ zip, armoredSignature, armoredPublicKey: await readPublicKey() });

  const verify = async (
    { name, version, signaturePath }: RegistryPackageVersion,
    zip: Buffer,
    { verification: policy, signal }: GetPackageOptions
  ): Promise<PackageVerification> => {
    const label = `${name}-${version}`;
    if (!signaturePath) {
      if (policy === 'required') {
        throw new Error(`${label} has no signature file`);
      }
      return { status: 'unknown', reason: 'the registry has no signature for it' };
    }
    let armoredPublicKey: string;
    try {
      armoredPublicKey = await readPublicKey();
    } catch (error) {
      if (policy === 'required') {
        throw error;
      }
      return { status: 'unknown', reason: error.message };
    }
    const armoredSignature = (await read(toRegistryUrl(signaturePath), { signal })).toString(
      'utf8'
    );
    const signature = await verifyZipSignature({ zip, armoredSignature, armoredPublicKey });
    // Refused in both policies, as Fleet refuses an "unverified" package.
    if (!signature.verified) {
      throw new Error(`The signature of ${label} does not verify: ${signature.error}`);
    }
    return { status: 'verified', keyId: signature.keyId };
  };

  return {
    registryUrl,

    listVersions: async (name: string, { signal }: RegistryRequestOptions = {}) => {
      assertReachable();
      return listPackageVersions(
        { registryUrl, packageName: name, kibanaVersion: toPackageKibanaVersion(kibanaVersion) },
        { read, signal }
      );
    },

    getPackage: async (pkg, options) => {
      assertReachable();
      const { name, version, download, signaturePath } = pkg;
      const { include, maxUnpackedBytes, verification: policy, signal } = options;
      const label = `${name}-${version}`;
      // Refuse before downloading the zip when it can never pass.
      if (policy === 'required' && !signaturePath) {
        throw new Error(`${label} has no signature file`);
      }
      const zip = await read(toRegistryUrl(download), { signal });
      // Checked before anything is unpacked.
      const verification = await verify(pkg, zip, options);

      const unpacked = await readZipFiles(zip, {
        root: `${label}/`,
        include: (path) => path === PACKAGE_MANIFEST_PATH || include(path),
        maxBytes: maxUnpackedBytes,
      });
      const manifest = unpacked.get(PACKAGE_MANIFEST_PATH);
      if (!manifest) {
        throw new Error(`${label} has no ${PACKAGE_MANIFEST_PATH}`);
      }
      const manifestYaml = manifest.toString('utf8');
      assertSupportsKibanaVersion({ manifestYaml, kibanaVersion, packageLabel: label });

      const files = new Map([...unpacked].filter(([path]) => include(path)));
      return { name, version, manifestYaml, files, verification };
    },

    verifyPackageSignature,
  };
};
