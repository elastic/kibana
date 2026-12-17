/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getMeta } from '@kbn/as-code-shared-schemas';
import { toAsCodeTags, toStoredTags } from '@kbn/as-code-shared-transforms';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { MAP_SAVED_OBJECT_TYPE } from '../../../common';
import type { StoredMapAttributes } from '../../saved_objects/types';
import { transformMapAttributesIn } from '../../../common/content_management/transform_map_attributes_in';
import {
  transformRegisteredSourceIn,
  transformRegisteredSourceOut,
} from '../../source_registry/source_registry';
import { transformMapAttributesOut } from '../../../common/content_management/transform_map_attributes_out';
import type { MapCreateRequestBody, MapCreateResponseBody } from './types';

export async function create(
  savedObjectsClient: SavedObjectsClientContract,
  requestBody: MapCreateRequestBody
): Promise<MapCreateResponseBody> {
  const { state, references: tagReferences } = toStoredTags(requestBody);
  const { attributes, references: mapReferences } = transformMapAttributesIn(
    state,
    transformRegisteredSourceIn
  );

  const savedObject = await savedObjectsClient.create<StoredMapAttributes>(
    MAP_SAVED_OBJECT_TYPE,
    attributes,
    { references: [...mapReferences, ...tagReferences] }
  );

  const { references } = savedObject;
  return {
    id: savedObject.id,
    data: {
      ...transformMapAttributesOut(
        savedObject.attributes,
        (targetName) => references.find(({ name }) => name === targetName),
        transformRegisteredSourceOut
      ),
      ...toAsCodeTags(references),
    },
    meta: getMeta(savedObject),
  };
}
