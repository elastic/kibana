/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolve } from 'path';
import { run } from '@kbn/dev-cli-runner';
import { createFlagError } from '@kbn/dev-cli-errors';
import { kibanaPackageJson, REPO_ROOT } from '@kbn/repo-info';
import { buildCatalogPackage } from './build_catalog_package';

const DEFAULT_OUT_DIR = resolve(REPO_ROOT, 'data/connector_catalog/packages');
const DEFAULT_KEY_DIR = resolve(REPO_ROOT, 'data/connector_catalog/dev_key');
const DEFAULT_PACKAGE_NAME = 'kibana_connector_type_catalog';

// The runner gives an empty string for a string flag that is not set.
const getString = (value: unknown, name: string): string | undefined => {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw createFlagError(`--${name} takes one value`);
  }
  return value;
};

run(
  async ({ flags, log }) => {
    const specs = getString(flags.specs, 'specs');
    if (!specs) {
      throw createFlagError('--specs is required: a folder of declarative connector spec YAML');
    }
    const outDir = resolve(getString(flags.out, 'out') ?? DEFAULT_OUT_DIR);
    const keyDir = resolve(getString(flags['key-dir'], 'key-dir') ?? DEFAULT_KEY_DIR);
    const packageName = getString(flags['package-name'], 'package-name') ?? DEFAULT_PACKAGE_NAME;
    // A new version on every build: the sync refuses a catalog that is not newer than the stored one.
    const version = getString(flags.version, 'version') ?? `1.0.0-dev.${Date.now()}`;
    const kibanaVersionRange =
      getString(flags['kibana-range'], 'kibana-range') ??
      `^${kibanaPackageJson.version.split('-')[0]}`;

    const { zipPath, publicKeyPath, connectors } = await buildCatalogPackage({
      specsDir: resolve(specs),
      outDir,
      keyDir,
      packageName,
      version,
      kibanaVersionRange,
      log,
    });

    log.success(`Built ${zipPath} with ${connectors.join(', ')}`);
    log.info(
      [
        'Start Kibana with these settings, in config/kibana.dev.yml:',
        '',
        '  xpack.actions.catalog.enabled: true',
        `  xpack.actions.catalog.epr.packageName: ${packageName}`,
        // Dev builds are 1.0.0-dev.<timestamp>, a prerelease version.
        '  xpack.actions.catalog.epr.includePrerelease: true',
        '  xpack.packageRegistry.backend: folder',
        `  xpack.packageRegistry.packagesPath: ${outDir}`,
        `  xpack.packageRegistry.gpgKeyPath: ${publicKeyPath}`,
        '',
        'Kibana syncs the catalog at start only when none is stored. To load a new build, restart',
        'Kibana on a clean Elasticsearch (node scripts/es snapshot starts with empty data by default).',
      ].join('\n')
    );
  },
  {
    description:
      'Builds a connector catalog package from local spec files, signed with a dev key, for the package registry folder backend.',
    flags: {
      string: ['specs', 'out', 'key-dir', 'package-name', 'version', 'kibana-range'],
      help: `
        --specs          Folder searched for declarative connector spec YAML files (required)
        --out            Folder for the package (default: data/connector_catalog/packages)
        --key-dir        Folder for the dev signing key, created on first use (default: data/connector_catalog/dev_key)
        --package-name   Package name (default: ${DEFAULT_PACKAGE_NAME})
        --version        Package and catalog version (default: 1.0.0-dev.<timestamp>, newer on every build)
        --kibana-range   conditions.kibana.version of the package (default: ^<this Kibana version>)
      `,
    },
  }
);
