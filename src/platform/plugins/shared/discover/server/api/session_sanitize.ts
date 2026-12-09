/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { uniqBy } from 'lodash';
import { toStoredTags } from '@kbn/as-code-shared-transforms';
import type { DiscoverSessionAttributes } from '@kbn/saved-search-plugin/server';
import type { DiscoverSessionApiData } from '@kbn/as-code-discover-schema';
import { discoverSessionApiDataSchema } from '@kbn/as-code-discover-schema';
import { MAX_RELATED_ITEMS, type DiscoverSessionSanitizeResponse } from './schema';
import { transformDiscoverSessionIn, transformDiscoverSessionOut } from './transforms';

export interface DiscoverSessionSanitizeRequest {
  attributes: DiscoverSessionAttributes;
  tags?: string[];
}

export const sanitizeDiscoverSession = ({
  attributes,
  tags,
}: DiscoverSessionSanitizeRequest): DiscoverSessionSanitizeResponse => {
  const { references } = toStoredTags({ tags });
  const { sessionState, warnings } = transformDiscoverSessionOut(attributes, references);

  return {
    data: discoverSessionApiDataSchema.parse(sessionState),
    ...(warnings.length ? { warnings } : {}),
  };
};

/** Round-trips exported session data through the stored format to report dropped content and the saved objects it references. */
export const sanitizeDiscoverSessionImport = (
  data: DiscoverSessionApiData,
  getTypeDisplayName: (type: string) => string
): DiscoverSessionSanitizeResponse => {
  const { attributes, references } = transformDiscoverSessionIn(data);
  const { sessionState, warnings } = transformDiscoverSessionOut(attributes, references);
  const uniqueReferences = uniqBy(references, ({ type, id }) => `${type}:${id}`);
  const relatedItems = uniqueReferences
    .slice(0, MAX_RELATED_ITEMS)
    .map(({ type, id }) => ({ type, type_label: getTypeDisplayName(type), id }));

  return {
    data: discoverSessionApiDataSchema.parse(sessionState),
    ...(warnings.length ? { warnings } : {}),
    ...(relatedItems.length
      ? { related_items: relatedItems, related_items_count: uniqueReferences.length }
      : {}),
  };
};
