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
  /** By connector id, written as `icon.svg` next to the definitions. */
  icons?: Record<string, Buffer>;
  /** conditions.kibana.version of the package manifest. Null leaves it out. */
  kibanaVersionRange?: string | null;
}

const folderName = (id: string) => id.replace(/^\./, '');

/** The `metadata.icon` of a definition whose icon is the `icon.svg` next to it. */
export const getIconMetadataYaml = (icon: Buffer): string =>
  `metadata:\n  icon:\n    path: icon.svg\n    contentHash: sha256:${sha256(icon)}\n`;

/**
 * The package files of a catalog, by path relative to the package root:
 * `kibana/connector_type/<id>/<version>.yaml` (`<version>` is `major.minor.patch`) and `icon.svg`.
 */
export const buildCatalogFiles = ({
  definitions,
  icons = {},
}: CatalogPackageContent): Record<string, string | Buffer> => ({
  ...Object.fromEntries(
    definitions.map(({ id, version: specVersion, yaml }) => [
      `kibana/connector_type/${folderName(id)}/${specVersion}.yaml`,
      yaml,
    ])
  ),
  ...Object.fromEntries(
    Object.entries(icons).map(([id, icon]) => [
      `kibana/connector_type/${folderName(id)}/icon.svg`,
      icon,
    ])
  ),
});

/** Builds an EPR package zip with the catalog under `kibana/connector_type/`, and a file outside it. */
export const buildCatalogPackageZip = (content: CatalogPackageContent): Promise<Buffer> => {
  const { packageName, version, kibanaVersionRange } = content;
  return buildPackageZip({
    name: packageName,
    version,
    kibanaVersionRange,
    files: { ...buildCatalogFiles(content), 'docs/README.md': 'Outside the catalog folder.' },
  });
};
