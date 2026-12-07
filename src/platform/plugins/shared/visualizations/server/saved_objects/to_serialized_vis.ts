/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObject } from '@kbn/core/server';
import type { VisualizationSavedObjectAttributes } from '../../common/content_management/v1/types';
import { injectVisReferences } from '../../common/references/inject_vis_references';
import type { SerializedVis } from '../../common/types';

/**
 * Returns a visualization saved object as a `SerializedVis`, with the references (such as filter
 * data views) injected into its search source.
 */
export const toSerializedVis = ({
  id,
  attributes,
  references,
}: SavedObject<VisualizationSavedObjectAttributes>): SerializedVis => {
  const { title, description, visState, kibanaSavedObjectMeta, savedSearchRefName } = attributes;
  const { type, params, aggs = [] } = JSON.parse(visState ?? '{}');
  const searchSource = JSON.parse(kibanaSavedObjectMeta?.searchSourceJSON ?? '{}');

  return {
    id,
    ...injectVisReferences(
      { title, description, type, params, data: { aggs, savedSearchRefName, searchSource } },
      references
    ),
  };
};
