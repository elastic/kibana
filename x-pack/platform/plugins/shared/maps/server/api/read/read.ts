/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { getMeta } from '@kbn/as-code-shared-schemas';
import { toAsCodeTags } from '@kbn/as-code-shared-transforms';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core-saved-objects-api-server';
import { MAP_SAVED_OBJECT_TYPE } from '../../../common';
import type { StoredMapAttributes } from '../../saved_objects/types';
import { transformRegisteredSourceOut } from '../../source_registry/source_registry';
import { transformMapAttributesOut } from '../../../common/content_management/transform_map_attributes_out';
import type { MapReadResponseBody } from './types';

export async function read(
  savedObjectsClient: SavedObjectsClientContract,
  id: string
): Promise<{ body: MapReadResponseBody; resolveHeaders: Record<string, string> }> {
  const {
    saved_object: savedObject,
    alias_purpose: aliasPurpose,
    alias_target_id: aliasTargetId,
    outcome,
  } = await savedObjectsClient.resolve<StoredMapAttributes>(MAP_SAVED_OBJECT_TYPE, id);

  if (isSavedObjectErrorResult(savedObject)) {
    throw Boom.internal(savedObject.error.message);
  }

  const resolveHeaders: Record<string, string> = { 'kbn-resolve-outcome': outcome };
  if (aliasTargetId) {
    resolveHeaders['kbn-resolve-alias-target-id'] = aliasTargetId;
  }
  if (aliasPurpose) {
    resolveHeaders['kbn-resolve-purpose'] = aliasPurpose;
  }

  const { attributes, references } = savedObject;
  return {
    body: {
      id: savedObject.id,
      data: {
        ...transformMapAttributesOut(
          attributes,
          (targetName) => references.find(({ name }) => name === targetName),
          transformRegisteredSourceOut
        ),
        ...toAsCodeTags(references),
      },
      meta: getMeta(savedObject),
    },
    resolveHeaders,
  };
}
