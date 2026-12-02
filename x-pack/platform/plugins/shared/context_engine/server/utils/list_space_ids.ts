/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsServiceStart } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

const MAX_SPACES = 10_000;

/** The id of every Kibana space, read as the internal user. */
export const listSpaceIds = async (
  savedObjects: Pick<SavedObjectsServiceStart, 'createInternalRepository'>
): Promise<string[]> => {
  const { saved_objects: spaces } = await savedObjects
    .createInternalRepository(['space'])
    .find({ type: 'space', perPage: MAX_SPACES });
  return [...new Set([DEFAULT_SPACE_ID, ...spaces.map(({ id }) => id)])];
};
