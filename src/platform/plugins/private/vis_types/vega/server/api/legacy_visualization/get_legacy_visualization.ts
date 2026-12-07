/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { VEGA_VIS_NAME } from '@kbn/vega-constants';
import { getLegacyVegaContent } from '@kbn/vega-utils';
import { toSerializedVis } from '@kbn/visualizations-plugin/server';
import type { VegaLegacyVisualizationResponseBody } from './types';

const VISUALIZATION_SAVED_OBJECT_TYPE = 'visualization';

/**
 * Reads a legacy Vega visualization with the user's permissions and converts its spec, query and
 * filters for a `vega` panel. Throws a not found error when it is missing or isn't Vega, and a bad
 * request error when it has no spec.
 */
export const getLegacyVisualization = async ({
  savedObjectsClient,
  id,
  logger,
}: {
  savedObjectsClient: SavedObjectsClientContract;
  id: string;
  logger: Logger;
}): Promise<VegaLegacyVisualizationResponseBody> => {
  const savedVis = toSerializedVis(
    await savedObjectsClient.get(VISUALIZATION_SAVED_OBJECT_TYPE, id)
  );
  if (savedVis.type !== VEGA_VIS_NAME) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(VISUALIZATION_SAVED_OBJECT_TYPE, id);
  }
  if (typeof savedVis.params?.spec !== 'string') {
    throw SavedObjectsErrorHelpers.createBadRequestError(
      `Legacy Vega visualization [${id}] has no spec`
    );
  }

  return {
    title: savedVis.title,
    ...(savedVis.description && { description: savedVis.description }),
    ...getLegacyVegaContent({ savedVis, logger }),
  };
};
