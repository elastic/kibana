/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VegaLibraryItemState } from '@kbn/vega-schemas';

/**
 * A legacy Vega visualization's content converted for a `vega` panel: its spec, query and filters,
 * plus its title and description. It has the shape of a Vega library item without tags.
 */
export type VegaLegacyVisualizationResponseBody = Omit<VegaLibraryItemState, 'tags'>;

/**
 * What saving a legacy Vega visualization replaces: its title, description, spec, query and
 * filters. It has the shape of a Vega library item without tags.
 */
export type VegaLegacyVisualizationUpdateRequestBody = VegaLegacyVisualizationResponseBody;
