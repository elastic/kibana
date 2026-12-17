/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { dirname, resolve } from 'path';
import { existsSync } from 'fs';
import { readFile as readFileAsync } from 'fs/promises';
import { schema } from '@kbn/config-schema';
import { normalizePath } from '../../utils';
import type { I18nConfig, PathOverride } from '../../types';

const pathOverridesSchema = schema.recordOf(
  schema.string(),
  schema.object(
    {
      untrackedCheck: schema.maybe(schema.literal('skip')),
      extraction: schema.maybe(schema.oneOf([schema.literal('skip'), schema.literal('extract')])),
      reason: schema.string({ minLength: 1 }),
    },
    {
      validate: ({ untrackedCheck, extraction }) =>
        untrackedCheck || extraction ? undefined : 'must set "untrackedCheck" or "extraction"',
    }
  )
);

/** Paths whose override skips the untracked check. */
export const getUntrackedCheckSkips = ({ pathOverrides }: I18nConfig): string[] =>
  Object.entries(pathOverrides)
    .filter(([, { untrackedCheck }]) => untrackedCheck === 'skip')
    .map(([path]) => path);

/** The extraction decision of the nearest override that sets one, at or above a cwd-relative normalized path. */
export const findExtractionDecision = (
  pathOverrides: Record<string, PathOverride>,
  path: string
): PathOverride['extraction'] => {
  const decision = pathOverrides[path]?.extraction;
  const parent = dirname(path);
  return decision || parent === path ? decision : findExtractionDecision(pathOverrides, parent);
};

export async function checkConfigNamespacePrefix(configPath: string) {
  const { prefix, paths } = JSON.parse(await readFileAsync(resolve(configPath), 'utf8'));
  for (const [namespace] of Object.entries(paths)) {
    if (prefix && prefix !== namespace.split('.')[0]) {
      throw new Error(`namespace ${namespace} must be prefixed with ${prefix} in ${configPath}`);
    }
  }
}

export async function assignConfigFromPath(
  config: I18nConfig = { pathOverrides: {}, translations: [], paths: {} },
  configPath: string
) {
  const additionalConfig: I18nConfig = {
    paths: {},
    pathOverrides: {},
    translations: [],
    ...JSON.parse(await readFileAsync(resolve(configPath), 'utf8')),
  };

  for (const [namespace, namespacePaths] of Object.entries(additionalConfig.paths)) {
    const paths = Array.isArray(namespacePaths) ? namespacePaths : [namespacePaths];
    config.paths[namespace] = paths.map((path) => normalizePath(resolve(configPath, '..', path)));
  }

  const pathOverrides = Object.entries(
    pathOverridesSchema.validate(additionalConfig.pathOverrides)
  ).map(([path, override]) => [normalizePath(resolve(configPath, '..', path)), override] as const);
  const missingPaths = pathOverrides.filter(([path]) => !existsSync(path)).map(([path]) => path);

  if (missingPaths.length) {
    throw new Error(`"pathOverrides" lists paths that do not exist: ${missingPaths.join(', ')}`);
  }

  Object.assign(config.pathOverrides, Object.fromEntries(pathOverrides));

  for (const translations of additionalConfig.translations) {
    config.translations.push(
      normalizePath(
        translations.startsWith('@kbn/')
          ? require.resolve(translations)
          : resolve(configPath, '..', translations)
      )
    );
  }

  return config;
}

/**
 * Filters out custom paths based on the paths defined in config and that are
 * known to contain i18n strings.
 * @param inputPaths List of paths to filter.
 * @param config I18n config instance.
 */
export function filterConfigPaths(inputPaths: string[], config: I18nConfig) {
  const availablePaths = Object.values(config.paths).flat();
  const pathsForExtraction = new Set();

  for (const inputPath of inputPaths) {
    const normalizedPath = normalizePath(inputPath);

    // If input path is the sub path of or equal to any available path, include it.
    if (
      availablePaths.some(
        (path) => normalizedPath.startsWith(`${path}/`) || path === normalizedPath
      )
    ) {
      pathsForExtraction.add(normalizedPath);
    } else {
      // Otherwise go through all available paths and see if any of them is the sub
      // path of the input path (empty normalized path corresponds to root or above).
      availablePaths
        .filter((path) => !normalizedPath || path.startsWith(`${normalizedPath}/`))
        .forEach((ePath) => pathsForExtraction.add(ePath));
    }
  }

  return [...pathsForExtraction];
}
