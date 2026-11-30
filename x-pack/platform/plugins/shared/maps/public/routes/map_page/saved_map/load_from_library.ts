/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsResolveResponse } from '@kbn/core-saved-objects-api-server';
import type { MapAttributes } from '../../../../server';
import { mapsLibraryClient } from '../../../library';

export interface SharingSavedObjectProps {
  outcome?: SavedObjectsResolveResponse['outcome'];
  aliasTargetId?: SavedObjectsResolveResponse['alias_target_id'];
  aliasPurpose?: SavedObjectsResolveResponse['alias_purpose'];
  sourceId?: string;
}

export async function loadFromLibrary(savedObjectId: string): Promise<{
  attributes: MapAttributes;
  sharingSavedObjectProps: SharingSavedObjectProps;
  managed: boolean;
  tags: string[];
}> {
  const {
    data: { tags, ...attributes },
    meta,
    resolve: { outcome, aliasPurpose, aliasTargetId },
  } = await mapsLibraryClient.get(savedObjectId);

  return {
    attributes,
    sharingSavedObjectProps: {
      aliasTargetId,
      outcome,
      aliasPurpose,
      sourceId: savedObjectId,
    },
    managed: Boolean(meta.managed),
    tags: tags ?? [],
  };
}
