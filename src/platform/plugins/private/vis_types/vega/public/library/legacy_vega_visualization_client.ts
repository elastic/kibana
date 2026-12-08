/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { HttpStart } from '@kbn/core/public';
import { buildPath } from '@kbn/core-http-browser';
import { SavedObjectNotFound } from '@kbn/kibana-utils-browser';
import {
  VEGA_LEGACY_VISUALIZATION_API_PATH,
  VEGA_LEGACY_VISUALIZATION_API_VERSION,
} from '../../common/constants';
import type {
  VegaLegacyVisualizationResponseBody,
  VegaLegacyVisualizationUpdateRequestBody,
} from '../../server/api/legacy_visualization/types';
import { getRequestErrorMessage } from './vega_library_client';

/**
 * Returns a legacy Vega visualization's content converted for a `vega` panel. Throws
 * `SavedObjectNotFound` when the visualization is missing or isn't Vega.
 */
export const getLegacyVegaVisualization = (
  http: HttpStart,
  id: string
): Promise<VegaLegacyVisualizationResponseBody> =>
  http
    .get<VegaLegacyVisualizationResponseBody>(
      buildPath(`${VEGA_LEGACY_VISUALIZATION_API_PATH}/{id}`, { id }),
      { version: VEGA_LEGACY_VISUALIZATION_API_VERSION }
    )
    .catch((error) => {
      if (error.response?.status === 404) {
        throw new SavedObjectNotFound({ type: 'visualization', id });
      }
      throw new Error(getRequestErrorMessage(error));
    });

/**
 * Saves a Vega editor's title, description, spec, query and filters to a legacy Vega
 * visualization, and returns the saved content. The legacy Vega visualization keeps everything
 * else, such as its uiState and tags.
 */
export const updateLegacyVegaVisualization = (
  http: HttpStart,
  id: string,
  data: VegaLegacyVisualizationUpdateRequestBody
): Promise<VegaLegacyVisualizationResponseBody> =>
  http
    .put<VegaLegacyVisualizationResponseBody>(
      buildPath(`${VEGA_LEGACY_VISUALIZATION_API_PATH}/{id}`, { id }),
      { version: VEGA_LEGACY_VISUALIZATION_API_VERSION, body: JSON.stringify(data) }
    )
    .catch((error) => {
      throw new Error(getRequestErrorMessage(error));
    });
