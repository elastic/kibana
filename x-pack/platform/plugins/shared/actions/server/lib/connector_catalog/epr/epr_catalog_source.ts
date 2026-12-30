/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { parseDocument } from 'yaml';
import type { Logger } from '@kbn/core/server';
import type {
  OpenedPackage,
  PackageRegistryClient,
  RegistryPackageVersion,
} from '@kbn/package-registry-plugin/server';
import type { CatalogSource } from '../types';

// Definitions sit in this folder of the package: <id without the leading dot>/<MAJOR.MINOR>.yaml.
export const CATALOG_ROOT = 'kibana/connector_type/';
const DEFINITION_PATH_PATTERN = /^([a-z0-9_]+)\/([1-9]\d*\.(?:0|[1-9]\d*))\.yaml$/;

export interface EprCatalogSourceOptions {
  /** From the package registry plugin, which reads with its own network settings. */
  client: PackageRegistryClient;
  packageName: string;
  /** Also takes versions with a prerelease tag, such as dev builds (`1.0.0-dev.<timestamp>`). */
  includePrerelease: boolean;
  maxUnpackedBytes: number;
  logger: Logger;
}

interface LoadedCatalog {
  version: string;
  opened: OpenedPackage;
  /** Paths relative to the catalog folder. */
  paths: Set<string>;
  /** Definitions read to build the manifest, so the sync reads each file once from the package. */
  definitions: Map<string, Buffer>;
}

const sha256 = (content: Buffer | string): string =>
  createHash('sha256').update(content).digest('hex');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const compareVersions = (left: string, right: string): number => {
  const [leftMajor, leftMinor] = left.split('.').map(Number);
  const [rightMajor, rightMinor] = right.split('.').map(Number);
  return leftMajor - rightMajor || leftMinor - rightMinor;
};

interface DefinitionFile {
  folder: string;
  version: string;
  path: string;
  id: string;
  contentHash: string;
  icon: unknown;
}

const readDefinitionFile = (
  { folder, version, path }: Pick<DefinitionFile, 'folder' | 'version' | 'path'>,
  content: Buffer
): DefinitionFile => {
  const document = parseDocument(content.toString('utf8'));
  const definition: unknown = document.errors.length === 0 ? document.toJS() : undefined;
  const id = isRecord(definition) ? definition.id : undefined;
  if (typeof id !== 'string' || id.replace(/^\./, '') !== folder) {
    throw new Error(
      `The connector type definition "${CATALOG_ROOT}${path}" must have the id ".${folder}", got ${JSON.stringify(id)}`
    );
  }
  const metadata = isRecord(definition) ? definition.metadata : undefined;
  const icon = isRecord(metadata) ? metadata.icon : undefined;
  return { folder, version, path, id, contentHash: `sha256:${sha256(content)}`, icon };
};

/**
 * The manifest of a package, built from its definitions. The package signature covers every file,
 * so the manifest carries no hashes of its own: a definition's hash is the hash of its file, and
 * an icon's hash is the one its definition pins. The package version is the catalog version.
 */
const buildManifest = (catalogVersion: string, files: DefinitionFile[]): string => {
  const sorted = [...files].sort((left, right) => left.path.localeCompare(right.path));
  const latestById = new Map<string, DefinitionFile>();
  for (const file of sorted) {
    const latest = latestById.get(file.id);
    if (!latest || compareVersions(file.version, latest.version) > 0) {
      latestById.set(file.id, file);
    }
  }
  const typeMetadata: Record<string, unknown> = {};
  for (const [id, { folder, icon }] of latestById) {
    if (!isRecord(icon)) {
      continue;
    }
    const { path, contentHash } = icon;
    // The icon path is relative to the definition file. The sync step rejects paths that leave the folder.
    typeMetadata[id] = {
      icon: {
        path: typeof path === 'string' ? `${folder}/${path.replace(/^\.\//, '')}` : path,
        contentHash,
      },
    };
  }
  return JSON.stringify({
    catalogVersion,
    connectors: sorted.map(({ id, version, path, contentHash }) => ({
      id,
      version,
      definitionUrl: path,
      contentHash,
    })),
    typeMetadata,
  });
};

/**
 * Reads the connector catalog from an EPR package. `getManifest` takes the latest version that
 * supports this Kibana; the package registry plugin requires its signature to verify against
 * Elastic's key, as Fleet checks it. The definitions and icons come from that same package, and
 * the manifest is built from them.
 */
export const createEprCatalogSource = ({
  client,
  packageName,
  includePrerelease,
  maxUnpackedBytes,
  logger,
}: EprCatalogSourceOptions): CatalogSource => {
  const { location } = client;
  let current: LoadedCatalog | undefined;
  // The version getLatestVersion listed, opened by the next getManifest. The catalog version is the
  // package version, so the sync compares it with the stored catalog before a download.
  let listed: RegistryPackageVersion | undefined;

  const findLatest = async (signal?: AbortSignal): Promise<RegistryPackageVersion> => {
    const [latest] = await client.listVersions(packageName, {
      signal,
      includePrerelease,
    });
    if (!latest) {
      throw new Error(`No version of ${packageName} in ${location} supports this Kibana`);
    }
    return latest;
  };

  const loadLatestCatalog = async (signal?: AbortSignal): Promise<LoadedCatalog> => {
    const latest = listed ?? (await findLatest(signal));
    listed = undefined;
    const opened = await client.openPackage(latest, {
      // Unlike Fleet, a package that cannot be verified is refused, not used as "unknown".
      verification: 'required',
      // Bounds the total size of the catalog files read from the package.
      maxUnpackedBytes,
      signal,
    });
    const { version, verification } = opened;
    const paths = new Set(
      opened
        .listFiles()
        .filter((path) => path.startsWith(CATALOG_ROOT))
        .map((path) => path.slice(CATALOG_ROOT.length))
    );
    const signedBy = verification.status === 'verified' ? verification.keyId : 'unknown';
    logger.info(
      `Loaded ${packageName}-${version} from ${location}: ${paths.size} catalog file(s), package signed by key ${signedBy}`
    );
    return { version, opened, paths, definitions: new Map() };
  };

  // Files are read on demand, from the package of the last manifest only.
  const readFile = async (path: string): Promise<Buffer> => {
    if (!current) {
      throw new Error('Read the connector catalog manifest before its files');
    }
    if (!current.paths.has(path)) {
      throw new Error(`${packageName}-${current.version} has no catalog file "${path}"`);
    }
    return current.definitions.get(path) ?? current.opened.readFile(`${CATALOG_ROOT}${path}`);
  };

  return {
    getLatestVersion: async ({ signal } = {}) => {
      listed = await findLatest(signal);
      return listed.version;
    },
    getManifest: async ({ signal } = {}) => {
      current = undefined;
      const loaded = await loadLatestCatalog(signal);
      current = loaded;
      const files: DefinitionFile[] = [];
      for (const path of loaded.paths) {
        if (!path.endsWith('.yaml')) {
          continue;
        }
        const [, folder, version] = DEFINITION_PATH_PATTERN.exec(path) ?? [];
        if (folder === undefined || version === undefined) {
          throw new Error(
            `The connector type definition "${CATALOG_ROOT}${path}" must be named <id without the leading dot, using a-z, 0-9 and _>/<MAJOR.MINOR>.yaml`
          );
        }
        const content = await readFile(path);
        loaded.definitions.set(path, content);
        files.push(readDefinitionFile({ folder, version, path }, content));
      }
      return buildManifest(loaded.version, files);
    },
    getDefinition: async ({ path }) => (await readFile(path)).toString('utf8'),
    getAsset: async ({ path }) => readFile(path),
  };
};
