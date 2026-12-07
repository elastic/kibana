/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type {
  CatalogFileReader,
  CatalogRequestOptions,
  CatalogSource,
} from '@kbn/actions-plugin/server';
import { listPackageVersions, readZipFiles, verifyZipSignature } from './epr_client';
import {
  PACKAGE_MANIFEST_PATH,
  assertSupportsKibanaVersion,
  toPackageKibanaVersion,
} from './package_manifest';

// The catalog sits in this folder of the package, in the same layout as the remote catalog.
export const CATALOG_ROOT = 'catalog/';
export const CATALOG_MANIFEST_PATH = 'manifest.json';

export interface EprCatalogSourceOptions {
  registryUrl: string;
  packageName: string;
  kibanaVersion: string;
  /**
   * Reads Elastic's armored OpenPGP public key. The package signature is the trust root, as in
   * Fleet: a package without a verified signature is refused before it is unpacked.
   */
  readPublicKey: () => Promise<string>;
  /** From the actions plugin: applies its proxy, TLS and allowedHosts settings. */
  read: CatalogFileReader;
  maxUnpackedBytes: number;
  logger: Logger;
}

interface LoadedPackage {
  version: string;
  files: Map<string, Buffer>;
}

const readManifestCatalogVersion = (raw: string): unknown => {
  try {
    const manifest: unknown = JSON.parse(raw);
    return typeof manifest === 'object' && manifest !== null && 'catalogVersion' in manifest
      ? manifest.catalogVersion
      : undefined;
  } catch {
    // The sync step reports a manifest that is not valid JSON.
    return undefined;
  }
};

/**
 * Reads the connector catalog from an EPR package, without the Fleet plugin. `getManifest`
 * downloads the latest compatible package and checks its signature against Elastic's key, as
 * Fleet does. The definitions and assets come from that same package, and the actions plugin
 * checks them against their hashes in the manifest.
 */
export const createEprCatalogSource = ({
  registryUrl,
  packageName,
  kibanaVersion,
  readPublicKey,
  read,
  maxUnpackedBytes,
  logger,
}: EprCatalogSourceOptions): CatalogSource => {
  const registryRoot = `${registryUrl.replace(/\/+$/, '')}/`;
  let current: LoadedPackage | undefined;

  const loadLatestPackage = async ({ signal }: CatalogRequestOptions): Promise<LoadedPackage> => {
    const [latest] = await listPackageVersions(
      { registryUrl, packageName, kibanaVersion: toPackageKibanaVersion(kibanaVersion) },
      { read, signal }
    );
    if (!latest) {
      throw new Error(
        `No version of ${packageName} on ${registryUrl} supports Kibana ${kibanaVersion}`
      );
    }
    const { version, download: zipPath, signaturePath } = latest;

    // Paths from the registry are resolved against it, never against another host.
    const toRegistryUrl = (path: string) => {
      const url = new URL(path.replace(/^\/+/, ''), registryRoot);
      if (!url.href.startsWith(registryRoot)) {
        throw new Error(`Package path "${path}" is outside the registry`);
      }
      return url.href;
    };
    // Unlike Fleet, a package that cannot be verified is refused, not installed as "unknown".
    if (!signaturePath) {
      throw new Error(`${packageName}-${version} has no signature file`);
    }
    const zip = await read(toRegistryUrl(zipPath), { signal });
    const armoredSignature = (await read(toRegistryUrl(signaturePath), { signal })).toString(
      'utf8'
    );
    const signature = await verifyZipSignature({
      zip,
      armoredSignature,
      armoredPublicKey: await readPublicKey(),
    });
    if (!signature.verified) {
      throw new Error(
        `The signature of ${packageName}-${version} does not verify: ${signature.error}`
      );
    }

    const packageLabel = `${packageName}-${version}`;
    const packageFiles = await readZipFiles(zip, {
      root: `${packageLabel}/`,
      include: (path) => path === PACKAGE_MANIFEST_PATH || path.startsWith(CATALOG_ROOT),
      maxBytes: maxUnpackedBytes,
    });
    const packageManifest = packageFiles.get(PACKAGE_MANIFEST_PATH);
    if (!packageManifest) {
      throw new Error(`${packageLabel} has no ${PACKAGE_MANIFEST_PATH}`);
    }
    assertSupportsKibanaVersion({
      manifestYaml: packageManifest.toString('utf8'),
      kibanaVersion,
      packageLabel,
    });
    const files = new Map(
      [...packageFiles]
        .filter(([path]) => path.startsWith(CATALOG_ROOT))
        .map(([path, content]) => [path.slice(CATALOG_ROOT.length), content])
    );
    logger.info(
      `Loaded ${packageName}-${version} from ${registryUrl}: ${files.size} catalog file(s), package signed by key ${signature.keyId}`
    );
    return { version, files };
  };

  const readFile = (path: string): Buffer => {
    if (!current) {
      throw new Error('Read the connector catalog manifest before its files');
    }
    const file = current.files.get(path);
    if (!file) {
      throw new Error(`${packageName}-${current.version} has no catalog file "${path}"`);
    }
    return file;
  };

  return {
    getManifest: async (options = {}) => {
      current = undefined;
      const loaded = await loadLatestPackage(options);
      current = loaded;
      const raw = readFile(CATALOG_MANIFEST_PATH).toString('utf8');
      // Binds the signed package version to the catalog, so a newer package is always a newer catalog.
      const catalogVersion = readManifestCatalogVersion(raw);
      if (catalogVersion !== loaded.version) {
        throw new Error(
          `The catalogVersion of ${packageName}-${loaded.version} must be "${loaded.version}", got ${JSON.stringify(catalogVersion)}`
        );
      }
      return raw;
    },
    getDefinition: async ({ path }) => readFile(path).toString('utf8'),
    getAsset: async ({ path }) => readFile(path),
  };
};
