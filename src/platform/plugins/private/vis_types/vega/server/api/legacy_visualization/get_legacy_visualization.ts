/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger, SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { VEGA_VIS_NAME } from '@kbn/vega-constants';
import { getLegacyVegaContent } from '@kbn/vega-utils';
import type { VisualizationSavedObjectAttributes } from '@kbn/visualizations-plugin/common';
import { toSerializedVis } from '@kbn/visualizations-plugin/server';
import type { VegaLegacyVisualizationResponseBody } from './types';

export const VISUALIZATION_SAVED_OBJECT_TYPE = 'visualization';

type VisualizationSavedObject = SavedObject<VisualizationSavedObjectAttributes>;

/** Reads a legacy Vega visualization with the user's permissions, and throws a not found error when it is missing or isn't Vega. */
export const getLegacyVegaSavedObject = async (
  savedObjectsClient: SavedObjectsClientContract,
  id: string
): Promise<VisualizationSavedObject> => {
  const savedObject = await savedObjectsClient.get<VisualizationSavedObjectAttributes>(
    VISUALIZATION_SAVED_OBJECT_TYPE,
    id
  );
  if (toSerializedVis(savedObject).type !== VEGA_VIS_NAME) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(VISUALIZATION_SAVED_OBJECT_TYPE, id);
  }
  return savedObject;
};

/** Converts a legacy Vega visualization's content for a `vega` panel, and throws a bad request error when it has no spec. */
export const toLegacyVegaVisualizationResponse = (
  savedObject: VisualizationSavedObject,
  logger: Logger
): VegaLegacyVisualizationResponseBody => {
  const savedVis = toSerializedVis(savedObject);
  if (typeof savedVis.params?.spec !== 'string') {
    throw SavedObjectsErrorHelpers.createBadRequestError(
      `Legacy Vega visualization [${savedObject.id}] has no spec`
    );
  }

  return {
    title: savedVis.title,
    ...(savedVis.description && { description: savedVis.description }),
    ...getLegacyVegaContent({ savedVis, logger }),
  };
};

/** Reads a legacy Vega visualization with the user's permissions and converts its content for a `vega` panel. */
export const getLegacyVisualization = async ({
  savedObjectsClient,
  id,
  logger,
}: {
  savedObjectsClient: SavedObjectsClientContract;
  id: string;
  logger: Logger;
}): Promise<VegaLegacyVisualizationResponseBody> =>
  toLegacyVegaVisualizationResponse(await getLegacyVegaSavedObject(savedObjectsClient, id), logger);
