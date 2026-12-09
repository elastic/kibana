/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { vegaLibraryItemSchema } from '@kbn/vega-schemas';
import { z, savedObjectId } from '@kbn/zod';

export const legacyVisualizationParamsSchema = z.object({
  id: savedObjectId().meta({ description: 'The legacy Vega visualization ID.' }),
});

/**
 * The title, description, spec, query and filters that saving a legacy Vega visualization
 * replaces, with the limits of a Vega library item. A legacy Vega visualization keeps its tags.
 */
export const updateLegacyVisualizationRequestBodySchema = vegaLibraryItemSchema.omit({
  tags: true,
});
