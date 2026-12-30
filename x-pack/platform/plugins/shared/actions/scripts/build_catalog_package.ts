/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { existsSync } from 'fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'fs/promises';
import { dirname, join, resolve } from 'path';
import type { SigningKey } from '@kbn/package-registry-plugin/server/test_helpers';
import {
  buildPackageZip,
  generateSigningKey,
  signZip,
} from '@kbn/package-registry-plugin/server/test_helpers';
import type { ToolingLog } from '@kbn/tooling-log';
import { parseDocument } from 'yaml';
import { parseDeclarativeConnectorSpec } from '../server/lib/declarative_connectors';
import type { CatalogDefinitionFile } from '../server/lib/connector_catalog/epr/test_helpers/catalog_package';
import { buildCatalogFiles } from '../server/lib/connector_catalog/epr/test_helpers/catalog_package';

export interface BuildCatalogPackageOptions {
  /** Searched recursively for declarative connector spec YAML files. */
  specsDir: string;
  /** Receives `<packageName>-<version>.zip` and its `.zip.sig`. Older versions are removed. */
  outDir: string;
  /** Holds the dev signing key, created on first use. */
  keyDir: string;
  packageName: string;
  version: string;
  kibanaVersionRange: string;
  log: ToolingLog;
}

export interface BuiltCatalogPackage {
  zipPath: string;
  publicKeyPath: string;
  connectors: string[];
}

const PRIVATE_KEY_FILE = 'private.asc';
const PUBLIC_KEY_FILE = 'public.asc';

// The dev key signs local packages only. Kibana trusts it only where gpgKeyPath points to it.
const loadOrCreateDevKey = async (keyDir: string, log: ToolingLog): Promise<SigningKey> => {
  const privatePath = join(keyDir, PRIVATE_KEY_FILE);
  const publicPath = join(keyDir, PUBLIC_KEY_FILE);
  if (existsSync(privatePath) && existsSync(publicPath)) {
    const openpgp = await import('openpgp');
    return {
      privateKey: await openpgp.readPrivateKey({ armoredKey: await readFile(privatePath, 'utf8') }),
      publicKey: await openpgp.readKey({ armoredKey: await readFile(publicPath, 'utf8') }),
    };
  }
  const key = await generateSigningKey();
  await mkdir(keyDir, { recursive: true });
  await writeFile(privatePath, key.privateKey.armor(), { mode: 0o600 });
  await writeFile(publicPath, key.publicKey.armor());
  log.info(`Created a dev signing key in ${keyDir}`);
  return key;
};

// The package spec's pattern for a connector id.
const CATALOG_ID_PATTERN = /^\.[a-z0-9_]+$/;

const compareVersions = (left: string, right: string): number => {
  const [leftMajor, leftMinor] = left.split('.').map(Number);
  const [rightMajor, rightMinor] = right.split('.').map(Number);
  return leftMajor - rightMajor || leftMinor - rightMinor;
};

const isSpecFile = (path: string) => /\.ya?ml$/.test(path);

// A spec file is YAML with schemaVersion at the top. Other YAML, such as vendor API overlays, is skipped.
const looksLikeSpec = (raw: string) => /^schemaVersion:/m.test(raw);

// The catalog checks the packaged icon against the hash its definition pins, so the hash follows the icon.
const withPackagedIcon = (yaml: string, icon: Buffer): string => {
  const document = parseDocument(yaml);
  document.setIn(['metadata', 'icon', 'path'], 'icon.svg');
  document.setIn(
    ['metadata', 'icon', 'contentHash'],
    createHash('sha256').update(icon).digest('hex')
  );
  return document.toString();
};

const readSpecs = async (
  specsDir: string,
  log: ToolingLog
): Promise<{ definitions: CatalogDefinitionFile[]; icons: Record<string, Buffer> }> => {
  const specs: Array<CatalogDefinitionFile & { hasIcon: boolean }> = [];
  const icons: Record<string, Buffer> = {};
  const iconVersions: Record<string, string> = {};
  const files = (await readdir(specsDir, { recursive: true })).filter(isSpecFile).sort();
  for (const file of files) {
    const path = join(specsDir, file);
    const yaml = await readFile(path, 'utf8');
    if (!looksLikeSpec(yaml)) {
      continue;
    }
    // The same parser the actions plugin uses at load, so an invalid spec fails here.
    let spec: ReturnType<typeof parseDeclarativeConnectorSpec>;
    try {
      spec = parseDeclarativeConnectorSpec(yaml);
    } catch (error) {
      throw new Error(`${path}: ${error.message}`);
    }
    const { id, version, metadata } = spec;
    if (!CATALOG_ID_PATTERN.test(id)) {
      throw new Error(
        `${path}: the id ${id} cannot be in a catalog package. The package spec allows only a-z, 0-9 and _ after the leading dot`
      );
    }
    if (specs.some((definition) => definition.id === id && definition.version === version)) {
      throw new Error(`${path}: ${id}@${version} is in more than one spec file`);
    }
    const iconPath = metadata.icon?.path;
    // The package keeps one icon per id, from the newest version: the catalog pins that icon's hash.
    if (iconPath && !(id in iconVersions && compareVersions(iconVersions[id], version) >= 0)) {
      icons[id] = await readFile(resolve(dirname(path), iconPath));
      iconVersions[id] = version;
    }
    specs.push({ id, version, yaml, hasIcon: Boolean(iconPath) });
    log.debug(`Read ${id}@${version} from ${path}`);
  }
  if (specs.length === 0) {
    throw new Error(`${specsDir} has no declarative connector spec (YAML with schemaVersion)`);
  }
  // The package keeps the icon next to the definition, as `icon.svg`.
  const definitions = specs.map(({ id, version, yaml, hasIcon }) => ({
    id,
    version,
    yaml: hasIcon ? withPackagedIcon(yaml, icons[id]) : yaml,
  }));
  return { definitions, icons };
};

// The manifest of a content package, as the package spec (format 3.8.0) defines it.
const buildManifestYaml = ({
  packageName,
  version,
  kibanaVersionRange,
}: Pick<BuildCatalogPackageOptions, 'packageName' | 'version' | 'kibanaVersionRange'>): string =>
  [
    'format_version: 3.8.0',
    `name: ${packageName}`,
    'title: Connector specs (development build)',
    'description: Declarative connector definitions built from local spec files.',
    `version: ${version}`,
    'type: content',
    'source:',
    '  license: Elastic-2.0',
    'conditions:',
    '  kibana:',
    `    version: "${kibanaVersionRange}"`,
    'owner:',
    '  github: elastic/response-ops',
    '  type: elastic',
    '',
  ].join('\n');

/**
 * Builds a connector catalog package from local spec files and signs it with a dev key, into a
 * folder for the package registry's folder backend.
 */
export const buildCatalogPackage = async ({
  specsDir,
  outDir,
  keyDir,
  packageName,
  version,
  kibanaVersionRange,
  log,
}: BuildCatalogPackageOptions): Promise<BuiltCatalogPackage> => {
  const { definitions, icons } = await readSpecs(specsDir, log);
  const zip = await buildPackageZip({
    name: packageName,
    version,
    kibanaVersionRange,
    manifestYaml: buildManifestYaml({ packageName, version, kibanaVersionRange }),
    files: buildCatalogFiles({ packageName, version, definitions, icons }),
  });
  const key = await loadOrCreateDevKey(keyDir, log);
  const signature = await signZip(zip, key);

  await mkdir(outDir, { recursive: true });
  for (const file of await readdir(outDir)) {
    if (file.startsWith(`${packageName}-`) && /\.zip(\.sig)?$/.test(file)) {
      await rm(join(outDir, file));
    }
  }
  const zipPath = join(outDir, `${packageName}-${version}.zip`);
  await writeFile(zipPath, zip);
  await writeFile(`${zipPath}.sig`, signature);

  return {
    zipPath,
    publicKeyPath: join(keyDir, PUBLIC_KEY_FILE),
    connectors: definitions.map(({ id, version: specVersion }) => `${id}@${specVersion}`),
  };
};
