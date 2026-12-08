/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';
import { PackageSizeLimitError } from './errors';
import { assertSupportsKibanaVersion } from './kibana_version';
import { verifyDetachedSignature } from './signature';
import type {
  ListVersionsOptions,
  OpenedPackage,
  PackageRegistryClient,
  RegistryBackend,
} from './types';

export interface RegistryClientOptions {
  backend: RegistryBackend;
  kibanaVersion: string;
  /** Reads Elastic's armored OpenPGP public key. */
  readPublicKey: () => Promise<string>;
  /** With false, the `optional` policy is applied as `required`. True in dev mode only. */
  allowUnverified: boolean;
}

/**
 * Applies the rules every backend shares: the verification policy, the Kibana version range the
 * package declares, and the size limit on the files read.
 */
export const createRegistryClient = ({
  backend,
  kibanaVersion,
  readPublicKey,
  allowUnverified,
}: RegistryClientOptions): PackageRegistryClient => {
  const openPackage: PackageRegistryClient['openPackage'] = async (pkg, options) => {
    const { verification: requested, maxUnpackedBytes, signal } = options;
    // Outside dev mode every package must verify, whatever the consumer asks for.
    const policy = allowUnverified ? requested : 'required';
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
    location: backend.location,

    listVersions: async (
      name: string,
      { signal, includePrerelease = false }: ListVersionsOptions = {}
    ) => {
      const versions = await backend.listVersions(name, { signal });
      return includePrerelease
        ? versions
        : versions.filter(({ version }) => semver.prerelease(version) === null);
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
