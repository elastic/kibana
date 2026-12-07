/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PackageSizeLimitError } from './errors';
import { assertSupportsKibanaVersion } from './kibana_version';
import { redactUrl } from './redact_url';
import { verifyDetachedSignature } from './signature';
import type {
  OpenedPackage,
  PackageRegistryClient,
  RegistryBackend,
  RegistryRequestOptions,
} from './types';

export interface RegistryClientOptions {
  backend: RegistryBackend;
  registryUrl: string;
  kibanaVersion: string;
  isAirGapped: boolean;
  /** Reads Elastic's armored OpenPGP public key. */
  readPublicKey: () => Promise<string>;
}

/**
 * Applies the rules every backend shares: no request when air-gapped, the verification policy,
 * the Kibana version range the package declares, and the size limit on the files read.
 */
export const createRegistryClient = ({
  backend,
  registryUrl,
  kibanaVersion,
  isAirGapped,
  readPublicKey,
}: RegistryClientOptions): PackageRegistryClient => {
  const assertReachable = () => {
    if (isAirGapped) {
      throw new Error(
        'The package registry is not used: xpack.packageRegistry.isAirGapped is true'
      );
    }
  };

  const openPackage: PackageRegistryClient['openPackage'] = async (pkg, options) => {
    assertReachable();
    const { verification: policy, maxUnpackedBytes, signal } = options;
    const label = `${pkg.name}-${pkg.version}`;
    const opened = await backend.open(pkg, { verification: policy, signal });
    const { verification } = opened;
    if (policy === 'required' && verification.status !== 'verified') {
      throw new Error(`${label} cannot be verified: ${verification.reason}`);
    }
    assertSupportsKibanaVersion({
      range: opened.kibanaVersionRange,
      kibanaVersion,
      packageLabel: label,
    });

    let bytesRead = 0;
    const readWithinLimit = async (path: string): Promise<Buffer> => {
      try {
        const content = await opened.readFile(path, maxUnpackedBytes - bytesRead);
        bytesRead += content.length;
        return content;
      } catch (error) {
        if (error instanceof PackageSizeLimitError) {
          throw new Error(`The package files exceed the limit of ${maxUnpackedBytes} bytes`);
        }
        throw error;
      }
    };
    // Reads run one at a time, so reads in parallel cannot together pass the limit.
    let previousRead: Promise<unknown> = Promise.resolve();
    const result: OpenedPackage = {
      name: pkg.name,
      version: pkg.version,
      verification,
      listFiles: () => opened.listFiles(),
      readFile: (path) => {
        const read = previousRead.then(() => readWithinLimit(path));
        previousRead = read.catch(() => undefined);
        return read;
      },
    };
    return result;
  };

  return {
    registryUrl: redactUrl(registryUrl),

    listVersions: async (name: string, { signal }: RegistryRequestOptions = {}) => {
      assertReachable();
      return backend.listVersions(name, { signal });
    },

    openPackage,

    getPackage: async (pkg, { include, ...options }) => {
      const opened = await openPackage(pkg, options);
      const files = new Map<string, Buffer>();
      for (const path of opened.listFiles().filter(include)) {
        files.set(path, await opened.readFile(path));
      }
      return {
        name: opened.name,
        version: opened.version,
        files,
        verification: opened.verification,
      };
    },

    verifyPackageSignature: async (content, armoredSignature) =>
      verifyDetachedSignature({
        content,
        armoredSignature,
        armoredPublicKey: await readPublicKey(),
      }),
  };
};
