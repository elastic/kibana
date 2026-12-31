/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiServicesFixture } from '@kbn/scout';

import {
  EVERYTHING_SPACE_ID,
  FOO_DISABLED_SPACE_ID,
  NOTHING_SPACE_ID,
  SPACE_IDS,
} from './constants';

/**
 * Creates the space with every feature enabled, the space with every feature disabled and the space
 * with only `foo` disabled.
 */
export const createSpaces = async (
  apiServices: ApiServicesFixture,
  allFeatureIds: string[]
): Promise<void> => {
  // A run that was interrupted before its teardown leaves these spaces behind, which would make the
  // creates below fail with a conflict. Deleting a missing space is a no-op.
  await deleteSpaces(apiServices);

  await apiServices.spaces.create({ id: EVERYTHING_SPACE_ID, disabledFeatures: [] });
  await apiServices.spaces.create({ id: NOTHING_SPACE_ID, disabledFeatures: allFeatureIds });
  await apiServices.spaces.create({ id: FOO_DISABLED_SPACE_ID, disabledFeatures: ['foo'] });
};

export const deleteSpaces = async (apiServices: ApiServicesFixture): Promise<void> => {
  for (const id of SPACE_IDS) {
    await apiServices.spaces.delete(id);
  }
};
