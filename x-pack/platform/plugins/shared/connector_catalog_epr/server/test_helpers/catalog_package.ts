/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPackageZip, sha256 } from '@kbn/package-registry-plugin/server/test_helpers';

export interface CatalogDefinitionFile {
  id: string;
  version: string;
  yaml: string;
}

export interface CatalogPackageContent {
  packageName: string;
  version: string;
  definitions: CatalogDefinitionFile[];
  /** Defaults to the package version. */
  catalogVersion?: string;
  icons?: Record<string, Buffer>;
  /** conditions.kibana.version of the package manifest. Null leaves it out. */
  kibanaVersionRange?: string | null;
}

const fileName = (id: string) => id.replace(/^\./, '');

/** Builds a catalog manifest in the layout the actions sync step reads. */
export const buildCatalogManifest = ({
  version,
  catalogVersion = version,
  definitions,
  icons = {},
}: CatalogPackageContent): string =>
  JSON.stringify({
    catalogVersion,
    connectors: definitions.map(({ id, version: specVersion, yaml }) => ({
      id,
      version: specVersion,
      definitionUrl: `definitions/${fileName(id)}/${specVersion}.yaml`,
      contentHash: `sha256:${sha256(yaml)}`,
    })),
    typeMetadata: Object.fromEntries(
      Object.entries(icons).map(([id, icon]) => [
        id,
        { icon: { path: `icons/${fileName(id)}.svg`, contentHash: `sha256:${sha256(icon)}` } },
      ])
    ),
  });

/** The package files of a catalog, under `catalog/`, by path relative to the package root. */
export const buildCatalogFiles = (
  content: CatalogPackageContent
): Record<string, string | Buffer> => {
  const { definitions, icons = {} } = content;
  return {
    'catalog/manifest.json': buildCatalogManifest(content),
    ...Object.fromEntries(
      definitions.map(({ id, version: specVersion, yaml }) => [
        `catalog/definitions/${fileName(id)}/${specVersion}.yaml`,
        yaml,
      ])
    ),
    ...Object.fromEntries(
      Object.entries(icons).map(([id, icon]) => [`catalog/icons/${fileName(id)}.svg`, icon])
    ),
  };
};

/** Builds an EPR package zip with the catalog under `catalog/`, and a file outside it. */
export const buildCatalogPackageZip = (content: CatalogPackageContent): Promise<Buffer> => {
  const { packageName, version, kibanaVersionRange } = content;
  return buildPackageZip({
    name: packageName,
    version,
    kibanaVersionRange,
    files: { ...buildCatalogFiles(content), 'docs/README.md': 'Outside the catalog folder.' },
  });
};
