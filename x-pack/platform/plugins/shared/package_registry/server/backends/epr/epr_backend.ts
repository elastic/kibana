/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { toPackageKibanaVersion } from '../../kibana_version';
import { verifyDetachedSignature } from '../../signature';
import type {
  PackageVerification,
  PackageVerificationPolicy,
  RegistryBackendFactory,
  RegistryRequestOptions,
} from '../../types';
import { PackageSizeLimitError } from '../../errors';
import { searchPackageVersions } from './epr_search';
import { openZip } from './zip';

// The package manifest, at the root of the package.
const PACKAGE_MANIFEST_PATH = 'manifest.yml';
const MAX_MANIFEST_BYTES = 1024 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The fields of manifest.yml that are used, unchecked.
const readManifest = (
  manifestYaml: string
): { name: unknown; version: unknown; kibanaVersionRange: unknown } => {
  const manifest: unknown = parse(manifestYaml);
  if (!isRecord(manifest)) {
    return { name: undefined, version: undefined, kibanaVersionRange: undefined };
  }
  const { name, version, conditions } = manifest;
  const kibana = isRecord(conditions) ? conditions.kibana : undefined;
  return { name, version, kibanaVersionRange: isRecord(kibana) ? kibana.version : undefined };
};

/**
 * The Elastic Package Registry: `/search` lists versions, and each version is a zip with a
 * detached OpenPGP signature (`.zip.sig`), checked as Fleet checks it.
 */
export const createEprBackend: RegistryBackendFactory = ({
  registryUrl,
  kibanaVersion,
  read,
  readPublicKey,
}) => {
  const registryRoot = `${registryUrl.replace(/\/+$/, '')}/`;

  // Paths from the registry are resolved against it, never against another host.
  const toRegistryUrl = (path: string): string => {
    const url = new URL(path.replace(/^\/+/, ''), registryRoot);
    if (!url.href.startsWith(registryRoot)) {
      throw new Error(`Package path "${path}" is outside the registry`);
    }
    return url.href;
  };

  const verify = async ({
    label,
    zip,
    signaturePath,
    policy,
    signal,
  }: RegistryRequestOptions & {
    label: string;
    zip: Buffer;
    signaturePath: string | undefined;
    policy: PackageVerificationPolicy;
  }): Promise<PackageVerification> => {
    if (!signaturePath) {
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
    const signature = await verifyDetachedSignature({
      content: zip,
      armoredSignature,
      armoredPublicKey,
    });
    // Refused in both policies, as Fleet refuses an "unverified" package.
    if (!signature.verified) {
      throw new Error(`The signature of ${label} does not verify: ${signature.error}`);
    }
    return { status: 'verified', keyId: signature.keyId };
  };

  return {
    listVersions: (name, { signal }) =>
      searchPackageVersions(
        { registryUrl, packageName: name, kibanaVersion: toPackageKibanaVersion(kibanaVersion) },
        { read, signal }
      ),

    open: async ({ name, version, locator }, { verification: policy, signal }) => {
      const label = `${name}-${version}`;
      const { download, signaturePath } = locator;
      if (!download) {
        throw new Error(`${label} has no download path`);
      }
      // Refuse before downloading a zip that can never pass.
      if (policy === 'required' && !signaturePath) {
        throw new Error(`${label} has no signature file`);
      }
      const zip = await read(toRegistryUrl(download), { signal });
      // Checked before the zip is parsed.
      const verification = await verify({ label, zip, signaturePath, policy, signal });

      const archive = await openZip(zip);
      const root = `${label}/`;
      const manifestEntry = archive.entries.get(`${root}${PACKAGE_MANIFEST_PATH}`);
      if (!manifestEntry) {
        throw new Error(`${label} has no ${PACKAGE_MANIFEST_PATH}`);
      }
      if (manifestEntry.uncompressedSize > MAX_MANIFEST_BYTES) {
        throw new Error(`The ${PACKAGE_MANIFEST_PATH} of ${label} is too large`);
      }
      const manifest = readManifest((await archive.read(manifestEntry)).toString('utf8'));
      // Ties the signed package to the version the unsigned search listed.
      if (manifest.name !== name || manifest.version !== version) {
        throw new Error(
          `The ${PACKAGE_MANIFEST_PATH} of ${label} names ${String(manifest.name)}-${String(manifest.version)}`
        );
      }

      return {
        verification,
        kibanaVersionRange: manifest.kibanaVersionRange,
        listFiles: () =>
          [...archive.entries.keys()]
            .filter((path) => path.startsWith(root))
            .map((path) => path.slice(root.length)),
        readFile: async (path, maxBytes) => {
          const entry = archive.entries.get(`${root}${path}`);
          if (!entry) {
            throw new Error(`${label} has no file "${path}"`);
          }
          if (entry.uncompressedSize > maxBytes) {
            throw new PackageSizeLimitError();
          }
          return archive.read(entry);
        },
      };
    },
  };
};
