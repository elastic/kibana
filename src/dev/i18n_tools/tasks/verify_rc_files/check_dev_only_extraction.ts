/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFile, writeFile } from 'fs/promises';
import { dirname, join, relative } from 'path';
import normalize from 'normalize-path';
import { getPackages } from '@kbn/repo-packages';
import { REPO_ROOT } from '@kbn/repo-info';
import type { I18nCheckTaskContext, PathOverride } from '../../types';
import { arrayify, ErrorReporter, makeAbsolutePath, normalizePath } from '../../utils';
import { I18N_RC } from '../../constants';
import { findExtractionDecision } from './i18n_config';

const DEV_ONLY_OVERRIDE: PathOverride = {
  extraction: 'skip',
  reason: 'devOnly package, not shipped',
};

interface RcFile {
  paths: Record<string, string | string[]>;
  pathOverrides?: Record<string, PathOverride>;
}

interface FindUndecidedDevOnlyDirsInput {
  devOnlyByPackageDir: ReadonlyMap<string, boolean>;
  messageFiles: string[];
  pathOverrides: Record<string, PathOverride>;
}

const findOwningPackageDir = (
  filePath: string,
  devOnlyByPackageDir: ReadonlyMap<string, boolean>
): string | undefined => {
  const dir = dirname(filePath);
  if (devOnlyByPackageDir.has(dir)) return dir;
  return dir === filePath ? undefined : findOwningPackageDir(dir, devOnlyByPackageDir);
};

/** devOnly package directories that own messages but have no extraction decision at or above them. */
export const findUndecidedDevOnlyDirs = ({
  devOnlyByPackageDir,
  messageFiles,
  pathOverrides,
}: FindUndecidedDevOnlyDirsInput): string[] => {
  const owningDirs = new Set(
    messageFiles.map((file) => findOwningPackageDir(normalizePath(file), devOnlyByPackageDir))
  );

  return [...owningDirs]
    .filter((dir): dir is string => dir !== undefined && devOnlyByPackageDir.get(dir) === true)
    .filter((dir) => findExtractionDecision(pathOverrides, dir) === undefined)
    .sort();
};

const findUndecidedInRcFile = async (
  context: I18nCheckTaskContext,
  configPath: string,
  devOnlyByPackageDir: ReadonlyMap<string, boolean>
) => {
  const { config, messages } = context;
  if (!config) {
    throw new Error('.i18nrc.json files must be merged before checking devOnly packages');
  }

  const rc: RcFile = JSON.parse(await readFile(configPath, 'utf8'));
  const messageFiles = Object.keys(rc.paths)
    .flatMap((namespace) => messages.get(namespace) ?? [])
    .flatMap(({ file }) => file ?? []);
  const undecidedDirs = findUndecidedDevOnlyDirs({
    devOnlyByPackageDir,
    messageFiles,
    pathOverrides: config.pathOverrides,
  });

  return { rc, undecidedDirs };
};

const describeUndecided = (configPath: string, dirs: string[]) =>
  [
    `devOnly packages never ship, so each one with i18n messages needs a "pathOverrides" entry in ${configPath} that sets "extraction" to "skip" (not sent for translation) or "extract" (sent anyway), with a "reason".`,
    'Run `node scripts/i18n_check --fix` to mark these as skipped:',
    ...dirs.map((dir) => `  - ${dir}`),
  ].join('\n');

const withDevOnlySkip = (override?: PathOverride): PathOverride => {
  if (!override) return DEV_ONLY_OVERRIDE;
  const { reason, ...decisions } = override;

  return {
    ...decisions,
    extraction: DEV_ONLY_OVERRIDE.extraction,
    reason: `${reason}, ${DEV_ONLY_OVERRIDE.reason}`,
  };
};

/** Marks each path as a skipped devOnly package, merged into its existing entry, sorted by path. */
export const addDevOnlySkips = (
  pathOverrides: Record<string, PathOverride>,
  paths: string[]
): Record<string, PathOverride> => {
  const added = paths.map((path) => [path, withDevOnlySkip(pathOverrides[path])] as const);
  const entries = Object.entries({ ...pathOverrides, ...Object.fromEntries(added) });

  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
};

const writeDevOnlySkips = async (configPath: string, rc: RcFile, dirs: string[]) => {
  const paths = dirs.map((dir) => normalize(relative(dirname(configPath), dir)));
  const pathOverrides = addDevOnlySkips(rc.pathOverrides ?? {}, paths);

  await writeFile(configPath, `${JSON.stringify({ ...rc, pathOverrides }, null, 2)}\n`);
};

export function checkDevOnlyExtraction(
  additionalConfigPaths: string | string[] = [],
  { fix }: { fix: boolean }
) {
  const kibanaRC = makeAbsolutePath(I18N_RC);
  const xpackRC = makeAbsolutePath(join('x-pack', I18N_RC));
  const configPaths = [kibanaRC, xpackRC, ...arrayify(additionalConfigPaths)];
  const devOnlyByPackageDir = new Map(
    getPackages(REPO_ROOT).map((pkg) => [normalizePath(pkg.directory), pkg.isDevOnly()])
  );

  return configPaths.map((configPath) => ({
    task: async (context: I18nCheckTaskContext) => {
      const errorReporter = new ErrorReporter({
        name: `Checking devOnly packages in ${configPath}`,
      });
      const { rc, undecidedDirs } = await findUndecidedInRcFile(
        context,
        configPath,
        devOnlyByPackageDir
      );

      if (!undecidedDirs.length) return;
      if (!fix) throw errorReporter.reportFailure(describeUndecided(configPath, undecidedDirs));

      await writeDevOnlySkips(configPath, rc, undecidedDirs);
    },
    title: `Checking devOnly packages in ${configPath}`,
  }));
}
