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
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { extractReferences } from '@kbn/data-plugin/common';
import { VEGA_VIS_NAME } from '@kbn/vega-constants';
import type { VisualizationSavedObjectAttributes } from '@kbn/visualizations-plugin/common';
import type { VegaLegacyVisualizationUpdateRequestBody } from './types';

const VISUALIZATION_SAVED_OBJECT_TYPE = 'visualization';

// The references of the search source filters, which are extracted again from the new filters.
const FILTER_REFERENCE_NAME_PREFIX = 'kibanaSavedObjectMeta.searchSourceJSON.filter[';

/**
 * Updates a legacy Vega visualization with the user's permissions. Replaces its title,
 * description, spec, query and filters, and keeps the rest, such as its uiState, saved search and
 * tags. Like the legacy Visualize editor, the last write wins. Throws a not found error when the
 * visualization is missing or isn't Vega.
 */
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
}): Promise<void> => {
  const { attributes, references } =
    await savedObjectsClient.get<VisualizationSavedObjectAttributes>(
      VISUALIZATION_SAVED_OBJECT_TYPE,
      id
    );
  const visState = JSON.parse(attributes.visState ?? '{}');
  if (visState.type !== VEGA_VIS_NAME) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(VISUALIZATION_SAVED_OBJECT_TYPE, id);
  }

  const { title, description = '', spec, query, filters } = body;
  const searchSource = JSON.parse(attributes.kibanaSavedObjectMeta?.searchSourceJSON ?? '{}');
  // The search source keeps its data view reference: only the filters reference new data views.
  const [storedSearchSource, filterReferences] = extractReferences({
    ...searchSource,
    query: toStoredQuery(query) ?? { query: '', language: 'kuery' },
    filter: toStoredFilters(filters, logger) ?? [],
  });

  await savedObjectsClient.update<VisualizationSavedObjectAttributes>(
    VISUALIZATION_SAVED_OBJECT_TYPE,
    id,
    {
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
    },
    {
      references: [
        ...references.filter(({ name }) => !name.startsWith(FILTER_REFERENCE_NAME_PREFIX)),
        ...filterReferences,
      ],
    }
  );
};
