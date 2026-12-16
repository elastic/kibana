/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsImporter, Logger, SavedObject } from '@kbn/core/server';
import { SavedObjectsUtils } from '@kbn/core/server';
import pRetry from 'p-retry';
import { Readable } from 'stream';

import sourceManagedTag from './assets/tag_managed.json';
import sourceSecuritySolutionTag from './assets/tag_security_solution.json';

const MAX_RETRIES = 2;

/** Placeholder replaced with the target space id in every managed asset. */
export const SPACE_ID_PLACEHOLDER = '<spaceId>';

/** Id of the "Managed" tag in a space, shared with Fleet. */
export const getManagedTagId = (spaceId: string): string => `fleet-managed-${spaceId}`;

/** Id of the "Security Solution" tag in a space, shared with Fleet. */
export const getSecuritySolutionTagId = (spaceId: string): string => `security-solution-${spaceId}`;

/**
 * A saved object as it is bundled with Kibana. Its ids, references and attributes may contain
 * placeholders (e.g. `<spaceId>`) that are resolved at install time.
 */
export type ManagedAssetTemplate = Omit<SavedObject, 'attributes'> & {
  attributes: object;
  managed: true;
};

export interface InstallManagedAssetsParams {
  savedObjectsImporter: ISavedObjectsImporter;
  logger: Logger;
  spaceId: string;
  /** Assets to install, in dependency order. The shared tags are always installed first. */
  assets: readonly ManagedAssetTemplate[];
  /** Extra placeholder values, keyed by placeholder. `<spaceId>` is always resolved. */
  placeholders?: Readonly<Record<string, string>>;
}

/**
 * Installs Elastic-managed saved objects, plus the "Managed" and "Security Solution" tags, into a
 * space. Ids are deterministic and existing objects are overwritten, so it is idempotent: running
 * it again reinstalls deleted assets and replaces outdated ones without creating duplicates.
 */
export const installManagedAssets = async ({
  savedObjectsImporter,
  logger,
  spaceId,
  assets,
  placeholders = {},
}: InstallManagedAssetsParams): Promise<void> => {
  const resolvedAssets = resolvePlaceholders([...getManagedTagTemplates(), ...assets], {
    ...placeholders,
    [SPACE_ID_PLACEHOLDER]: spaceId,
  });

  const operation = async (attemptCount: number) => {
    logger.debug(
      `Installing ${resolvedAssets.length} managed assets in space "${spaceId}" (attempt ${attemptCount})`
    );

    const importResult = await savedObjectsImporter.import({
      readStream: Readable.from(resolvedAssets),
      managed: true,
      overwrite: true,
      createNewCopies: false,
      refresh: false,
      namespace: SavedObjectsUtils.namespaceStringToId(spaceId),
    });

    importResult.warnings.forEach((warning) => {
      logger.warn(warning.message);
    });

    if (!importResult.success) {
      const errors = (importResult.errors ?? []).map(
        (e) => `Couldn't import "${e.type}:${e.id}": ${JSON.stringify(e.error)}`
      );

      errors.forEach((e) => {
        logger.error(e);
      });

      // Throwing makes pRetry retry the operation
      throw new Error(errors.length > 0 ? errors[0] : `Unknown error (attempt ${attemptCount})`);
    }
  };

  await pRetry(operation, { retries: MAX_RETRIES });
};

const getManagedTagTemplates = (): ManagedAssetTemplate[] => [
  sourceManagedTag as ManagedAssetTemplate,
  sourceSecuritySolutionTag as ManagedAssetTemplate,
];

/**
 * Replaces every placeholder in the assets, including inside stringified JSON attributes such as
 * `panelsJSON`. Values that would need JSON escaping are rejected, because the nesting level of
 * each occurrence is unknown.
 */
export const resolvePlaceholders = <T>(
  assets: readonly T[],
  placeholders: Readonly<Record<string, string>>
): T[] => {
  const serialized = Object.entries(placeholders).reduce((acc, [placeholder, value]) => {
    if (JSON.stringify(value) !== `"${value}"`) {
      throw new Error(`Invalid value for placeholder "${placeholder}": ${JSON.stringify(value)}`);
    }
    return acc.replaceAll(placeholder, value);
  }, JSON.stringify(assets));

  return JSON.parse(serialized) as T[];
};
