/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MapAttributes } from '../../../../server';
import { mapsLibraryClient } from '../../../library/maps_library_client';

export async function saveToLibrary(
  attributes: MapAttributes,
  tags: string[] | undefined,
  savedObjectId?: string
) {
  if (savedObjectId) {
    const { id } = await mapsLibraryClient.update(savedObjectId, {
      ...attributes,
      tags,
    });
    return { id };
  }
  const { id } = await mapsLibraryClient.create({
    ...attributes,
    tags,
  });
  return { id };
}
