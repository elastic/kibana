/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toStoredFilters } from '@kbn/as-code-filters-transforms';
import { toStoredQuery } from '@kbn/as-code-shared-transforms';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import { extractReferences, parseSearchSourceJSON } from '@kbn/data-plugin/common';
import type { Filter } from '@kbn/es-query';
import type {
  SavedVisState,
  VisualizationSavedObjectAttributes,
} from '@kbn/visualizations-plugin/common';
import {
  VISUALIZATION_SAVED_OBJECT_TYPE,
  getLegacyVegaSavedObject,
  toLegacyVegaVisualizationResponse,
} from './get_legacy_visualization';
import type {
  VegaLegacyVisualizationResponseBody,
  VegaLegacyVisualizationUpdateRequestBody,
} from './types';

// The references of the search source filters, which are extracted again from the new filters.
const FILTER_REFERENCE_NAME_PREFIX = 'kibanaSavedObjectMeta.searchSourceJSON.filter[';

/** Replaces a legacy Vega visualization's title, description, spec, query and filters with the user's permissions, and returns the content as stored. */
export const updateLegacyVisualization = async ({
  savedObjectsClient,
  id,
  body,
  logger,
}: {
  savedObjectsClient: SavedObjectsClientContract;
  id: string;
  body: VegaLegacyVisualizationUpdateRequestBody;
  logger: Logger;
}): Promise<VegaLegacyVisualizationResponseBody> => {
  const savedObject = await getLegacyVegaSavedObject(savedObjectsClient, id);
  const { attributes, references } = savedObject;
  const visState: Partial<SavedVisState> = JSON.parse(attributes.visState ?? '{}');

  const { title, description = '', spec, query, filters } = body;
  const searchSource = parseSearchSourceJSON(
    attributes.kibanaSavedObjectMeta?.searchSourceJSON ?? '{}'
  );
  // The search source keeps its data view reference: only the filters reference new data views.
  const [storedSearchSource, filterReferences] = extractReferences({
    ...searchSource,
    query: toStoredQuery(query) ?? { query: '', language: 'kuery' },
    // Stored filters have no `$state`, which a search source doesn't store either.
    filter: (toStoredFilters(filters, logger) ?? []) as Filter[],
  });

  // Like the legacy Visualize editor, the last write wins. The uiState, saved search and tags are kept.
  const updatedAttributes = {
    title,
    description,
    visState: JSON.stringify({
      ...visState,
      title,
      params: {
        ...visState.params,
        // Legacy Vega visualizations store the spec as text.
        spec: spec.format === 'hjson' ? spec.value : JSON.stringify(spec.value, null, 2),
      },
    }),
    kibanaSavedObjectMeta: { searchSourceJSON: JSON.stringify(storedSearchSource) },
  };
  const updatedReferences = [
    ...references.filter(({ name }) => !name.startsWith(FILTER_REFERENCE_NAME_PREFIX)),
    ...filterReferences,
  ];
  await savedObjectsClient.update<VisualizationSavedObjectAttributes>(
    VISUALIZATION_SAVED_OBJECT_TYPE,
    id,
    updatedAttributes,
    { references: updatedReferences }
  );

  // Conversion can drop filters and an empty query, so the editor gets what reading it back gives.
  return toLegacyVegaVisualizationResponse(
    {
      ...savedObject,
      attributes: { ...attributes, ...updatedAttributes },
      references: updatedReferences,
    },
    logger
  );
};
