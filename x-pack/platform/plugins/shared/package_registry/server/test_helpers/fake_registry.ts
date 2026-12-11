/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegistryReader } from '../types';

export interface ServedPackage {
  name: string;
  version: string;
  zip: Buffer;
  /** Armored detached signature of `zip`. Without it, the search lists no signature path. */
  signature?: string;
  /** Overrides the download path the search lists. */
  download?: string;
  /** Leaves the signature path out of `/search`; the package info still has it. */
  omitSignatureFromSearch?: boolean;
}

const packagePath = ({ name, version }: ServedPackage) => `/epr/${name}/${name}-${version}.zip`;

/**
 * A registry reader that serves `packages` like EPR: `/search` lists them all (the Kibana
 * version filter is EPR's job and is not applied), `/package/<name>/<version>/` has the
 * signature path, and each zip and signature has its EPR path.
 */
export const createFakeRegistryReader =
  (packages: ServedPackage[]): RegistryReader =>
  async (input) => {
    const { pathname } = new URL(input);
    if (pathname === '/search') {
      return Buffer.from(
        JSON.stringify(
          packages.map((pkg) => ({
            name: pkg.name,
            version: pkg.version,
            download: pkg.download ?? packagePath(pkg),
            ...(pkg.signature &&
              !pkg.omitSignatureFromSearch && { signature_path: `${packagePath(pkg)}.sig` }),
          }))
        )
      );
    }
    for (const pkg of packages) {
      if (pathname === `/package/${pkg.name}/${pkg.version}/`) {
        return Buffer.from(
          JSON.stringify({
            name: pkg.name,
            version: pkg.version,
            ...(pkg.signature && { signature_path: `${packagePath(pkg)}.sig` }),
          })
        );
      }
      if (pathname === packagePath(pkg)) {
        return pkg.zip;
      }
      if (pathname === `${packagePath(pkg)}.sig` && pkg.signature) {
        return Buffer.from(pkg.signature);
      }
    }
    throw new Error(`Failed to read ${input}: HTTP 404`);
  };
