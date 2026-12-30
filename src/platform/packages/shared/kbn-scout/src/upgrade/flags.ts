/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createFlagError } from '@kbn/dev-cli-errors';
import type { FlagOptions, FlagsReader } from '@kbn/dev-cli-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import { SCOUT_OUTPUT_ROOT } from '@kbn/scout-info';
import Path from 'path';
import { DEFAULT_UPGRADE_BASE_VERSION, UPGRADE_CONFIG_PATH_PATTERN } from './constants';

export interface RunUpgradeTestsOptions {
  /** Playwright configs with upgrade scenarios, relative to the repository root. */
  configPaths: string[];
  /** The released version the run starts on. */
  baseVersion: string;
  /** Install directory of the released Kibana. Downloaded when not given. */
  baseKibanaInstallDir: string | undefined;
  /** Install directory of the Kibana to upgrade to. Kibana runs from source when not given. */
  kibanaInstallDir: string | undefined;
  /** Holds the Elasticsearch data, the records and the results of this run. */
  runDir: string;
}

export const RUN_UPGRADE_TESTS_FLAG_OPTIONS: FlagOptions = {
  string: ['config', 'baseVersion', 'baseKibanaInstallDir', 'kibanaInstallDir'],
  default: { baseVersion: DEFAULT_UPGRADE_BASE_VERSION },
  help: `
    --config                 Playwright config with upgrade scenarios, repeatable and/or comma-separated.
                             It has to live in a 'test/scout_upgrade' folder.
    --baseVersion            Released version the run starts on [default: ${DEFAULT_UPGRADE_BASE_VERSION}]
    --baseKibanaInstallDir   Install directory of the released Kibana to start on.
                             Downloaded from artifacts.elastic.co when omitted.
    --kibanaInstallDir       Install directory of the Kibana to upgrade to.
                             Kibana runs from source when omitted.
  `,
};

export const parseRunUpgradeTestsFlags = (flags: FlagsReader): RunUpgradeTestsOptions => {
  const configPaths = (flags.arrayOfStrings('config') ?? [])
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => Path.relative(REPO_ROOT, Path.resolve(REPO_ROOT, value)));

  if (configPaths.length === 0) {
    throw createFlagError(`'--config' is required`);
  }

  const outsideUpgradeDir = configPaths.filter(
    (configPath) => !UPGRADE_CONFIG_PATH_PATTERN.test(`/${configPath}`)
  );
  if (outsideUpgradeDir.length > 0) {
    throw createFlagError(
      `Upgrade scenarios have to live in a 'test/scout_upgrade' folder. Not an upgrade config: ${outsideUpgradeDir.join(
        ', '
      )}`
    );
  }

  return {
    configPaths,
    baseVersion: flags.requiredString('baseVersion'),
    baseKibanaInstallDir: flags.string('baseKibanaInstallDir'),
    kibanaInstallDir: flags.string('kibanaInstallDir'),
    runDir: Path.resolve(SCOUT_OUTPUT_ROOT, 'upgrade'),
  };
};
