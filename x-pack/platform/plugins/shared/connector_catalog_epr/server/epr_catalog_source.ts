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

// The catalog sits in this folder of the package, in the same layout as the remote catalog.
export const CATALOG_ROOT = 'catalog/';
export const CATALOG_MANIFEST_PATH = 'manifest.json';
export const CATALOG_MANIFEST_SIGNATURE_PATH = 'manifest.json.sig';

export interface EprCatalogSourceOptions {
  registryUrl: string;
  packageName: string;
  kibanaVersion: string;
  /**
   * Reads the armored OpenPGP public key of the EPR package signature. Optional: the actions
   * plugin checks the signed manifest in any case. With a key, a package with a bad signature
   * is refused before it is unpacked.
   */
  readPublicKey?: () => Promise<string>;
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
 * Reads the connector catalog from an EPR package with plain HTTP, without the Fleet plugin.
 * `getManifest` downloads the latest compatible package. The manifest signature, the definitions
 * and the assets come from that same package, and the actions plugin verifies them.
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
      { registryUrl, packageName, kibanaVersion },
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
    const zip = await read(toRegistryUrl(zipPath), { signal });
    let packageSignature = 'not checked';
    if (readPublicKey) {
      if (!signaturePath) {
        throw new Error(`${packageName}-${version} has no signature file`);
      }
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
      packageSignature = `signed by key ${signature.keyId}`;
    }

    const files = await readZipFiles(zip, {
      root: `${packageName}-${version}/${CATALOG_ROOT}`,
      maxBytes: maxUnpackedBytes,
    });
    logger.info(
      `Loaded ${packageName}-${version} from ${registryUrl}: ${files.size} catalog file(s), package signature ${packageSignature}`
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
    // The actions plugin checks this signature against the keys in the Kibana build.
    getManifestSignature: async () =>
      current?.files.get(CATALOG_MANIFEST_SIGNATURE_PATH)?.toString('utf8').trim(),
    getDefinition: async ({ path }) => readFile(path).toString('utf8'),
    getAsset: async ({ path }) => readFile(path),
  };
};
