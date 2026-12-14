/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { PackageSizeLimitError } from '../../errors';
import type { BackendPackage, PackageVerification } from '../../types';
import { openZip } from './zip';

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
 * Reads a package zip in EPR's layout: `<name>-<version>/manifest.yml` and the package files.
 * The manifest must name the package and version it was listed as. Files are unpacked when read.
 */
export const openPackageZip = async ({
  zip,
  name,
  version,
  verification,
}: {
  zip: Buffer;
  name: string;
  version: string;
  verification: PackageVerification;
}): Promise<BackendPackage> => {
  const label = `${name}-${version}`;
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
  // Ties the package to the name and version it was listed as.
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
};
