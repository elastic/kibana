/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type {
  ISavedObjectsImporter,
  Logger,
  SavedObject,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { USAGE_DASHBOARD_ID, USAGE_DASHBOARD_TITLE } from '../../common';
import { getUsageDashboardSavedObjects } from './usage_dashboard_saved_objects';

const COPIED_DASHBOARD_ID = '7adfa750-4c81-11e8-b3d7-01146121b73d';
const ID_PREFIX = 'data-fed-query-usage-';

const getAssetId = (id: string): string =>
  id === COPIED_DASHBOARD_ID ? USAGE_DASHBOARD_ID : `${ID_PREFIX}${id}`;

/**
 * Re-keys the copied objects so they never collide with the real sample data set, and renames the
 * dashboard so it matches the one the UI links to.
 */
export const buildUsageDashboardAssets = (): Array<SavedObject<object>> =>
  getUsageDashboardSavedObjects().map((savedObject) => ({
    ...savedObject,
    id: getAssetId(savedObject.id),
    references: savedObject.references.map((reference) => ({
      ...reference,
      id: getAssetId(reference.id),
    })),
    attributes:
      savedObject.type === 'dashboard'
        ? { ...savedObject.attributes, title: USAGE_DASHBOARD_TITLE }
        : savedObject.attributes,
  }));

export const installUsageDashboard = async (
  savedObjectsImporter: ISavedObjectsImporter,
  logger: Logger
): Promise<void> => {
  logger.debug('Installing data federation usage dashboard assets...');

  const importResult = await savedObjectsImporter.import({
    readStream: Readable.from(buildUsageDashboardAssets()),
    managed: true,
    overwrite: true,
    createNewCopies: false,
    refresh: false,
  });

  importResult.warnings.forEach(({ message }) => logger.warn(message));

  if (!importResult.success) {
    const errors = (importResult.errors ?? []).map(
      ({ type, id, error }) => `Couldn't import "${type}:${id}": ${JSON.stringify(error)}`
    );
    errors.forEach((message) => logger.error(message));
    throw new Error(errors[0] ?? 'Unknown error installing the usage dashboard');
  }

  logger.debug('Data federation usage dashboard assets installed');
};

/** Installs the usage dashboard unless it already exists in the client's space. */
export const installUsageDashboardIfMissing = async (
  savedObjectsClient: SavedObjectsClientContract,
  savedObjectsImporter: ISavedObjectsImporter,
  logger: Logger
): Promise<void> => {
  try {
    await savedObjectsClient.get('dashboard', USAGE_DASHBOARD_ID);
    return;
  } catch (error) {
    if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
      throw error;
    }
  }
  await installUsageDashboard(savedObjectsImporter, logger);
};
