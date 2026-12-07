/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/public';
import { toAsCodeTags } from '@kbn/as-code-shared-transforms';
import type { MapAttributes } from '../../../../server';
import { getMapClient } from '../../../content_management';
import { mapsLibraryClient } from '../../../library/maps_library_client';

export async function saveToLibrary(
  attributes: MapAttributes,
  references: SavedObjectReference[],
  savedObjectId?: string
) {
  if (savedObjectId) {
    const {
      item: { id },
    } = await getMapClient().update({
      id: savedObjectId,
      data: attributes,
      options: { references },
    });
    return { id };
  }
  const { id } = await mapsLibraryClient.create({
    ...attributes,
    ...toAsCodeTags(references),
  });
  return { id };
}
